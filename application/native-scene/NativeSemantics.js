import { reviewArchive } from './NativeSemanticReviews.js';
import { Box3, Vector3 } from 'three';
import { resolveNode } from './NativeSceneInspection.js';

const fail=code=>Object.assign(new Error(code),{code});
const categories=[
  ['bookshelf',/bookshelf|bookcase|书架/],['sofa',/sofa|couch|沙发/,'sit'],
  ['rug',/\brug\b|carpet|地毯/],['plant',/plant|盆栽|绿植/],
  ['blind',/blind|百叶窗/,'raise','lower'],['window',/window|窗户/],
  ['lamp',/lamp|sconce|灯具|台灯|吊灯|壁灯/,'switch'],
  ['handle',/handle|把手/],['door',/door|门/,'open','close'],['drawer',/drawer|抽屉/,'slide'],
  ['shelf',/shelf|shelves|隔板/],['refrigerator',/fridge|refrigerator|冰箱/,'open','close'],
  ['cabinet',/cabinet|cupboard|wardrobe|橱|柜/,'open','close'],['cup',/cup|mug|杯/,'pickup'],
  ['apple',/apple|苹果/,'pickup'],['vase',/vase|花瓶/,'pickup'],['chair',/chair|seat|椅/,'sit'],
  ['table',/table|desk|桌/],['lamp',/灯/,'switch'],['book',/book|书本/,'turnPage'],
  ['floor',/floor|ground|地板/],['wall',/wall|墙/],['room',/room|房间|厨房|kitchen/],
  ['sink',/sink|水槽/],['coffee-machine',/coffee.?machine|咖啡机/],['microwave',/microwave|微波炉/],
];
// Split object and variable names before matching so "stable" and "outdoor"
// don't become a table and an actionable door. Chinese compounds stay intact.
const nameRules=categories.map(([name,re])=>[name,new RegExp(re.source.split('|').map(term=>
  /[a-z]/.test(term)?'\\b(?:'+term+')s?\\b':term).join('|'))]);
function guess(words){
  const normalized=words.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/([A-Z])([A-Z][a-z])/g,'$1 $2')
    .replace(/[_0-9]+/g,' ').toLowerCase().replace(/\bbook shelf\b/g,'bookshelf');
  return nameRules.find(([,pattern])=>pattern.test(normalized))?.[0];
}
const clip=s=>typeof s==='string'?s.trim().slice(0,100):'';
const boundedState=state=>Object.fromEntries(Object.entries(state||{}).filter(([key,value])=>
  key.length<=80&&(typeof value==='boolean'||Number.isFinite(value)||typeof value==='string'||value===null))
  .slice(0,32).map(([key,value])=>[key,typeof value==='string'?value.slice(0,256):value]));
const internal=o=>o.userData?.agentscapeInternal===true||o.userData?.editorOverlay===true||
  ['AgentScapeCodeWorldGizmo','AgentScapeCodeWorldEditOutline'].includes(o.name);
const vector=v=>v.toArray().map(x=>Number(x.toPrecision(7)));
const finite=box=>!box.isEmpty()&&[...box.min.toArray(),...box.max.toArray()].every(Number.isFinite);

function describe(object,binding,review,vision,code){
  const declared=object.userData?.semantic;
  const name=clip(object.name),label=review?.label||clip(binding?.label)||clip(declared?.label)||name||code?.variable||object.type;
  const evidence=[];
  const add=(source,category,confidence)=>{if(clip(category))evidence.push({source,category:clip(category),confidence});};
  add('review',review?.category,1);
  add('binding',binding?.category,1);
  add('userData',declared?.category??declared?.type,1);
  if(vision?.eligible)add('vision',vision.category,vision.confidence);
  add('name',guess([name,clip(binding?.label),clip(declared?.label)].join(' ')),0.65);
  if(code?.variable)add('source',guess(code.variable),0.6);
  const best=evidence[0]??{category:'unknown',source:'unknown',confidence:0};
  const actions=categories.find(([type])=>type===best.category)?.slice(2)||[];
  return {label,...best,evidence,code:code?{...code,actions:[...code.actions]}:undefined,
    vision:vision?{...vision,alternatives:vision.alternatives.map(a=>({...a})),actions:[...vision.actions]}:undefined,
    candidates:[...new Set([...actions,...(code?.actions||[]),...(best.source==='vision'?vision.actions:[])])]
      .map(action=>({action,executable:false,physicsVerified:false})),
    binding:binding??null};
}

// Only unambiguous static geometry contributes to relations. Skipped nodes remain searchable.
function ownBounds(o,budget){
  const g=o.geometry,p=g?.attributes?.position;
  if(!o.isMesh||!p||o.isInstancedMesh||o.isSkinnedMesh||o.isBatchedMesh||g.morphAttributes?.position?.length||
    p.isGLBufferAttribute||p.count>budget.vertices)return null;
  budget.vertices-=p.count;
  const box=new Box3().setFromBufferAttribute(p).applyMatrix4(o.matrixWorld);
  return finite(box)?box:null;
}

