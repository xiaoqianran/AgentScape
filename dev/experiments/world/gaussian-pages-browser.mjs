import * as THREE from 'three/webgpu';
import {createRenderer,disposeOwnedRenderer} from '../../../modules/rendering/createRenderer.js';
import {loadGaussianSplatVisual} from '../../../modules/rendering/loadGaussianSplatVisual.js';
import {decodeGaussianSpz} from '../../../modules/rendering/GaussianSpzData.js';
import {packGaussianPages} from '../../../modules/rendering/GaussianPageCut.js';
import {GSMesh} from 'three-gsmesh';
import {releaseGaussianMesh} from '../../../modules/rendering/GaussianMeshStorage.js';
import {disposeObject3D} from '../../../modules/rendering/disposeObject3D.js';
const assert=(v,m)=>{if(!v)throw Error(m);};
export async function runGaussianPagesCheck({url,referenceUrls}){
 const {renderer,info}=await createRenderer({mode:'webgpu',antialias:false});
 renderer.setSize(640,360);document.body.appendChild(renderer.domElement);
 const device=renderer.backend.device,errors=[];
 device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(55,16/9,.1,120);
 scene.background=new THREE.Color(0x101010);
 const pose=x=>{camera.position.set(x,0,5);camera.lookAt(x,0,0);camera.updateMatrixWorld(true);};
 const draw=async()=>{renderer.render(scene,camera);await device.queue.onSubmittedWorkDone();};
 const capture=async()=>{await draw();await draw();const b=await new Promise(r=>renderer.domElement.toBlob(r)),bitmap=await createImageBitmap(b),c=new OffscreenCanvas(bitmap.width,bitmap.height),ctx=c.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();return ctx.getImageData(0,0,c.width,c.height).data;};
 let loaded;
 try{
  pose(0);
  loaded=await loadGaussianSplatVisual({source:{format:'gaussian-pages',url,maxResidentSplats:6144,nearDistance:6,updateDistance:1,hysteresis:1,maxDecodedBytes:640*1024,maxEncodedBytes:1024*1024,focus:[0,0,5]},renderer});
  scene.add(loaded.object);
  const initial=loaded.status(),originalMesh=loaded.object.children[0];assert(initial.activeSplats===2048,'COARSE_COUNT');
  assert(initial.pipeline.downloaded===2,'INITIAL_DOWNLOADS');
  const samples=[];let retryVerified=false;
  for(const x of [0,16,0,16]){
   pose(x);
   let status;
   for(let i=0;i<180;i++){status=loaded.update(camera);await draw();
    if(status.status==='page-failed'){
      assert(!retryVerified&&x===16&&status.activeSplats===2048&&status.activeFine===0,'FALLBACK_COVERAGE_LOST '+JSON.stringify(status));
      const fallback=await capture();let visible=0;for(let j=0;j<fallback.length;j+=4)if(Math.max(fallback[j],fallback[j+1],fallback[j+2])>70)visible++;
      assert(visible>100,'FAILED_PAGE_BLANK_SCREEN');retryVerified=true;loaded.retryFailed();
    }
    if(status.focus[0]===x&&status.activeFine===1&&status.activeSplats===5120&&status.stream.pending===0)break;await new Promise(r=>setTimeout(r,5));}
   status=loaded.status();assert(status.activeFine===1&&status.activeSplats===5120&&status.focus[0]===x,'CUT_NOT_READY '+JSON.stringify(status));
   assert(loaded.object.children[0]===originalMesh,'MESH_RECREATED');
   const actual=await capture(),memory=renderer.info.memory.storageAttributesSize;
   loaded.object.visible=false;
   // Fetch independent reference only after all streaming assertions.
   const selected=await Promise.all(referenceUrls[x===0?0:1].map(async url=>(await decodeGaussianSpz(new Uint8Array(await (await fetch(url)).arrayBuffer()))).data));
   const data={position:new Float32Array(5120*4),color:new Float32Array(5120*4),covariance:new Float32Array(5120*8),extra:{}};
   packGaussianPages(selected,data);
   const ref=new GSMesh(data,{sortIntervalFrames:1});ref.traverse(n=>{if(n.isMesh)n.frustumCulled=false;});scene.add(ref);
   const expected=await capture();let max=0,changed=0,visible=0;
   for(let i=0;i<actual.length;i++){let d=Math.abs(actual[i]-expected[i]);max=Math.max(max,d);if(d)changed++;}
   for(let i=0;i<actual.length;i+=4)if(Math.max(actual[i],actual[i+1],actual[i+2])>70)visible++;
   ref.removeFromParent();releaseGaussianMesh(ref,data,renderer);disposeObject3D(ref);loaded.object.visible=true;
   assert(max===0&&visible>100,'PIXEL_MISMATCH '+JSON.stringify({max,changed,visible}));
   assert(renderer.info.memory.storageAttributesSize===memory,'REFERENCE_STORAGE_LEAK');
   samples.push({x,max,changed,visible,memory,activeSplats:status.activeSplats,downloaded:status.pipeline.downloaded,decodedBytes:status.decodedBytes,active:status.stream.residentIds});
  }
  assert(retryVerified,'FAILED_PAGE_RETRY_NOT_TESTED');
  loaded.object.removeFromParent();loaded.dispose();await device.queue.onSubmittedWorkDone();
  const closed=loaded.status();assert(closed.stream.reservedBytes===0&&closed.pipeline.encodedBytes===0,'CPU_RESERVATION_LEAK');
  assert(renderer.info.memory.storageAttributesSize===0,'GPU_STORAGE_LEAK');assert(!errors.length,'GPU_ERRORS '+errors);
  return {info,retryVerified,initial:{count:initial.activeSplats,downloads:initial.pipeline.downloaded},samples,closed:{decodedBytes:closed.decodedBytes,encodedBytes:closed.pipeline.encodedBytes,storage:renderer.info.memory.storageAttributesSize},errors};
 }finally{loaded?.dispose();renderer.domElement.remove();await disposeOwnedRenderer(renderer);}
}
