import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { compactMeshletIndicesReference } from '../../../modules/rendering/GpuMeshletIndexCompaction.js';
import { GpuMeshlets } from '../../../modules/rendering/GpuMeshlets.js';
import { RenderingSystem } from '../../../modules/world/runtime/systems/RenderingSystem.js';

const ensure=(v,m)=>{if(!v)throw Error(m);};
export async function runGpuMeshletsBaseline({container,width=960,height=540,segments=48,rings=32,samples=8,withInstances=false}={}){
  container.style.width=width+'px';container.style.height=height+'px';
  const scene=new THREE.Scene(),parts=[0,5,30].map(x=>new THREE.SphereGeometry(1,segments,rings).translate(x,0,-10));
  const geometry=mergeGeometries(parts),material=new THREE.MeshStandardMaterial({color:0x24aaff});
  parts.forEach(g=>g.dispose());
  const mesh=new THREE.Mesh(geometry,material),wall=new THREE.Mesh(new THREE.BoxGeometry(4,4,.2),new THREE.MeshStandardMaterial({color:0xbea37f}));
  wall.position.z=-4;scene.add(mesh,wall,new THREE.HemisphereLight(0xffffff,0x8899bb,3));
  const instanceGeometry=withInstances?new THREE.BoxGeometry(.085,.085,.085):null;
  const instanceMaterial=withInstances?new THREE.MeshStandardMaterial({color:0xffffff}):null;
  const instances=withInstances?new THREE.InstancedMesh(instanceGeometry,instanceMaterial,384):null;
  if(instances){
    const matrix=new THREE.Matrix4();
    for(let i=0;i<384;i++){
      const region=Math.floor(i/128),j=i%128;
      matrix.makeTranslation([0,6.5,30][region]+(j%16-7.5)*.085,-2.3+Math.floor(j/16)*.105,-11);
      instances.setMatrixAt(i,matrix);instances.setColorAt(i,new THREE.Color(i/384,.5,.25));
    }
    instances.instanceMatrix.needsUpdate=true;instances.instanceColor.needsUpdate=true;
    scene.add(instances);
  }
  const errors=[],rendering=new RenderingSystem({container,scene,rendererMode:'webgpu',
    events:{emit:(name,data)=>{if(name.includes('error'))errors.push({name,data});}}});
  let device,listener,adapter,legacy,staticAdapter;
  try{
    await rendering.init();const r=rendering.renderer;device=r.backend.device;
    listener=e=>errors.push(e.error.message);device.addEventListener('uncapturederror',listener);
    rendering.applyEnvironment({camera:{position:[0,0,0],target:[0,0,-10]},gpuMeshletMeshes:[mesh],gpuOccluders:[wall],gpuMeshletCompaction:true,...(instances?{gpuDrivenBatches:[instances]}:{}),
      rendering:{background:0x101820,fog:{near:100,far:200}}});
    staticAdapter=rendering.gpuStaticInstances;
    if(instances)ensure(staticAdapter?.batches.length===1,'STATIC_BATCH_MISSING');
    adapter=rendering.gpuMeshlets;ensure(adapter.batches.length===1,'BATCH_MISSING');
    const batch=adapter.batches[0];ensure(batch.compaction,'INDEX_COMPACTION_UNAVAILABLE '+batch.compactionFallback);
    legacy=new GpuMeshlets(r,[mesh],[wall],error=>errors.push(String(error)),{compactIndices:false});
    ensure(legacy.batches.length===1&&!legacy.batches[0].compaction,'LEGACY_UNAVAILABLE');
    const frame=async()=>{rendering.render();await device.queue.onSubmittedWorkDone();};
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
      ['unsafe occluder',()=>{wall.scale.x=1;wall.material.alphaTest=.1;}],
      ['occluder geometry changed',()=>{wall.material.alphaTest=0;wall.geometry.translate(-12,0,0);}]]){
      move();rendering.gpuMeshlets=null;rendering.gpuStaticInstances=null;await frame();await frame();const native=await capture();
      rendering.gpuMeshlets=adapter;rendering.gpuStaticInstances=staticAdapter;await frame();await frame();const optimized=await capture();
      const commands=new Uint32Array(await r.getArrayBufferAsync(batch.indirect));
      const counts=batch.clusters.map((c,i)=>({first:c.firstIndex,visible:commands[i*5+1],triangles:c.indexCount/3}));
      const compactedCommand=new Uint32Array(await r.getArrayBufferAsync(batch.compaction.indirect));
      const expected=compactMeshletIndicesReference(geometry.index.array,batch.clusters,counts.map(c=>c.visible));
      const indices=new Uint32Array(await r.getArrayBufferAsync(batch.compaction.output));
      ensure(compactedCommand[0]===expected.length&&compactedCommand[1]===1&&expected.every((v,i)=>indices[i]===v),'COMPACTED_INDEX_MISMATCH');
      const region=[0,1,2].map(i=>counts.filter(c=>c.first>=i*geometry.index.count/3&&c.first+c.triangles*3<=(i+1)*geometry.index.count/3));
      let changed=0,maxDifference=0;for(let i=0;i<native.length;i+=4){const d=Math.max(...[0,1,2].map(k=>Math.abs(native[i+k]-optimized[i+k])));if(d>2)changed++;maxDifference=Math.max(maxDifference,d);}
      const visible=region.map(cs=>cs.filter(c=>c.visible).length),total=region.map(cs=>cs.length);
      let instanceCounts=null;
      if(instances){
        const b=staticAdapter.batches[0],command=new Uint32Array(await r.getArrayBufferAsync(b.indirect)),
          matrices=new Float32Array(await r.getArrayBufferAsync(b.proxy.instanceMatrix)),
          colors=new Float32Array(await r.getArrayBufferAsync(b.proxy.instanceColor));
        const byPosition=new Map();
        for(let i=0;i<instances.count;i++){
          const m=instances.instanceMatrix.array.subarray(i*16,(i+1)*16),c=instances.instanceColor.array.subarray(i*3,i*3+3);
          byPosition.set([...m,...c].join(','),Math.floor(i/128));
        }
        instanceCounts=[0,0,0];
        for(let i=0;i<command[1];i++){
          const m=matrices.subarray(i*16,(i+1)*16),stride=b.proxy.instanceColor.itemSize,c=colors.subarray(i*stride,i*stride+3);
          const key=[...m,...c].join(','),region=byPosition.get(key);
          ensure(region!==undefined,'INSTANCE_MATRIX_COLOR_MISMATCH');
          byPosition.delete(key);instanceCounts[region]++;
        }
        ensure(instanceCounts[2]===0,'OFFSCREEN_INSTANCE');
        if(name==='occluded'||name==='odd resize')ensure(instanceCounts[0]===0&&instanceCounts[1]===128,'INSTANCE_OCCLUSION '+instanceCounts);
        if(['occluder moved','occluder hidden','unsafe occluder','occluder geometry changed'].includes(name))
          ensure(instanceCounts[0]===128&&instanceCounts[1]===128,'STALE_INSTANCE_OCCLUSION '+instanceCounts);
        ensure(instances.visible&&!b.proxy.parent,'INSTANCE_NOT_RESTORED');
      }
      results.push({name,visible,total,instanceCounts,changedPixels:changed,totalPixels:native.length/4,maxDifference,
        visibleTriangles:expected.length/3,compactedIndices:expected.length,indexOrderExact:true,hiz:adapter.diagnostics().hiz});
      ensure(mesh.geometry===geometry,'SOURCE_NOT_RESTORED');
      ensure(changed===0,'PIXEL_MISMATCH '+JSON.stringify(results.at(-1)));
      if(name==='occluded'||name==='odd resize')ensure(visible[0]===0&&visible[1]>0&&visible[2]===0,'CULL_MISMATCH '+JSON.stringify(results.at(-1)));
      if(['occluder moved','occluder hidden','partial coverage','unsafe occluder','occluder geometry changed'].includes(name))ensure(visible[0]>0&&visible[1]>0&&visible[2]===0,'STALE_OCCLUSION '+JSON.stringify(results.at(-1)));
    }
    const timing={native:[],multiIndirect:[],singleIndirect:[]};wall.material.alphaTest=0;wall.scale.x=1;wall.geometry.translate(12,0,0);
    for(let i=-2;i<samples;i++)for(const mode of i%2===0?['native','multiIndirect','singleIndirect']:['singleIndirect','multiIndirect','native']){
      rendering.gpuMeshlets=mode==='native'?null:mode==='multiIndirect'?legacy:adapter;rendering.gpuStaticInstances=mode==='native'?null:staticAdapter;
      const start=performance.now();await frame();if(i>=0)timing[mode].push(performance.now()-start);
    }
    const moving={native:[],multiIndirect:[],singleIndirect:[]};
    for(let i=-2;i<samples;i++)for(const mode of i%2===0?['native','multiIndirect','singleIndirect']:['singleIndirect','multiIndirect','native']){
      rendering.gpuMeshlets=mode==='native'?null:mode==='multiIndirect'?legacy:adapter;rendering.gpuStaticInstances=mode==='native'?null:staticAdapter;
      rendering.camera.position.x=Math.sin(i*.29)*.4;rendering.camera.lookAt(0,0,-10);
      const start=performance.now();await frame();if(i>=0)moving[mode].push(performance.now()-start);
    }
    rendering.gpuMeshlets=adapter;
    const timings=Object.fromEntries(Object.entries(timing).map(([key,values])=>[key,{samples:values.length,p50Ms:values.toSorted((a,b)=>a-b)[Math.ceil(values.length*.5)-1]}]));
    const movingTimings=Object.fromEntries(Object.entries(moving).map(([key,values])=>[key,{samples:values.length,p50Ms:values.toSorted((a,b)=>a-b)[Math.ceil(values.length*.5)-1]}]));
    ensure(!errors.length&&!adapter.failures&&!staticAdapter?.failures,'GPU_ERROR '+JSON.stringify(errors));
    return {adapter:device.adapterInfo?.description??r.backend.adapter?.info?.description??null,width,height,triangles:geometry.index.count/3,results,timings,movingTimings,diagnostics:adapter.diagnostics(),staticDiagnostics:staticAdapter?.diagnostics()??null,errors};
  }finally{
    legacy?.dispose();rendering.gpuMeshlets=adapter??rendering.gpuMeshlets;rendering.gpuStaticInstances=staticAdapter??rendering.gpuStaticInstances;rendering.dispose();await rendering.disposal;
    if(device&&listener)device.removeEventListener('uncapturederror',listener);
    geometry.dispose();material.dispose();wall.geometry.dispose();wall.material.dispose();instances?.dispose();instanceGeometry?.dispose();instanceMaterial?.dispose();
  }
}