// An authored pivot beside an upright slab is a review signal. It may also
// describe a folding screen, window or other fixed trim. Never grant an action.
function panelHint(object,box){
  if(!box||object.isMesh||object.isScene||!object.children.length)return;
  const size=box.getSize(new Vector3()),origin=new Vector3().setFromMatrixPosition(object.matrixWorld);
  const wide=size.x>=size.z?'x':'z',thin=wide==='x'?'z':'x';
  if(size[thin]<=0||size[thin]>.25*Math.min(size[wide],size.y))return;
  const edgeOffset=Math.min(Math.abs(origin[wide]-box.min[wide]),Math.abs(origin[wide]-box.max[wide]));
  if(edgeOffset>.08*size[wide]||Math.abs(origin[thin]-box.getCenter(new Vector3())[thin])>size[thin])return;
  return {category:'door',source:'vertical-panel-edge-pivot',edgeOffset,axis:[0,1,0],
    pivot:vector(origin),executable:false,physicsVerified:false};
}

function relations(row,rows){
  if(!row.box)return [];
  const a=row.box,found=[];
  for(const other of rows){
    const b=other.box;
    if(!b||row===other||other.path.startsWith(row.path+'/')||row.path.startsWith(other.path+'/'))continue;
    const overlap=['x','z'].every(k=>Math.min(a.max[k],b.max[k])>Math.max(a.min[k],b.min[k]));
    const gap=Math.hypot(...['x','y','z'].map(k=>Math.max(0,a.min[k]-b.max[k],b.min[k]-a.max[k])));
    let kind;
    if(b.containsBox(a)&&!a.containsBox(b))kind='insideBounds';
    else if(overlap&&Math.abs(a.min.y-b.max.y)<=0.015&&a.max.y>b.max.y)kind='possiblySupportedBy';
    else if(overlap&&Math.abs(b.min.y-a.max.y)<=0.015&&b.max.y>a.max.y)kind='possiblySupports';
    else if(gap<=0.5)kind='near';
    if(kind)found.push({kind,nodePath:other.path,objectUuid:other.object.uuid,label:other.data.label,
      distance:Number(gap.toPrecision(5)),source:'world-aabb',physicsVerified:false});
  }
  return found.sort((x,y)=>Number(x.kind==='near')-Number(y.kind==='near')||x.distance-y.distance).slice(0,12);
}

