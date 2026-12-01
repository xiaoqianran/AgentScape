import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RenderingSystem } from '../../../modules/world/runtime/systems/RenderingSystem.js';

const ensure=(v,m)=>{if(!v)throw Error(m);};
export async function runGpuMeshletsBaseline({container,width=960,height=540}={}){
  container.style.width=width+'px';container.style.height=height+'px';
  const scene=new THREE.Scene(),parts=[0,5,30].map(x=>new THREE.SphereGeometry(1,48,32).translate(x,0,-10));
  const geometry=mergeGeometries(parts),material=new THREE.MeshStandardMaterial({color:0x24aaff});
  parts.forEach(g=>g.dispose());
  const mesh=new THREE.Mesh(geometry,material),wall=new THREE.Mesh(new THREE.BoxGeometry(4,4,.2),new THREE.MeshStandardMaterial({color:0xbea37f}));
  wall.position.z=-4;scene.add(mesh,wall,new THREE.HemisphereLight(0xffffff,0x8899bb,3));
  const errors=[],rendering=new RenderingSystem({container,scene,rendererMode:'webgpu',
    events:{emit:(name,data)=>{if(name.includes('error'))errors.push({name,data});}}});
  let device,listener,adapter;
  try{
    await rendering.init();const r=rendering.renderer;device=r.backend.device;
    listener=e=>errors.push(e.error.message);device.addEventListener('uncapturederror',listener);
    rendering.applyEnvironment({camera:{position:[0,0,0],target:[0,0,-10]},gpuMeshletMeshes:[mesh],gpuOccluders:[wall],
      rendering:{background:0x101820,fog:{near:100,far:200}}});
    adapter=rendering.gpuMeshlets;ensure(adapter.batches.length===1,'BATCH_MISSING');
    const batch=adapter.batches[0];const frame=async()=>{rendering.render();await device.queue.onSubmittedWorkDone();};
    const capture=async()=>{
      const bitmap=await createImageBitmap(await new Promise(resolve=>r.domElement.toBlob(resolve)));
      const canvas=new OffscreenCanvas(bitmap.width,bitmap.height),ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();
      return ctx.getImageData(0,0,canvas.width,canvas.height).data;
    };
    const results=[];
    for(const [name,move] of [
      ['occluded',()=>{wall.visible=true;wall.position.x=0;}],
      ['occluder moved',()=>{wall.position.x=-12;}],
      ['occluder hidden',()=>{wall.visible=false;}],
      ['camera moved',()=>{wall.visible=true;wall.position.x=0;rendering.camera.position.x=4;rendering.camera.lookAt(0,0,-10);}],
      ['odd resize',()=>{rendering.camera.position.x=0;rendering.camera.lookAt(0,0,-10);container.style.width=(width-1)+'px';container.style.height=(height-1)+'px';rendering.resize();}],
      ['partial coverage',()=>{wall.scale.x=.12;}],
      ['unsafe occluder',()=>{wall.scale.x=1;wall.material.alphaTest=.1;}]]){
      move();rendering.gpuMeshlets=null;await frame();await frame();const native=await capture();
      rendering.gpuMeshlets=adapter;await frame();await frame();const optimized=await capture();
      const commands=new Uint32Array(await r.getArrayBufferAsync(batch.indirect));
      const counts=batch.clusters.map((c,i)=>({first:c.firstIndex,visible:commands[i*5+1],triangles:c.indexCount/3}));
      const region=[0,1,2].map(i=>counts.filter(c=>c.first>=i*geometry.index.count/3&&c.first+c.triangles*3<=(i+1)*geometry.index.count/3));
      let changed=0,maxDifference=0;for(let i=0;i<native.length;i+=4){const d=Math.max(...[0,1,2].map(k=>Math.abs(native[i+k]-optimized[i+k])));if(d>2)changed++;maxDifference=Math.max(maxDifference,d);}
      const visible=region.map(cs=>cs.filter(c=>c.visible).length),total=region.map(cs=>cs.length);
      results.push({name,visible,total,changedPixels:changed,totalPixels:native.length/4,maxDifference,
        visibleTriangles:counts.filter(c=>c.visible).reduce((n,c)=>n+c.triangles,0),hiz:adapter.diagnostics().hiz});
      ensure(mesh.geometry===geometry,'SOURCE_NOT_RESTORED');
      ensure(changed===0,'PIXEL_MISMATCH '+JSON.stringify(results.at(-1)));
      if(name==='occluded'||name==='odd resize')ensure(visible[0]===0&&visible[1]>0&&visible[2]===0,'CULL_MISMATCH '+JSON.stringify(results.at(-1)));
      if(['occluder moved','occluder hidden','partial coverage','unsafe occluder'].includes(name))ensure(visible[0]>0&&visible[1]>0&&visible[2]===0,'STALE_OCCLUSION '+JSON.stringify(results.at(-1)));
    }
    const timing={native:[],meshletHiZ:[]};wall.material.alphaTest=0;wall.scale.x=1;
    for(let i=-2;i<8;i++)for(const mode of i%2===0?['native','meshletHiZ']:['meshletHiZ','native']){
      rendering.gpuMeshlets=mode==='native'?null:adapter;
      const start=performance.now();await frame();if(i>=0)timing[mode].push(performance.now()-start);
    }
    rendering.gpuMeshlets=adapter;
    const timings=Object.fromEntries(Object.entries(timing).map(([key,values])=>[key,{samples:values.length,p50Ms:values.toSorted((a,b)=>a-b)[Math.ceil(values.length*.5)-1]}]));
    ensure(!errors.length&&!adapter.failures,'GPU_ERROR '+JSON.stringify(errors));
    return {adapter:device.adapterInfo?.description??r.backend.adapter?.info?.description??null,width,height,triangles:geometry.index.count/3,results,timings,diagnostics:adapter.diagnostics(),errors};
  }finally{
    rendering.gpuMeshlets=adapter??rendering.gpuMeshlets;rendering.dispose();await rendering.disposal;
    if(device&&listener)device.removeEventListener('uncapturederror',listener);
    geometry.dispose();material.dispose();wall.geometry.dispose();wall.material.dispose();
  }
}
