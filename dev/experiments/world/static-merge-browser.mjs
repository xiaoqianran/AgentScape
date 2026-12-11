import * as THREE from 'three/webgpu';
import {createRenderer,disposeOwnedRenderer} from '../../../modules/rendering/createRenderer.js';
import {StaticMeshMerge} from '../../../modules/rendering/StaticMeshMerge.js';
const check=(v,m)=>{if(!v)throw Error(m);};
export async function runStaticMergeCheck(){
 const {renderer,info}=await createRenderer({mode:'webgpu',antialias:false});
 renderer.setSize(960,540);document.body.appendChild(renderer.domElement);
 const device=renderer.backend.device,errors=[];
 device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(50,960/540,.1,100);
 scene.background=new THREE.Color(0x101010);camera.position.set(0,0,0);camera.lookAt(0,0,-20);
 const material=new THREE.MeshBasicMaterial({color:0xc76c38}),objects=[];
 for(let y=0;y<10;y++)for(let x=0;x<20;x++){
   const g=new THREE.BoxGeometry(.6,.6,.6);g.clearGroups();
   const m=new THREE.Mesh(g,material);m.position.set((x-9.5)*.85,(y-4.5)*.85,-20);scene.add(m);objects.push(m);
 }
 const batch=new StaticMeshMerge(scene,objects,{maxBatchMeshes:100});
 const original=objects.map(o=>o.geometry);
 const draw=async merged=>{renderer.info.reset();if(merged)batch.render(camera,()=>renderer.render(scene,camera));else renderer.render(scene,camera);
  const calls=renderer.info.render.drawCalls;await device.queue.onSubmittedWorkDone();return calls;};
 const capture=async()=>{const blob=await new Promise(r=>renderer.domElement.toBlob(r)),bitmap=await createImageBitmap(blob),c=new OffscreenCanvas(bitmap.width,bitmap.height),ctx=c.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();return ctx.getImageData(0,0,c.width,c.height).data;};
 const diff=(a,b)=>{let max=0,changed=0;for(let i=0;i<a.length;i++){const d=Math.abs(a[i]-b[i]);max=Math.max(max,d);if(d>2)changed++;}return {max,changed};};
 try{
   const samples=[];
   for(const x of [0,1,-1]){
    camera.position.x=x;camera.lookAt(0,0,-20);camera.updateMatrixWorld(true);
    await draw(false);const nativeDraws=await draw(false),native=await capture();
    await draw(true);const mergedDraws=await draw(true),merged=await capture(),difference=diff(native,merged);
    check(difference.changed===0,'MERGE_PIXEL_MISMATCH '+JSON.stringify(difference));
    check(nativeDraws>=200&&mergedDraws<nativeDraws/10,'DRAW_CALLS '+JSON.stringify({nativeDraws,mergedDraws}));
    check(objects.every((o,i)=>o.visible&&o.geometry===original[i]&&o.parent===scene)&&scene.children.length===objects.length,'ORIGINALS_CHANGED');
    samples.push({x,nativeDraws,mergedDraws,difference});
   }
   objects[0].position.x+=.4;
   const fallbackDraws=await draw(true),fallback=await capture();
   await draw(false);const native=await capture(),difference=diff(native,fallback);
   check(batch.diagnostics().fallbackBatches===1&&difference.changed===0,'EDIT_FALLBACK_FAILED '+JSON.stringify(difference));
   const diagnostics=batch.diagnostics(),before=renderer.info.memory.geometries;
   batch.dispose();await device.queue.onSubmittedWorkDone();
   check(renderer.info.memory.geometries===before-2,'MERGE_GEOMETRY_LEAK');
   check(!errors.length,'GPU_ERRORS');
   return {info,samples,fallback:{draws:fallbackDraws,difference},diagnostics,errors};
 }finally{batch.dispose();for(const m of objects)m.geometry.dispose();material.dispose();renderer.domElement.remove();await disposeOwnedRenderer(renderer);}
}
