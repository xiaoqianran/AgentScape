import * as THREE from 'three';
import { AssetLoader } from '../../../modules/asset/loading/AssetLoader.js';
import { GltfAssetLoader } from '../../../modules/asset/loading/GltfAssetLoader.js';
import { VisualChunkStream } from '../../../modules/rendering/spatial/VisualChunkStream.js';
import { createRenderer, disposeOwnedRenderer } from '../../../modules/rendering/createRenderer.js';
import { disposeObject3D } from '../../../modules/rendering/disposeObject3D.js';

const urls={cabinet:'/assets/cabinet.glb',cheese:'/assets/freight/cheesebox-01-1k.glb',robot:'/assets/agent-robot.glb'};
const regions={
  west:{x:-20,assets:['cheese','cabinet']},
  bridge:{x:0,assets:['cabinet']},
  east:{x:20,assets:['robot','cabinet']}
};
const route=[['west','bridge'],['bridge','east'],['east'],['bridge','east'],['west','bridge']];
const frame=()=>new Promise(requestAnimationFrame);
const must=(value,message)=>{if(!value)throw new Error(message);};
const defer=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
const isZero=s=>s.resources===0&&s.references===0&&s.estimatedResidentBytes===0;
const round=n=>Math.round(n*1000)/1000;

function resources(root) {
  const geometries=new Set(), textures=new Set(), materials=new Set();
  root.traverse(node=>{
    if(node.geometry)geometries.add(node.geometry);
    for(const material of [node.material].flat().filter(Boolean)){
      materials.add(material);
      for(const item of Object.values(material))if(item?.isTexture)textures.add(item);
    }
  });
  return {geometries,textures,materials};
}
function fixture({beforeReturn}={}) {
  const loader=new GltfAssetLoader(), loads=[], manifests=Object.fromEntries(
    Object.entries(urls).map(([id,url])=>[id,{id,source:{kind:'glb',url}}]));
  const loadScene=loader.loadScene.bind(loader);
  loader.loadScene=async url=>{
    const start=performance.now(), root=await loadScene(url);
    const {geometries,textures}=resources(root);
    const item={id:Object.keys(urls).find(id=>urls[id]===url),decodeAndFetchMs:round(performance.now()-start),
      geometries:geometries.size,textures:textures.size,disposedGeometries:0,disposedTextures:0};
    const request=performance.getEntriesByName(new URL(url,location.href).href,'resource').at(-1);
    item.encodedBodyBytes=request?.encodedBodySize??null;
    item.transferBytes=request?.transferSize??null;
    for(const geometry of geometries)geometry.addEventListener('dispose',()=>item.disposedGeometries++);
    for(const texture of textures)texture.addEventListener('dispose',()=>item.disposedTextures++);
    loads.push(item);
    await beforeReturn?.();
    return root;
  };
  return {loads,loader:new AssetLoader({registry:{getManifest:id=>manifests[id],has:id=>Boolean(manifests[id])},
    gltfLoader:loader,maxResidentBytes:64*1024*1024})};
}
function cloneResource(object){
  const {geometries,textures,materials}=resources(object);
  return {geo:[...geometries][0],texture:[...textures][0],material:[...materials][0]};
}
async function checkSharedCancellation() {
  const decoded=defer(),gate=defer(),signal=new AbortController();
  const {loader,loads}=fixture({beforeReturn:()=>{decoded.resolve();return gate.promise;}});
  const cancelled=loader.instantiate('cheese',{signal:signal.signal}).catch(error=>error.code);
  const live=loader.instantiate('cheese');
  const second=loader.instantiate('cheese');
  await decoded.promise;
  must(loader.stats().references===3&&loads.length===1,'CONCURRENT_DECODE_NOT_SHARED');
  signal.abort();gate.resolve();
  const [code,a,b]=await Promise.all([cancelled,live,second]);
  try{
    const x=cloneResource(a.object),y=cloneResource(b.object);
    must(code==='ASSET_CANCELLED'&&loader.stats().references===2,'CANCELLED_ROOT_OR_WRONG_REF_COUNT');
    must(x.geo===y.geo&&x.texture&&x.texture===y.texture&&x.material!==y.material,'INVALID_CLONE_OWNERSHIP');
    disposeObject3D(a.object);disposeObject3D(a.object);
    must(loader.stats().references===1&&!loads[0].disposedTextures&&!loads[0].disposedGeometries,'EARLY_RESOURCE_DISPOSAL');
  }finally{disposeObject3D(a.object);disposeObject3D(b.object);}
  must(isZero(loader.stats())&&loads[0].disposedTextures===loads[0].textures&&
    loads[0].disposedGeometries===loads[0].geometries,'LAST_REF_DID_NOT_DISPOSE');
  const last=fixture(),controller=new AbortController();
  const pending=last.loader.instantiate('cheese',{signal:controller.signal}).catch(error=>error.code);controller.abort();
  must(await pending==='ASSET_CANCELLED'&&isZero(last.loader.stats())&&last.loads.length===1&&
    last.loads[0].disposedTextures===last.loads[0].textures&&last.loads[0].disposedGeometries===last.loads[0].geometries,'LAST_PENDING_CANCEL_NOT_RELEASED');
  return {sharedLoads:loads,onlyCancelledLoad:last.loads,code};
}
async function regionResource(id,loader,signal){
  const {x,assets}=regions[id],object=new THREE.Group();
  object.name=id;object.position.x=x;
  const outcomes=await Promise.allSettled(assets.map(asset=>loader.instantiate(asset,{signal})));
  const owned=outcomes.filter(o=>o.status==='fulfilled').map(o=>o.value.object);
  const release=()=>{object.removeFromParent();for(const root of owned)disposeObject3D(root);object.clear();};
  if(signal?.aborted||owned.length!==assets.length){
    release();
    throw outcomes.find(o=>o.status==='rejected')?.reason??new Error('ASSET_CANCELLED');
  }
  owned.forEach((root,i)=>{
    const box=new THREE.Box3().setFromObject(root), size=box.getSize(new THREE.Vector3()),center=box.getCenter(new THREE.Vector3());
    const scale=2.5/Math.max(size.x,size.y,size.z);
    root.scale.multiplyScalar(scale);
    root.position.add(new THREE.Vector3(3*i-center.x*scale,-box.min.y*scale,-center.z*scale));
    object.add(root);
  });
  return {object,dispose:release};
}
function counters(renderer) {
  const {memory,render}=renderer.info;
  return {textureBytes:memory?.texturesSize??null,totalBytes:memory?.total??null,textures:memory?.textures??null,
    geometries:memory?.geometries??null,calls:render?.drawCalls??render?.calls??null};
}
async function runRoute(mode,renderer){
  const {loader,loads}=fixture();
  const scene=new THREE.Scene(),world=new THREE.Group(),camera=new THREE.PerspectiveCamera(70,16/9,.05,80);
  const sky=new THREE.HemisphereLight(0xffffff,0x666666,2);
  scene.add(world,sky);
  const eager=new Map(),reports=[];
  const stream=mode==='stream'?new VisualChunkStream({parent:world,concurrency:2,maxChunks:2,
    load:(id,signal)=>regionResource(id,loader,signal),objectOf:r=>r.object,release:r=>r.dispose()}):null;
  const readback=new OffscreenCanvas(640,360).getContext('2d',{willReadFrequently:true});
  async function capture(){
    readback.clearRect(0,0,640,360);
    readback.drawImage(renderer.domElement,0,0);
    const {data}=readback.getImageData(0,0,640,360);
    let foreground=0;
    for(let i=0;i<data.length;i+=4)
      if(data[i+3]&&(data[i]!==data[0]||data[i+1]!==data[1]||data[i+2]!==data[2]))foreground++;
    must(foreground>0,'BLANK_RENDER_READBACK');
    const hash=await crypto.subtle.digest('SHA-256',data);
    return {foreground,sha256:[...new Uint8Array(hash)].map(n=>n.toString(16).padStart(2,'0')).join('')};
  }
  async function draw(snapshot=false){
    renderer.render(scene,camera);
    const stats=counters(renderer);
    const pixels=snapshot?capture():null;
    if(renderer.backend.isWebGPUBackend)await renderer.backend.device.queue.onSubmittedWorkDone();
    else renderer.backend.gl.finish();
    return {stats,pixels:await pixels};
  }
  try{
    if(!stream){
      const ids=Object.keys(regions), outcomes=await Promise.allSettled(ids.map(id=>regionResource(id,loader)));
      outcomes.forEach((o,i)=>{if(o.status==='fulfilled')eager.set(ids[i],o.value);});
      if(eager.size!==ids.length)throw outcomes.find(o=>o.status==='rejected').reason;
    }
    for(const ids of route){
      const start=performance.now();
      if(stream){
        for(;;){
          const state=stream.update(ids);
          must(!state.errors&&!state.faulted&&!state.disposeErrors,'REGION_STREAM_ERROR');
          if(state.ready)break;
          must(performance.now()-start<10000,'REGION_READINESS_TIMEOUT');
          await frame();
        }
      }else{world.clear();for(const id of ids)world.add(eager.get(id).object);}
      must(world.children.length===ids.length&&ids.every(id=>world.getObjectByName(id)),'WRONG_RENDERED_REGIONS');
      const center=ids.reduce((acc,id)=>acc+regions[id].x,0)/ids.length;
      camera.position.set(center,9,21);camera.lookAt(center,0,0);
      const {stats:gpu}=await draw();
      must(gpu.calls>0,'EMPTY_DRAW');
      // Follow-up draw after asynchronous browser bookkeeping can settle.
      await frame();
      const readyAndFirstDrawMs=round(performance.now()-start);
      const {stats,pixels}=await draw(true);
      reports.push({regions:ids,readyAndFirstDrawMs,asset:loader.stats(),renderer:stats,pixels,
        decodedSoFar:loads.length,textureDisposals:loads.reduce((sum,row)=>sum+row.disposedTextures,0),
        geometryDisposals:loads.reduce((sum,row)=>sum+row.disposedGeometries,0)});
    }
    // On the streamed route neither disjoint source stays resident, while
    // the bridge keeps the shared cabinet alive during both handoffs.
    const counts=Object.fromEntries(Object.keys(urls).map(id=>[id,loads.filter(l=>l.id===id).length]));
    must(counts.cabinet===1&&counts.cheese===(stream?2:1)&&counts.robot===1,'WRONG_DECODE_COUNT');
    must(reports.every(r=>r.asset.resources===(stream?2:3)),'WRONG_REGIONAL_DECODED_RESIDENCY');
    if(stream)must(reports[1].textureDisposals>0&&reports[1].geometryDisposals>0,'WEST_RESOURCE_DID_NOT_UNLOAD');
  }finally{stream?.dispose();for(const resource of eager.values())resource.dispose();}
  must(isZero(loader.stats())&&!world.children.length,'OWNERSHIP_LEAK');
  must(loads.every(l=>l.geometries===l.disposedGeometries&&l.textures===l.disposedTextures),'GPU_OBJECT_DISPOSAL_NOT_BALANCED');
  const {stats:closedRenderer}=await draw();
  must(['textures','geometries','textureBytes','totalBytes'].every(key=>Number.isFinite(closedRenderer[key])),
    'CLOSED_RENDERER_COUNTERS_UNAVAILABLE');
  return {mode,stops:reports,loads,closed:{asset:loader.stats(),renderer:closedRenderer,stream:stream?.status()??null}};
}