export function createNativeSemantics(scene,{bindings=()=>new Map(),active=()=>true,source=new WeakMap(),inspect,assertWritable=()=>{}}={}){
  const reviews=new WeakMap(),visions=new WeakMap(),pending=new WeakMap();
  const archive=reviewArchive({scene,internal,source,bindings,reviews});
  function target({nodePath,objectUuid}){
    if(!active())throw fail('SCENE_CLOSED');
    if(!nodePath||!objectUuid)throw fail('SEMANTIC_TARGET_REQUIRED');
    return resolveNode(scene,nodePath,objectUuid).node;
  }
  function review(options){
    assertWritable();
    const object=target(options);
    if(options.reset===true)return reviews.delete(object);
    const label=clip(options.label),category=clip(options.category);
    if(!category||!label)throw fail('SEMANTIC_REVIEW_INVALID');
    archive.touch();
    reviews.set(object,{label,category});
    return true;
  }
  function scan({query='',offset=0,limit=24,visibleOnly=false,nodePath,objectUuid}={}){
    if(!active())throw fail('SCENE_CLOSED');
    if(typeof query!=='string'||query.length>120||!Number.isSafeInteger(limit)||limit<1||limit>64||
       !Number.isSafeInteger(offset)||offset<0||offset>8192)throw fail('SEMANTIC_PAGE_INVALID');
    const selected=nodePath!==undefined||objectUuid!==undefined?target({nodePath,objectUuid}):null;
    const rows=[],registered=bindings(),budget={vertices:2_000_000,nodes:8192};
    let truncated=false,missingBounds=0;
    scene.updateWorldMatrix(true,false);
    function visit(parent,prefix,visible,depth,group,owner){
      if(depth>128){if(parent.children.length)truncated=true;return;}
      for(let i=0;i<parent.children.length;i++){
        if(budget.nodes--<=0){truncated=true;return;}
        const object=parent.children[i],path=prefix?prefix+'/'+i:String(i);
        if(internal(object))continue;
        object.updateWorldMatrix(false,false);
        const box=ownBounds(object,budget);
        if(object.isMesh&&!box)missingBounds++;
        const data=describe(object,registered.get(object),reviews.get(object),visions.get(object),source.get(object));
        const row={object,path,parentPath:prefix,visible:visible&&object.visible!==false,box,data,owner,complete:!object.isMesh||!!box};
        const nextOwner=data.category!=='unknown'?{nodePath:path,objectUuid:object.uuid,category:data.category,label:data.label}:owner;
        rows.push(row);
        visit(object,path,row.visible,depth+1,row,nextOwner);
        if(group&&!row.complete)group.complete=false;
        if(row.visible&&row.complete&&!truncated)data.geometryHint=panelHint(object,row.box);
        if(group&&!group.object.isMesh&&row.box){
          if(group.box)group.box.union(row.box);
          else group.box=row.box.clone();
        }
      }
    }
    visit(scene,'',scene.visible!==false,1);
    const q=query.trim().toLowerCase();
    const matches=rows.filter(({object,data,visible})=>(!selected||selected===object)&&(!visibleOnly||visible)&&
      [object.name,object.type,data.label,data.category,data.binding?.id].some(s=>typeof s==='string'&&s.toLowerCase().includes(q)));
    const items=matches.slice(offset,offset+limit).map(({object,path,parentPath,visible,box,data,owner},index)=>{
      const size=box?.getSize(new Vector3());
      // Only explicit single-target inspection may invoke application-defined state readers.
      let live;
      if(selected&&data.binding&&inspect){
        const current=inspect(data.binding.id);
        live={state:boundedState(current.state),physics:boundedState(current.physics?.state),
          capabilities:(current.capabilities||[]).slice(0,32).map(({name,available,source,executor,reason})=>
            ({name,available,source,executor,reason}))};
      }
      return {live,partOf:owner,nodePath:path,parentPath,objectUuid:object.uuid,name:clip(object.name),type:object.type,visible,
        instanceCount:object.isInstancedMesh?object.count:undefined,
        children:object.children.length,worldPosition:vector(new Vector3().setFromMatrixPosition(object.matrixWorld)),
        materials:[].concat(object.material||[]).slice(0,8).map(m=>clip(m?.name)||clip(m?.type)),
        bounds:box?{scope:object.isMesh?'mesh':'descendants',min:vector(box.min),max:vector(box.max),size:vector(size),
          flatHorizontal:size.y<Math.min(size.x,size.z)*0.15}:null,
        ...data,relations:relations(matches[offset+index],rows)};
    });
    return {status:'semantics',scannedNodes:rows.length,totalMatches:matches.length,truncated,missingBounds,
      items,nextOffset:offset+items.length<matches.length?offset+items.length:null};
  }
  async function recognize(options,capture,identify){
    const object=target(options);
    const request=Symbol();
    pending.set(object,request);
    const frames=[[0,0,1],[1,0,0],[0,1,0],[-1,0,-1]].map(direction=>capture({
      isolateNodePath:options.nodePath,isolateObjectUuid:object.uuid,maxWidth:512,maxHeight:512,
      view:{nodePath:options.nodePath,objectUuid:object.uuid,direction,padding:1.2}}));
    const result=await identify(frames);
    if(pending.get(object)!==request)throw fail('SEMANTIC_RECOGNITION_SUPERSEDED');
    if(target(options)!==object)throw fail('NATIVE_INSPECT_OBJECT_CONFLICT');
    if(!clip(result?.category)||!Number.isFinite(result.confidence)||result.confidence<0||result.confidence>1)
      throw fail('SEMANTIC_VISION_INVALID');
    const {agreement}=result;
    if(agreement!==undefined&&(!Number.isInteger(agreement)||agreement<0||agreement>frames.length))
      throw fail('SEMANTIC_VISION_INVALID');
    const category=clip(result.category);
    const eligible=category.toLowerCase()!=='unknown'&&result.confidence>=.7&&(agreement===undefined||agreement>=3);
    const alternatives=Array.isArray(result.alternatives)?result.alternatives.slice(0,2)
      .filter(a=>clip(a?.category)&&Number.isFinite(a.confidence)&&a.confidence>=0&&a.confidence<=1)
      .map(a=>({category:clip(a.category),confidence:a.confidence})):[];
    visions.set(object,{model:clip(result.model),category,eligible,agreement,alternatives,label:clip(result.label),confidence:result.confidence,
      actions:Array.isArray(result.actions)?result.actions.slice(0,8).map(clip).filter(Boolean):[],views:frames.length});
    return scan({nodePath:options.nodePath,objectUuid:object.uuid}).items[0];
  }
  return Object.freeze({scan,review,recognize,
    snapshot(){if(!active())throw fail('SCENE_CLOSED');return archive.snapshot();},
    restore(snapshot,sourceHash){
      if(!active())throw fail('SCENE_CLOSED');
      assertWritable();
      return archive.restore(snapshot,sourceHash);
    }
  });
}
