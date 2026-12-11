import {Group,Vector3} from 'three';
import {VisualChunkStream} from './spatial/VisualChunkStream.js';
import {VisualChunkPipeline} from './spatial/VisualChunkPipeline.js';
import {parseGaussianPageManifest,readGaussianHttpBytes,downloadGaussianPage,decodeGaussianPage,gaussianRowBytes} from './GaussianPageManifest.js';
import {selectGaussianPageCut,packGaussianPages} from './GaussianPageCut.js';
import {gaussianAdmission} from './GaussianSpzData.js';
import {supportsGaussianStorage,gaussianMeshStorage,releaseGaussianMesh} from './GaussianMeshStorage.js';
import {disposeObject3D} from './disposeObject3D.js';
import {parseGaussianHierarchy} from './GaussianHierarchyCut.js';
import {loadGaussianHierarchy} from './GaussianHierarchyLod.js';
const MiB=1024*1024;
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const fail=code=>Object.assign(new Error(code),{code});
const validPoint=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);

export async function loadStreamedGaussianLod({source,renderer,GSMesh,signal,fetcher=fetch}){
  if(!supportsGaussianStorage(renderer))throw fail('GAUSSIAN_DYNAMIC_BACKEND_UNSUPPORTED');
  const {maxResidentSplats,nearDistance=12,updateDistance=2,hysteresis=2,focus=[0,0,0],
    maxDecodedBytes=128*MiB,maxEncodedBytes=32*MiB,concurrency=2,decodeConcurrency=1}=source;
  if(!integer(maxResidentSplats,1,4194304)||!integer(maxDecodedBytes,1,512*MiB)||
    !integer(maxEncodedBytes,1,256*MiB)||!integer(concurrency,1,8)||!integer(decodeConcurrency,1,4)||
    !Number.isFinite(nearDistance)||nearDistance<0||!Number.isFinite(updateDistance)||updateDistance<=0||
    !Number.isFinite(hysteresis)||hysteresis<0||!validPoint(focus))throw fail('GAUSSIAN_PAGE_OPTIONS_INVALID');
  if(typeof source.url!=='string'||!source.url.trim())throw fail('GAUSSIAN_PAGE_URL_INVALID');
  const url=new URL(source.url,globalThis.location?.href);
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw fail('GAUSSIAN_PAGE_URL_INVALID');
  if(source.sha256!=null&&!/^[a-f0-9]{64}$/.test(source.sha256))throw fail('GAUSSIAN_PAGE_MANIFEST_INTEGRITY_INVALID');
  const manifestBytes=await readGaussianHttpBytes(url.href,{signal,maxBytes:4*MiB,sha256:source.sha256??null,fetcher});
  const raw=JSON.parse(new TextDecoder().decode(manifestBytes));
  if(raw.schemaVersion===2)return loadGaussianHierarchy({manifest:parseGaussianHierarchy(raw,url.href),source,renderer,GSMesh,signal,fetcher});
  const manifest=parseGaussianPageManifest(raw,url.href);
  const {cells,pages,shDegree,sourceCount}=manifest;
  const capacity=Math.min(maxResidentSplats,sourceCount),rowBytes=gaussianRowBytes(shDegree);
  gaussianAdmission(capacity,Infinity,renderer.backend.device.limits);
  const coarse=cells.map(c=>c.coarse),coarseBytes=coarse.reduce((n,p)=>n+p.decodedBytes,0);
  if(coarse.reduce((n,p)=>n+p.splatCount,0)>capacity)throw fail('GAUSSIAN_COARSE_CAPACITY');
  // Two complete fine/coarse cuts can coexist during a transition.
  // Keep coarse coverage resident throughout. Bound all page allocations.
  if(coarseBytes+capacity*rowBytes>maxDecodedBytes||capacity*rowBytes>256*MiB)
    throw fail('GAUSSIAN_PAGE_DECODED_BUDGET');
  if([...pages.values()].some(p=>p.encodedBytes>maxEncodedBytes||p.decodedBytes>maxDecodedBytes-coarseBytes&&p.id.endsWith(':fine')))
    throw fail('GAUSSIAN_PAGE_BUDGET');
  const decodedRoot=new Group(),object=new Group();object.name='GaussianSplatVisual';
  const pipeline=new VisualChunkPipeline({download:(p,s)=>downloadGaussianPage(p,s,fetcher),decode:decodeGaussianPage,
    releaseDecoded:()=>{},downloadConcurrency:concurrency,decodeConcurrency,maxEncodedBytes,maxJobs:concurrency+decodeConcurrency+2});
  const stream=new VisualChunkStream({parent:decodedRoot,concurrency:concurrency+decodeConcurrency+2,
    maxChunks:cells.length*2,maxBytes:maxDecodedBytes,estimateBytes:key=>pages.get(key).decodedBytes,
    measureBytes:resource=>resource.bytes,objectOf:resource=>resource.token,release:()=>{},
    async load(key,s){const page=pages.get(key);const data=await pipeline.load(page,s,page.encodedBytes);return {data,bytes:page.decodedBytes,token:new Group()};}});
  const coarseIds=coarse.map(p=>p.id);
  let mesh=null,data=null,storage=null,active=new Map(),selected=null,disposed=false,updates=0,limited=0;
  const local=new Vector3(),last=new Vector3(...focus),publishedFocus=new Vector3(...focus);
  let requestedFocus=[...focus],activeCount=0,error=null;
  const abort=()=>dispose();
  signal?.addEventListener('abort',abort,{once:true});
  function dispose(){
    if(disposed)return;disposed=true;signal?.removeEventListener('abort',abort);
    stream.dispose();pipeline.dispose();
    if(mesh){object.remove(mesh);try{releaseGaussianMesh(mesh,data,renderer);}finally{disposeObject3D(mesh);}}
    mesh=null;data=null;storage=null;active.clear();selected=null;
  }
  const getData=page=>stream.resident.get(page.id)?.data;
  function status(){const current=stream.status(),complete=selected&&cells.every(c=>active.get(c.id)===selected.target.get(c.id));
    return {mode:'http-streamed-lod',status:disposed?'closed':error||(complete?(limited?'budget-limited':'ready'):'streaming'),
    capacity,sourceSplats:sourceCount,activeSplats:activeCount,activeFine:[...active.values()].filter(p=>p.id.endsWith(':fine')).length,
    cells:cells.length,focus:publishedFocus.toArray(),requestedFocus:[...requestedFocus],updates,budgetLimited:limited,
    storageBytes:storage?.bytes??null,decodedBytes:current.reservedBytes,pipeline:pipeline.status(),stream:current};}
  function plan(point){
    selected=selectGaussianPageCut(cells,point,{nearDistance:nearDistance+updateDistance,capacity,
      previous:new Set([...active.values()].map(p=>p.id)),hysteresis});
    requestedFocus=[...point];limited=selected.limited;
  }
  function pump(){
    const wanted=selected.priority.map(p=>p.id);
    // Retaining the active fine pages while downloading an entirely new
    // cut can exceed budget. Downgrades commit first using pinned coarse.
    stream.update([...coarseIds,...wanted],[...active.values()].map(p=>p.id));
  }
  function publish(){
    if(!mesh||mesh.sortPromise!==null)return;
    if(!storage?.complete)storage=gaussianMeshStorage(mesh,data,renderer);
    if(!storage?.complete)return;
    const next=new Map(active);
    // Apply all downgrades first; then admit ready upgrades in priority order.
    for(const cell of cells)if(selected.target.get(cell.id)===cell.coarse)next.set(cell.id,cell.coarse);
    let count=[...next.values()].reduce((n,p)=>n+p.splatCount,0);
    for(const page of selected.priority){
      const id=page.id.slice(0,page.id.lastIndexOf(':')),prior=next.get(id);
      if(page===prior||!getData(page))continue;
      const after=count-prior.splatCount+page.splatCount;
      if(after<=capacity){next.set(id,page);count=after;}
    }
    if(cells.every(c=>next.get(c.id)===active.get(c.id)))return;
    activeCount=packGaussianPages(cells.map(c=>getData(next.get(c.id))),data);
    for(const attribute of storage.inputs)attribute.needsUpdate=true;
    mesh.needsSort=true;active=next;updates++;
    if(cells.every(c=>active.get(c.id)===selected.target.get(c.id)))publishedFocus.fromArray(requestedFocus);
  }
  try{
    // No fine SPZ is fetched until initial coarse coverage is decoded.
    while(true){
      signal?.throwIfAborted();const state=stream.update(coarseIds);
      if(state.failed.length||state.faulted)throw fail('GAUSSIAN_COARSE_LOAD_FAILED');
      if(state.ready)break;
      await new Promise(resolve=>setTimeout(resolve,5));
    }
    signal?.throwIfAborted();
    data={position:new Float32Array(capacity*4),color:new Float32Array(capacity*4),covariance:new Float32Array(capacity*8),extra:{}};
    if(shDegree>=1)data.extra.sh1=new Uint32Array(capacity*2);
    if(shDegree>=2)data.extra.sh2=new Uint32Array(capacity*4);
    if(shDegree>=3)data.extra.sh3=new Uint32Array(capacity*4);
    active=new Map(cells.map(c=>[c.id,c.coarse]));
    activeCount=packGaussianPages(coarse.map(getData),data);
    mesh=new GSMesh(data,{sortIntervalFrames:1});object.add(mesh);
    mesh.traverse(n=>{if(n.isMesh)n.frustumCulled=false;});
    plan(focus);
    // Start upgrades on the first update, not on initial load.
    return {object,format:'gaussian-pages',sourceSplatCount:sourceCount,get splatCount(){return activeCount;},
      get sampled(){return activeCount!==sourceCount;},payloadBytes:capacity*rowBytes,get lod(){return status();},status,
      update(camera){
        if(disposed||!camera?.isCamera)return status();
        object.updateWorldMatrix(true,false);camera.getWorldPosition(local);object.worldToLocal(local);
        if(local.distanceToSquared(last)>=updateDistance*updateDistance){last.copy(local);plan(local.toArray());}
        publish();pump();
        if(cells.every(c=>active.get(c.id)===selected.target.get(c.id)))publishedFocus.fromArray(requestedFocus);
        error=stream.failed.size?'page-failed':null;return status();
      },
      retryFailed(){for(const key of stream.failed)stream.retry(key);},
      dispose};
  }catch(error){dispose();throw error;}
}