export async function measureRegionAssets(mode='webgl2') {
  const {renderer,info}=await createRenderer({mode,antialias:false});
  renderer.setPixelRatio(1);renderer.setSize(640,360);
  const gl=renderer.backend.gl,ext=gl?.getExtension('WEBGL_debug_renderer_info');
  const adapterInfo=renderer.backend.device?.adapterInfo;
  const adapter=adapterInfo?{vendor:adapterInfo.vendor,architecture:adapterInfo.architecture,
    description:adapterInfo.description,fallback:adapterInfo.isFallbackAdapter??null}:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):null;
  document.body.append(renderer.domElement);
  try{
    const eager=await runRoute('eager',renderer),stream=await runRoute('stream',renderer);
    must(eager.stops.every((stop,i)=>stop.renderer.calls===stream.stops[i].renderer.calls),'VISIBLE_DRAW_COUNT_CHANGED');
    must(eager.stops.every((stop,i)=>stop.pixels.sha256===stream.stops[i].pixels.sha256),'REGIONAL_RGBA_MISMATCH');
    const closureKeys=['textures','geometries','textureBytes','totalBytes'];
    must(closureKeys.every(key=>eager.closed.renderer[key]===stream.closed.renderer[key]),'WARMED_RENDERER_CLOSURES_DIFFER');
    const cancelled=await checkSharedCancellation();
    return {schema:1,scope:'AssetLoader references and renderer accounting, not device VRAM or JS heap',
      browser:navigator.userAgent,three:THREE.REVISION,backend:info.backend,adapter,resolution:[640,360],eager,stream,cancelled};
  }finally{await disposeOwnedRenderer(renderer);renderer.domElement.remove();}
}
