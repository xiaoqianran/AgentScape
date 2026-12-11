import * as THREE from 'three/webgpu';
import {SpzWriter} from '@sparkjsdev/spark';
import {createRenderer} from '../../../modules/rendering/createRenderer.js';
import {loadGaussianSplatVisual} from '../../../modules/rendering/loadGaussianSplatVisual.js';

const assert=(value,message)=>{if(!value)throw Error(message);};
const snapshot=renderer=>({...renderer.info.memory});
async function pixels(renderer,scene,camera){
  for(let i=0;i<3;i++){
    renderer.render(scene,camera);await renderer.backend.device.queue.onSubmittedWorkDone();
  }
  const blob=await new Promise(resolve=>renderer.domElement.toBlob(resolve));
  const bitmap=await createImageBitmap(blob),canvas=new OffscreenCanvas(bitmap.width,bitmap.height),ctx=canvas.getContext('2d');
  ctx.drawImage(bitmap,0,0);bitmap.close();return ctx.getImageData(0,0,canvas.width,canvas.height).data;
}
function diff(a,b){
  let max=0,changed=0,mae=0;
  for(let i=0;i<a.length;i++){const d=Math.abs(a[i]-b[i]);max=Math.max(max,d);mae+=d;if(d)changed++;}
  return {max,changed,mae:mae/a.length};
}
export async function runGaussianDynamicCheck({count=4096,shDegree=0}={}){
  assert(Number.isSafeInteger(count)&&count>=4096&&count%2===0,'BAD_FIXTURE_COUNT');
  const half=count/2,writer=new SpzWriter({numSplats:count,shDegree});
  const sh1=Float32Array.from({length:9},(_,i)=>Math.sin(i)*.08),sh2=Float32Array.from({length:15},(_,i)=>Math.cos(i)*.05),sh3=Float32Array.from({length:21},(_,i)=>Math.sin(i*.3)*.03);
  for(let i=0;i<count;i++){
    const x=i<half?0:16,j=i%half,angle=j*2.399963229728653,z=1-2*(j+.5)/half,r=Math.sqrt(1-z*z);
    writer.setCenter(i,x+r*Math.cos(angle),z,r*Math.sin(angle));
    writer.setAlpha(i,.75);writer.setRgb(i,i<half?.9:.15,.3,i<half?.1:.9);
    const size=.035*Math.sqrt(4096/count);writer.setScale(i,size,size,size);writer.setQuat(i,0,0,0,1);
    if(shDegree)writer.setSh(i,sh1,shDegree>=2?sh2:undefined,shDegree>=3?sh3:undefined);
  }
  const bytes=await writer.finalize(),{renderer,info}=await createRenderer({mode:'webgpu',antialias:false});
  renderer.setSize(640,360);document.body.appendChild(renderer.domElement);
  const device=renderer.backend.device,errors=[];
  device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
  const camera=new THREE.PerspectiveCamera(55,640/360,.1,100);
  const scene=new THREE.Scene();scene.background=new THREE.Color(0x101010);
  const setPose=x=>{camera.position.set(x,0,5);camera.lookAt(x,0,0);camera.updateMatrixWorld(true);};
  let dynamic=null,reference=null;
  const base=snapshot(renderer),samples=[];
  try{
    setPose(0);
    const options={dynamic:true,focus:[0,0,5],cellSize:2,nearDistance:6,farStride:4,updateDistance:1,maxResidentSplats:Math.ceil(count*.75)};
    dynamic=await loadGaussianSplatVisual({source:{data:bytes,format:'spz'},renderer,spatialLod:options});
    scene.add(dynamic.object);
    const original=dynamic.object.children[0];
    await pixels(renderer,scene,camera);
    for(const x of [0,16,0,16,0,16]){
      setPose(x);const lod=dynamic.update(camera);
      const actual=await pixels(renderer,scene,camera);
      assert(dynamic.object.children[0]===original,'MESH_REALLOCATED');
      assert(lod.nearSplats===half&&lod.activeSplats>=Math.ceil(count*.625)&&lod.activeSplats<=Math.ceil(count*.625)+7,'BAD_ACTIVE_COUNT '+JSON.stringify(lod));
      const memory=snapshot(renderer);
      dynamic.object.visible=false;
      reference=await loadGaussianSplatVisual({source:{data:bytes,format:'spz'},renderer,spatialLod:{focus:[x,0,5],cellSize:2,nearDistance:7,farStride:4}});
      scene.add(reference.object);
      assert(reference.splatCount===lod.activeSplats,'SELECTION_COUNT_MISMATCH');
      const expected=await pixels(renderer,scene,camera),difference=diff(actual,expected);
      assert(difference.mae<.15,'PIXEL_MISMATCH '+JSON.stringify(difference));
      let visible=0;for(let i=0;i<actual.length;i+=4)if(Math.max(actual[i],actual[i+1],actual[i+2])>70)visible++;
      assert(visible>100,'NO_VISIBLE_GAUSSIANS');
      reference.object.removeFromParent();reference.dispose();reference=null;dynamic.object.visible=true;
      await device.queue.onSubmittedWorkDone();
      samples.push({x,lod,difference,visible,storageBytes:memory.storageAttributesSize,afterReferenceRelease:snapshot(renderer).storageAttributesSize});
    }
    assert(dynamic.status().updates===5,'CAMERA_UPDATE_NOT_APPLIED '+JSON.stringify(dynamic.status()));
    const beforeRelease=snapshot(renderer);
    const full=await loadGaussianSplatVisual({source:{data:bytes,format:'spz'},renderer});
    dynamic.object.visible=false;scene.add(full.object);await pixels(renderer,scene,camera);
    const fullStorageBytes=snapshot(renderer).storageAttributesSize-beforeRelease.storageAttributesSize;
    full.object.removeFromParent();full.dispose();dynamic.object.visible=true;
    assert(snapshot(renderer).storageAttributesSize===beforeRelease.storageAttributesSize,'FULL_REFERENCE_RELEASE_LEAK');
    dynamic.object.removeFromParent();dynamic.dispose();dynamic=null;
    await device.queue.onSubmittedWorkDone();
    const afterRelease=snapshot(renderer);
    assert(afterRelease.storageAttributesSize===base.storageAttributesSize,'GPU_STORAGE_LEAK '+JSON.stringify({base,afterRelease}));
    assert(!errors.length,'GPU_ERRORS '+errors.join('; '));
    return {backend:info,adapter:renderer.backend.adapter?.info??null,count,shDegree,samples,fullStorageBytes,base,beforeRelease,afterRelease,errors};
  }finally{
    reference?.object.removeFromParent();reference?.dispose();dynamic?.object.removeFromParent();dynamic?.dispose();await renderer.dispose();
  }
}
