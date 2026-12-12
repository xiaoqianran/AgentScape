import {Group,Vector2,Vector3,Quaternion,Matrix4} from 'three';
import {selectMeasuredGaussianCut} from './GaussianOpticalProfile.js';
import {planGaussianCutTransition,applyGaussianTransitionAlpha} from './GaussianCutTransition.js';
import {VisualChunkStream} from './spatial/VisualChunkStream.js';
import {VisualChunkPipeline} from './spatial/VisualChunkPipeline.js';
import {downloadGaussianPage,decodeGaussianPage,gaussianRowBytes} from './GaussianPageManifest.js';
import {selectGaussianHierarchyCut} from './GaussianHierarchyCut.js';
import {packGaussianPages} from './GaussianPageCut.js';
import {gaussianAdmission} from './GaussianSpzData.js';
import {gaussianMeshStorage,releaseGaussianMesh} from './GaussianMeshStorage.js';
import {disposeObject3D} from './disposeObject3D.js';

const MiB=1024*1024,fail=code=>Object.assign(new Error(code),{code});
export async function loadGaussianHierarchy({manifest,source,renderer,GSMesh,signal,fetcher}){
 const {roots,nodes,pages,sourceCount,shDegree,maxDepth,opticalProfile}=manifest;
 const {maxResidentSplats,maxDecodedBytes=128*MiB,maxEncodedBytes=32*MiB,concurrency=2,decodeConcurrency=1,
   focus=[0,0,0],updateDistance=2,pixelError=4,referenceHeight=720,gpuResidency='fixed',
   opticalLod=false,hysteresisRatio=0,visibilityPriority=false,prefetchBytes=0,cacheBytes=0,transitionFrames=0,budgetPriority='error'}=source;
 const opticalOptions=opticalLod===true?{}:opticalLod||null;
 const validBudget=v=>Number.isSafeInteger(v)&&v>=0&&v<=maxDecodedBytes;
 if(!Number.isSafeInteger(transitionFrames)||transitionFrames<0||transitionFrames>60||!['error','cost-aware'].includes(budgetPriority)||!['fixed','compact'].includes(gpuResidency)||!Number.isFinite(hysteresisRatio)||hysteresisRatio<0||hysteresisRatio>.5||!validBudget(prefetchBytes)||!validBudget(cacheBytes)||
   (opticalOptions&&(typeof opticalOptions!=='object'||Array.isArray(opticalOptions)||!Number.isFinite(opticalOptions.maxMAE??12)||(opticalOptions.maxMAE??12)<0||!Number.isFinite(opticalOptions.minSSIM??.92)||(opticalOptions.minSSIM??.92)<0||(opticalOptions.minSSIM??.92)>1||!Number.isFinite(opticalOptions.maxFullMAE??2)||(opticalOptions.maxFullMAE??2)<0)))throw fail('GAUSSIAN_HIERARCHY_RUNTIME_OPTIONS');
 if(!Number.isFinite(pixelError)||pixelError<=0||!Number.isFinite(referenceHeight)||referenceHeight<=0)throw fail('GAUSSIAN_HIERARCHY_CUT_OPTIONS');
 const capacity=Math.min(maxResidentSplats,sourceCount),rowBytes=gaussianRowBytes(shDegree),rootIds=roots.map(n=>n.id);
 gaussianAdmission(capacity,Infinity,renderer.backend.device.limits);
 const rootCount=roots.reduce((n,r)=>n+r.page.splatCount,0),rootBytes=rootCount*rowBytes;
 if(rootCount>capacity)throw fail('GAUSSIAN_COARSE_CAPACITY');
 // Worst case: pinned root coverage + previous and next frontier.
 if(rootBytes+2*capacity*rowBytes>maxDecodedBytes||capacity*rowBytes>256*MiB)throw fail('GAUSSIAN_PAGE_DECODED_BUDGET');
 if([...pages.values()].some(p=>p.encodedBytes>maxEncodedBytes))throw fail('GAUSSIAN_PAGE_BUDGET');
 const object=new Group();object.name='GaussianHierarchyVisual';
 const pipeline=new VisualChunkPipeline({download:(p,s)=>downloadGaussianPage(p,s,fetcher),decode:decodeGaussianPage,
   releaseDecoded:()=>{},downloadConcurrency:concurrency,decodeConcurrency,maxEncodedBytes,maxJobs:concurrency+decodeConcurrency+2});
 const stream=new VisualChunkStream({parent:new Group(),concurrency:concurrency+decodeConcurrency+2,maxChunks:nodes.size,maxBytes:maxDecodedBytes,
   estimateBytes:key=>pages.get(key).decodedBytes,measureBytes:r=>r.bytes,objectOf:r=>r.token,release:()=>{},
   async load(key,s){const p=pages.get(key);return {data:await pipeline.load(p,s,p.encodedBytes),bytes:p.decodedBytes,token:new Group()};}});
 let data=null,mesh=null,storage=null,disposed=false,active=new Map(roots.map(n=>[n.id,n])),selection=null,activeCount=rootCount,updates=0;
 const local=new Vector3(),last=new Vector3(...focus),published=new Vector3(...focus),size=new Vector2(),direction=new Vector3(),lastDirection=new Vector3(),up=new Vector3(),q=new Quaternion(),identity=new Matrix4();
 let transition=null,transitionsStarted=0,transitionsCompleted=0,transitionsSkipped=0,transitionsInterrupted=0;
 let meshRebuilds=0,allocatedSlots=0,measured={status:opticalOptions?'profile-unavailable':'disabled'},prefetched=0,cached=0;
 let scale=referenceHeight/2,requested=[...focus],error=null;
 const abort=()=>dispose();
 signal?.addEventListener('abort',abort,{once:true});
 function dispose(){
   if(disposed)return;disposed=true;signal?.removeEventListener('abort',abort);
   stream.dispose();pipeline.dispose();
   if(mesh){object.remove(mesh);try{releaseGaussianMesh(mesh,data,renderer);}finally{disposeObject3D(mesh);}}
   mesh=null;data=null;storage=null;allocatedSlots=0;active.clear();selection=null;transition=null;
 }
 const getData=id=>stream.resident.get(id)?.data;
 const same=()=>selection&&active.size===selection.target.size&&[...active.keys()].every(id=>selection.target.has(id));
 function makeData(slots){
   const out={position:new Float32Array(slots*4),color:new Float32Array(slots*4),covariance:new Float32Array(slots*8),extra:{}};
   if(shDegree>=1)out.extra.sh1=new Uint32Array(slots*2);if(shDegree>=2)out.extra.sh2=new Uint32Array(slots*4);if(shDegree>=3)out.extra.sh3=new Uint32Array(slots*4);return out;
 }
 function makeMesh(d){const next=new GSMesh(d,{sortIntervalFrames:1});next.traverse(n=>{if(n.isMesh)n.frustumCulled=false;});return next;}
 function measuredCut(camera){
   if(!opticalOptions)return {status:'disabled'};
   // Measurements were made with the asset at identity, ordinary perspective
   // projection and an isolated scene. Do not extrapolate to another pose.
   if(!object.matrixWorld.equals(identity)||camera.view?.enabled||camera.filmOffset||camera.zoom!==1||Math.abs(camera.aspect-size.x/size.y)>1e-6)return {status:'unmeasured-projection'};
   camera.getWorldDirection(direction);camera.getWorldQuaternion(q);up.set(0,1,0).applyQuaternion(q);
   return selectMeasuredGaussianCut(opticalProfile,{width:size.x,height:size.y,zoom:camera.zoom,position:local.toArray(),direction:direction.toArray(),up:up.toArray(),fov:camera.fov,near:camera.near,far:camera.far},{...opticalOptions,capacity});
 }
 function plan(point,projectionScale,match=measured){
   measured=match;
   const bias=visibilityPriority?node=>{const center=node.bounds.min.map((v,i)=>(v+node.bounds.max[i])*.5-point[i]);const n=Math.hypot(...center);return !n||(direction.x*center[0]+direction.y*center[1]+direction.z*center[2])/n>=.15?2:1;}:null;
   selection=match.target?match:selectGaussianHierarchyCut(roots,point,{projectionScale,pixelError,capacity,previous:active,ancestors:nodes,hysteresisRatio,priorityBias:bias,budgetPriority});requested=[...point];
 }
 function pump(){
   const priority=transition?[...transition.target.values()]:selection.priority;
   const wanted=[...new Set([...rootIds,...priority.map(n=>n.id)])],required=new Set([...wanted,...active.keys()]);
   let spare=maxDecodedBytes-[...required].reduce((n,id)=>n+pages.get(id).decodedBytes,0),remaining=Math.min(prefetchBytes,Math.max(0,spare));
   prefetched=0;cached=0;
   // Extra work only after the required target is decoded; never displace
   // coverage or charge speculative pages ahead of the selected frontier.
   if(!transition&&remaining>0&&wanted.every(id=>getData(id))){
     for(const n of selection.priority)for(const child of n.children){const id=child.id,bytes=child.page.decodedBytes;
       if(required.has(id)||bytes>remaining)continue;wanted.push(id);required.add(id);remaining-=bytes;spare-=bytes;prefetched+=bytes;
     }
   }
   const retain=[...active.keys()];remaining=Math.min(cacheBytes,Math.max(0,spare));
   for(const id of [...stream.resident.keys()].reverse()){const bytes=pages.get(id).decodedBytes;if(required.has(id)||bytes>remaining)continue;retain.push(id);remaining-=bytes;cached+=bytes;}
   stream.update(wanted,retain);
 }
 function publish(){
   if(!mesh||mesh.sortPromise!==null)return;
   if(!storage?.complete)storage=gaussianMeshStorage(mesh,data,renderer);
   if(!storage?.complete)return;
   if(transition){
     const t=transition,changed=t.target.size!==selection.target.size||[...t.target.keys()].some(id=>!selection.target.has(id));
     if(changed||++t.step>=transitionFrames){
       installCut([...t.target.values()].sort((a,b)=>a.id.localeCompare(b.id)),t.targetCount);
       active=t.target;published.fromArray(t.focus);updates++;transition=null;transitionsCompleted++;
       if(changed)transitionsInterrupted++;
     }else{
       applyGaussianTransitionAlpha(data,t.segments,getData,t.step/transitionFrames);
       for(const attr of storage.inputs)if(attr.array===data.color)attr.needsUpdate=true;
     }
     return;
   }
   if(same()||!selection.priority.every(n=>getData(n.id)))return;
   if(transitionFrames>1){
     const plan=planGaussianCutTransition(active,selection.target,capacity);
     if(plan){
       installCut(plan.ordered,plan.count);applyGaussianTransitionAlpha(data,plan.segments,getData,0);
       transition={...plan,target:new Map(selection.target),targetCount:selection.count,focus:[...requested],step:0};transitionsStarted++;return;
     }
     transitionsSkipped++;
   }
   installCut([...selection.target.values()].sort((a,b)=>a.id.localeCompare(b.id)),selection.count);
   active=new Map(selection.target);updates++;published.fromArray(requested);
 }
 function installCut(ordered,count){
   const selected=ordered.map(n=>getData(n.id));
   if(gpuResidency==='compact'&&count!==allocatedSlots){
     const nextData=makeData(count);packGaussianPages(selected,nextData);
     const next=makeMesh(nextData),old=mesh,oldData=data;
     object.add(next);object.remove(old);mesh=next;data=nextData;storage=null;allocatedSlots=count;meshRebuilds++;
     try{releaseGaussianMesh(old,oldData,renderer);}finally{disposeObject3D(old);}
     activeCount=count;
   }else{
     activeCount=packGaussianPages(selected,data);for(const attr of storage.inputs)attr.needsUpdate=true;mesh.needsSort=true;
   }
 }
 function status(){
   const current=stream.status(),levels={};
   for(const n of active.values())levels[n.depth]=(levels[n.depth]??0)+1;
   return {mode:'http-hierarchical-lod',status:disposed?'closed':error||(transition?'transitioning':same()?(selection.limited?'budget-limited':'ready'):'streaming'),
     capacity,sourceSplats:sourceCount,activeSplats:activeCount,activeLevels:levels,roots:roots.length,nodes:nodes.size,maxDepth,
     focus:published.toArray(),requestedFocus:[...requested],updates,budgetLimited:selection?.limited??0,
     requestedMaxProjectedError:selection?.maxProjectedError??null,errorMetric:'projected-center-space-bound',pixelError,
     gpuResidency,budgetPriority,allocatedSlots,payloadBytes:allocatedSlots*rowBytes,meshRebuilds,activeIds:[...active.keys()],prefetchPlannedBytes:prefetched,cacheRetainedBytes:cached,transition:{active:!!transition,progress:transition?transition.step/transitionFrames:null,started:transitionsStarted,completed:transitionsCompleted,skippedBudget:transitionsSkipped,interrupted:transitionsInterrupted},optical:{status:measured.status,viewId:measured.viewId??null,mae:measured.mae??null,ssim:measured.ssim??null,fullMAE:measured.fullMAE??null,activeMatch:measured.status==='measured-match'&&!transition&&same()},
     storageBytes:storage?.bytes??null,decodedBytes:current.reservedBytes,pipeline:pipeline.status(),stream:current};
 }
 try{
   while(true){signal?.throwIfAborted();const state=stream.update(rootIds);
     if(state.failed.length||state.faulted)throw fail('GAUSSIAN_COARSE_LOAD_FAILED');if(state.ready)break;
     await new Promise(r=>setTimeout(r,5));}
   signal?.throwIfAborted();
   allocatedSlots=gpuResidency==='compact'?rootCount:capacity;data=makeData(allocatedSlots);
   activeCount=packGaussianPages(rootIds.map(getData),data);
   mesh=makeMesh(data);object.add(mesh);
   plan(focus,scale);
   return {object,format:'gaussian-pages',sourceSplatCount:sourceCount,get splatCount(){return activeCount;},
     get sampled(){return activeCount!==sourceCount;},get payloadBytes(){return allocatedSlots*rowBytes;},get lod(){return status();},status,
     update(camera){
       if(disposed||!camera?.isPerspectiveCamera)return status();
       object.updateWorldMatrix(true,false);camera.getWorldPosition(local);object.worldToLocal(local);
       renderer.getDrawingBufferSize?.(size);const height=size.y||referenceHeight;
       const nextScale=height*camera.zoom/(2*Math.tan(camera.fov*Math.PI/360));
       if(visibilityPriority){camera.getWorldDirection(direction);if(!object.matrixWorld.equals(identity))direction.transformDirection(new Matrix4().copy(object.matrixWorld).invert());}
       const match=measuredCut(camera),matchChanged=match.status!==measured.status||match.viewId!==measured.viewId;
       if(local.distanceToSquared(last)>=updateDistance*updateDistance||Math.abs(nextScale-scale)>1e-3||matchChanged||(visibilityPriority&&direction.distanceToSquared(lastDirection)>.01)){
         last.copy(local);lastDirection.copy(direction);scale=nextScale;plan(local.toArray(),scale,match);}
       publish();pump();if(!transition&&same())published.fromArray(requested);
       error=[...stream.failed].some(id=>selection.target.has(id)||rootIds.includes(id))?'page-failed':null;return status();
     },retryFailed(){for(const key of stream.failed)stream.retry(key);},dispose};
 }catch(error){dispose();throw error;}
}
