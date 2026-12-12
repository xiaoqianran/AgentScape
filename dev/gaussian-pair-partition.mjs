// Progressive bounded adjacency merging, inspired by sparse merge graphs.
// Independent implementation: use normalized Gaussian mixture L2 shape
// error plus appearance disagreement. A Morton adjacency chain is a
// deliberately smaller graph than general kNN; final image gate is required.
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const pairs=[[0,0],[0,1],[0,2],[1,1],[1,2],[2,2]];
const bands=[9,15,21];
function area(c){
 return Math.sqrt(Math.max(1e-24,(c[0]*c[3]-c[1]*c[1]+c[0]*c[5]-c[2]*c[2]+c[3]*c[5]-c[4]*c[4])/3));
}
function source(data,i){
 const c=i*8,p=i*4,cov=[0,1,2,4,5,6].map(k=>data.covariance[c+k]),coeff=Array.from(data.color.subarray(p,p+3));
 for(let b=0;b<(data.harmonics?.length??0);b++)coeff.push(...data.harmonics[b].subarray(i*bands[b],(i+1)*bands[b]));
 const alpha=clamp(data.color[p+3],0,1),mass=Math.max(1e-24,alpha*area(cov)),mean=Array.from(data.position.subarray(p,p+3));
 if(![mass,...mean,...cov,...coeff].every(Number.isFinite))throw Error('GAUSSIAN_PAIR_NONFINITE');
 return {mass,mean,cov,coeff,count:1};
}
function combine(a,b){
 const mass=a.mass+b.mass,x=a.mass/mass,y=b.mass/mass,delta=a.mean.map((v,i)=>v-b.mean[i]);
 return {mass,mean:a.mean.map((v,i)=>x*v+y*b.mean[i]),cov:a.cov.map((v,i)=>x*v+y*b.cov[i]+x*y*delta[pairs[i][0]]*delta[pairs[i][1]]),
   coeff:a.coeff.map((v,i)=>x*v+y*b.coeff[i]),count:a.count+b.count};
}
export function gaussianOverlap(a,b){
 const c=a.cov.map((v,i)=>v+b.cov[i]);
 // Normalize first, avoiding overflow/underflow for large or thin shapes.
 const s=Math.max(1e-20,c[0],c[3],c[5]),[xx,xy,xz,yy,yz,zz]=c.map(v=>v/s);
 const A=yy*zz-yz*yz,B=xz*yz-xy*zz,C=xy*yz-xz*yy,D=xx*zz-xz*xz,E=xy*xz-xx*yz,F=xx*yy-xy*xy;
 const det=xx*A+xy*B+xz*C;
 if(!(det>1e-18))return null;
 const [x,y,z]=a.mean.map((v,i)=>(v-b.mean[i])/Math.sqrt(s));
 const d=(A*x*x+D*y*y+F*z*z+2*(B*x*y+C*x*z+E*y*z))/det;
 return Math.exp(-.5*Math.max(0,d))/(Math.sqrt(det)*s**1.5);
}
export function gaussianPairCost(a,b){
 const m=combine(a,b),x=a.mass/m.mass,y=b.mass/m.mass;
 const aa=gaussianOverlap(a,a),ab=gaussianOverlap(a,b),bb=gaussianOverlap(b,b),am=gaussianOverlap(a,m),bm=gaussianOverlap(b,m),mm=gaussianOverlap(m,m);
 if([aa,ab,bb,am,bm,mm].some(v=>v===null||!Number.isFinite(v)))return Infinity;
 const energy=x*x*aa+2*x*y*ab+y*y*bb;
 const shape=Math.max(0,(energy-2*(x*am+y*bm)+mm)/Math.max(energy,1e-30));
 let appearance=0;
 for(let i=0;i<a.coeff.length;i++)appearance+=(i<3?1:.2)*(a.coeff[i]-b.coeff[i])**2/(i<3?3:Math.max(1,a.coeff.length-3));
 return m.mass*(shape+x*y*appearance);
}
function heapPush(heap,item){
 let i=heap.length;heap.push(item);
 while(i>0){const p=(i-1)>>1;if(heap[p].cost<=item.cost)break;heap[i]=heap[p];i=p;}heap[i]=item;
}
function heapPop(heap){
 const first=heap[0],last=heap.pop();
 if(heap.length){let i=0;while(i*2+1<heap.length){
  let j=i*2+1;if(j+1<heap.length&&heap[j+1].cost<heap[j].cost)j++;
  if(heap[j].cost>=last.cost)break;heap[i]=heap[j];i=j;
 }heap[i]=last;}
 return first;
}
export function partitionGaussianPairs(data,ordered,{stride}){
 if(!Number.isSafeInteger(stride)||stride<1)throw Error('GAUSSIAN_PAIR_OPTIONS');
 const groups=[];
 // Keep the worst case small. Extreme reduction still has a valid
 // baseline but is not a validated pairwise simplification mode.
 if(stride>128||stride===1)return Array.from({length:Math.ceil(ordered.length/stride)},(_,i)=>ordered.subarray(i*stride,(i+1)*stride));
 const window=stride*4;
 for(let offset=0;offset<ordered.length;offset+=window){
  const rows=ordered.subarray(offset,Math.min(offset+window,ordered.length)),target=Math.ceil(rows.length/stride);
  if(target===rows.length){for(const i of rows)groups.push(Uint32Array.of(i));continue;}
  const nodes=Array.from(rows,(i,j)=>({state:source(data,i),rows:[i],prev:j-1,next:j+1<rows.length?j+1:-1,alive:true,version:0}));
  const heap=[],cap=2*stride;
  function enqueue(i,j){
   if(i<0||j<0)return;const a=nodes[i],b=nodes[j];
   if(a.state.count+b.state.count>cap)return;
   const cost=gaussianPairCost(a.state,b.state);
   if(Number.isFinite(cost))heapPush(heap,{i,j,cost,av:a.version,bv:b.version});
  }
  for(let i=0;i<nodes.length-1;i++)enqueue(i,i+1);
  let active=nodes.length;
  while(active>target&&heap.length){
   const e=heapPop(heap),a=nodes[e.i],b=nodes[e.j];
   if(!a.alive||!b.alive||a.version!==e.av||b.version!==e.bv||a.next!==e.j)continue;
   a.state=combine(a.state,b.state);a.rows.push(...b.rows);a.next=b.next;a.version++;
   b.alive=false;b.version++;if(a.next>=0)nodes[a.next].prev=e.i;
   active--;enqueue(a.prev,e.i);enqueue(e.i,a.next);
  }
  if(active!==target){
   for(let j=0;j<rows.length;j+=stride)groups.push(rows.subarray(j,j+stride));
  }else for(const node of nodes)if(node.alive)groups.push(Uint32Array.from(node.rows));
 }
 return groups;
}
