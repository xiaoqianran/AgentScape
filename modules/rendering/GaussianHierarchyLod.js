import {Group,Vector2,Vector3} from 'three';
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
 const {roots,nodes,pages,sourceCount,shDegree,maxDepth}=manifest;
 const {maxResidentSplats,maxDecodedBytes=128*MiB,maxEncodedBytes=32*MiB,concurrency=2,decodeConcurrency=1,
   focus=[0,0,0],updateDistance=2,pixelError=4,referenceHeight=720}=source;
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
 const local=new Vector3(),last=new Vector3(...focus),published=new Vector3(...focus),size=new Vector2();
 let scale=referenceHeight/2,requested=[...focus],error=null;
 const abort=()=>dispose();
 signal?.addEventListener('abort',abort,{once:true});
 function dispose(){
   if(disposed)return;disposed=true;signal?.removeEventListener('abort',abort);
   stream.dispose();pipeline.dispose();
   if(mesh){object.remove(mesh);try{releaseGaussianMesh(mesh,data,renderer);}finally{disposeObject3D(mesh);}}
   mesh=null;data=null;storage=null;active.clear();selection=null;
 }
 const getData=id=>stream.resident.get(id)?.data;
 const same=()=>selection&&active.size===selection.target.size&&[...active.keys()].every(id=>selection.target.has(id));
 function plan(point,projectionScale){selection=selectGaussianHierarchyCut(roots,point,{projectionScale,pixelError,capacity});requested=[...point];}
 function pump(){stream.update([...rootIds,...selection.priority.map(n=>n.id)],[...active.keys()]);}
 function publish(){
   if(!mesh||mesh.sortPromise!==null||same()||!selection.priority.every(n=>getData(n.id)))return;
   if(!storage?.complete)storage=gaussianMeshStorage(mesh,data,renderer);
   if(!storage?.complete)return;
   // Publish the entire frontier atomically once all its independent pages
   // are verified and decoded. Previous coverage stays on screen on failure.
   const ordered=[...selection.target.values()].sort((a,b)=>a.id.localeCompare(b.id));
   activeCount=packGaussianPages(ordered.map(n=>getData(n.id)),data);
   for(const attr of storage.inputs)attr.needsUpdate=true;
   mesh.needsSort=true;active=new Map(selection.target);updates++;published.fromArray(requested);
 }
 function status(){
   const current=stream.status(),levels={};
   for(const n of active.values())levels[n.depth]=(levels[n.depth]??0)+1;
   return {mode:'http-hierarchical-lod',status:disposed?'closed':error||(same()?(selection.limited?'budget-limited':'ready'):'streaming'),
     capacity,sourceSplats:sourceCount,activeSplats:activeCount,activeLevels:levels,roots:roots.length,nodes:nodes.size,maxDepth,
     focus:published.toArray(),requestedFocus:[...requested],updates,budgetLimited:selection?.limited??0,
     requestedMaxProjectedError:selection?.maxProjectedError??null,errorMetric:'projected-center-space-bound',pixelError,
     storageBytes:storage?.bytes??null,decodedBytes:current.reservedBytes,pipeline:pipeline.status(),stream:current};
 }
 try{
   while(true){signal?.throwIfAborted();const state=stream.update(rootIds);
     if(state.failed.length||state.faulted)throw fail('GAUSSIAN_COARSE_LOAD_FAILED');if(state.ready)break;
     await new Promise(r=>setTimeout(r,5));}
   signal?.throwIfAborted();
   data={position:new Float32Array(capacity*4),color:new Float32Array(capacity*4),covariance:new Float32Array(capacity*8),extra:{}};
   if(shDegree>=1)data.extra.sh1=new Uint32Array(capacity*2);
   if(shDegree>=2)data.extra.sh2=new Uint32Array(capacity*4);
   if(shDegree>=3)data.extra.sh3=new Uint32Array(capacity*4);
   activeCount=packGaussianPages(rootIds.map(getData),data);
   mesh=new GSMesh(data,{sortIntervalFrames:1});object.add(mesh);mesh.traverse(n=>{if(n.isMesh)n.frustumCulled=false;});
   plan(focus,scale);
   return {object,format:'gaussian-pages',sourceSplatCount:sourceCount,get splatCount(){return activeCount;},
     get sampled(){return activeCount!==sourceCount;},payloadBytes:capacity*rowBytes,get lod(){return status();},status,
     update(camera){
       if(disposed||!camera?.isPerspectiveCamera)return status();
       object.updateWorldMatrix(true,false);camera.getWorldPosition(local);object.worldToLocal(local);
       const height=renderer.getDrawingBufferSize?.(size)?.y||referenceHeight;
       const nextScale=height*camera.zoom/(2*Math.tan(camera.fov*Math.PI/360));
       if(local.distanceToSquared(last)>=updateDistance*updateDistance||Math.abs(nextScale-scale)>1e-3){
         last.copy(local);scale=nextScale;plan(local.toArray(),scale);}
       publish();pump();if(same())published.fromArray(requested);
       error=stream.failed.size?'page-failed':null;return status();
     },retryFailed(){for(const key of stream.failed)stream.retry(key);},dispose};
 }catch(error){dispose();throw error;}
}
