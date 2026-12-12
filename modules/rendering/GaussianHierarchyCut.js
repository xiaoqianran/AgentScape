import {parseGaussianOpticalProfile} from './GaussianOpticalProfile.js';
const validPoint=p=>Array.isArray(p)&&p.length===3&&p.every(x=>Number.isFinite(x)&&Math.abs(x)<=1e7);
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const fail=code=>Object.assign(new Error(code),{code});
const rowBytes=degree=>64+[0,8,24,40][degree];
const distance=(bounds,focus)=>Math.hypot(...bounds.min.map((v,a)=>Math.max(v-focus[a],focus[a]-bounds.max[a],0)));
const inside=(a,b)=>a.min.every((v,i)=>v>=b.min[i]-1e-6&&a.max[i]<=b.max[i]+1e-6);

export function parseGaussianHierarchy(manifest,baseUrl){
  if(manifest?.schema!=='agentscape.gaussian-pages'||manifest.schemaVersion!==2||!integer(manifest.shDegree,0,3)||
    !Array.isArray(manifest.roots)||!integer(manifest.roots.length,1,4096))throw fail('GAUSSIAN_HIERARCHY_INVALID');
  const nodes=new Map(),pages=new Map(),degree=manifest.shDegree;
  let sourceCount=0,maxDepth=0;
  function parse(raw,parent=null,depth=0){
    if(depth>8||nodes.size>=16384||!raw||typeof raw.id!=='string'||!/^[a-zA-Z0-9_-]{1,96}$/.test(raw.id)||nodes.has(raw.id)||
      !validPoint(raw.bounds?.min)||!validPoint(raw.bounds?.max)||raw.bounds.min.some((v,i)=>v>raw.bounds.max[i])||
      !Number.isFinite(raw.geometricError)||raw.geometricError<0||raw.geometricError>1e8||
      !Array.isArray(raw.children)||raw.children.length>8)throw fail('GAUSSIAN_HIERARCHY_NODE_INVALID');
    const bounds={min:[...raw.bounds.min],max:[...raw.bounds.max]};
    if(parent&&(!inside(bounds,parent.bounds)||raw.geometricError>parent.geometricError))throw fail('GAUSSIAN_HIERARCHY_NESTING');
    const src=raw.page;
    if(!integer(src?.splatCount,1,4194304)||!integer(src.encodedBytes,1,64*1024*1024)||
       !/^[a-f0-9]{64}$/.test(src.sha256||'')||typeof src.url!=='string'||!src.url)throw fail('GAUSSIAN_PAGE_SOURCE_INVALID');
    const url=new URL(src.url,baseUrl);
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw fail('GAUSSIAN_PAGE_URL_INVALID');
    const page={id:raw.id,url:url.href,splatCount:src.splatCount,encodedBytes:src.encodedBytes,decodedBytes:src.splatCount*rowBytes(degree),
      sha256:src.sha256,bounds,shDegree:degree};
    const node={id:raw.id,bounds,page,geometricError:raw.geometricError,depth,parent:parent?.id??null,children:[]};
    nodes.set(node.id,node);pages.set(node.id,page);maxDepth=Math.max(maxDepth,depth);
    node.children=raw.children.map(child=>parse(child,node,depth+1));
    if(node.children.length){
      if(node.geometricError<=0||node.children.reduce((n,c)=>n+c.page.splatCount,0)<page.splatCount)throw fail('GAUSSIAN_HIERARCHY_REFINEMENT_INVALID');
    }else{
      if(node.geometricError!==0)throw fail('GAUSSIAN_HIERARCHY_LEAF_ERROR');
      sourceCount+=page.splatCount;
    }
    return node;
  }
  const roots=manifest.roots.map(raw=>parse(raw));
  if(!integer(sourceCount,1,4194304))throw fail('GAUSSIAN_HIERARCHY_SOURCE_LIMIT');
  return {schemaVersion:2,roots,nodes,pages,sourceCount,shDegree:degree,maxDepth,opticalProfile:parseGaussianOpticalProfile(manifest.opticalProfile,roots,nodes)};
}

// Max heap: refine the largest projected center-space error first. Each
// replacement is a complete child set, never a partial spatial frontier.
export function selectGaussianHierarchyCut(roots,focus,{projectionScale,pixelError=4,capacity,previous=null,ancestors=null,hysteresisRatio=0,priorityBias=null,budgetPriority='error'}){
  if(!validPoint(focus)||!Number.isFinite(projectionScale)||projectionScale<=0||!Number.isFinite(pixelError)||pixelError<=0||
    !integer(capacity,1,4194304)||!Number.isFinite(hysteresisRatio)||hysteresisRatio<0||hysteresisRatio>.5||!['error','cost-aware'].includes(budgetPriority))throw fail('GAUSSIAN_HIERARCHY_CUT_OPTIONS');
  const target=new Map(roots.map(n=>[n.id,n])),heap=[];
  let count=roots.reduce((n,c)=>n+c.page.splatCount,0),limited=0;
  if(count>capacity)throw fail('GAUSSIAN_COARSE_CAPACITY');
  const score=n=>n.geometricError*projectionScale/Math.max(.001,distance(n.bounds,focus));
  const refined=new Set();
  if(previous&&hysteresisRatio>0)for(const n of previous.values()){let p=n.parent;while(p){refined.add(p);p=ancestors?.get(p)?.parent??null;}}
  const higher=(a,b)=>a.rank>b.rank||a.rank===b.rank&&a.node.id<b.node.id;
  function push(node){
    if(!node.children.length)return;
    const error=score(node),extra=node.children.reduce((s,c)=>s+c.page.splatCount,0)-node.page.splatCount;
    const cost=budgetPriority==='cost-aware'?Math.sqrt(Math.max(1,extra)):1;
    const item={node,error,rank:error*(priorityBias?.(node)??1)/cost};
    const threshold=pixelError*(refined.has(node.id)?1-hysteresisRatio:1);
    if(item.error<=threshold)return;
    let i=heap.length;heap.push(item);
    while(i>0){const parent=(i-1)>>1;if(!higher(item,heap[parent]))break;heap[i]=heap[parent];i=parent;}heap[i]=item;
  }
  function pop(){
    const head=heap[0],last=heap.pop();if(!heap.length)return head;
    let i=0;
    while(true){let k=i*2+1;if(k>=heap.length)break;if(k+1<heap.length&&higher(heap[k+1],heap[k]))k++;
      if(!higher(heap[k],last))break;heap[i]=heap[k];i=k;}heap[i]=last;return head;
  }
  roots.forEach(push);
  while(heap.length){
    const {node}=pop(),extra=node.children.reduce((n,c)=>n+c.page.splatCount,0)-node.page.splatCount;
    if(count+extra>capacity){limited++;continue;}
    target.delete(node.id);count+=extra;
    for(const child of node.children){target.set(child.id,child);push(child);}
  }
  const priority=[...target.values()].sort((a,b)=>distance(a.bounds,focus)-distance(b.bounds,focus)||a.id.localeCompare(b.id));
  return {target,priority,count,limited,maxProjectedError:Math.max(0,...priority.map(score))};
}
