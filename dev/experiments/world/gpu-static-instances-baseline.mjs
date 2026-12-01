import * as THREE from 'three/webgpu';
import { RenderingSystem } from '../../../modules/world/runtime/systems/RenderingSystem.js';
import { createMistwoodSanctuary } from '../../../modules/world/content/mistwoodSanctuary.js';
import { visibleStaticInstanceIndices } from '../../../modules/rendering/GpuStaticInstances.js';

const ensure=(value,message)=>{if(!value)throw Error(message);};
const percentile=(values,p)=>values.toSorted((a,b)=>a-b)[Math.ceil(values.length*p)-1];
const poses=[[[11,7,15],[0,3,-31.68]],[[35,9,25],[48,6,5]],[[0,6,0],[0,6,100]]];

export async function runGpuStaticInstancesBaseline({container,samples=12}={}){
  ensure(container?.clientWidth>0&&container?.clientHeight>0,'VISIBLE_VIEWPORT_REQUIRED');
  ensure(Number.isSafeInteger(samples)&&samples>=4&&samples<=120,'INVALID_SAMPLE_COUNT');
  // Isolate the persistent tree batches, leaving their terrain, PBR materials
  // and lighting intact. Streaming understory is deliberately disabled.
  const scene=new THREE.Scene(),world=createMistwoodSanctuary({undergrowth:0}),failures=[];
  scene.add(world.root);
  const rendering=new RenderingSystem({scene,container,rendererMode:'webgpu',
    events:{emit:(name,data)=>{if(name.includes('error'))failures.push({name,data});}}});
  let adapter,device,onError;
  try{
    await rendering.init();
    const renderer=rendering.renderer;device=renderer.backend.device;
    onError=e=>failures.push({error:e.error.message});device.addEventListener('uncapturederror',onError);
    rendering.applyEnvironment(world);adapter=rendering.gpuStaticInstances;
    ensure(adapter?.batches.length===3,'GPU_BATCHES_UNAVAILABLE');
    const frame=async()=>{rendering.render(performance.now());await device.queue.onSubmittedWorkDone();};
    const pose=([position,target])=>{
      rendering.camera.position.fromArray(position);rendering.controls.target.fromArray(target);rendering.camera.lookAt(...target);
    };
    const capture=async()=>{
      const blob=await new Promise(resolve=>renderer.domElement.toBlob(resolve));
      ensure(blob,'CAPTURE_FAILED');
      const bitmap=await createImageBitmap(blob),canvas=new OffscreenCanvas(bitmap.width,bitmap.height),ctx=canvas.getContext('2d');
      ctx.drawImage(bitmap,0,0);bitmap.close();
      return ctx.getImageData(0,0,canvas.width,canvas.height).data;
    };
    const reports=[];
    for(const [position,target] of poses){
      pose([position,target]);
      rendering.gpuStaticInstances=null;for(let i=0;i<3;i++)await frame();
      const native=await capture();
      rendering.gpuStaticInstances=adapter;for(let i=0;i<3;i++)await frame();
      const gpu=await capture();
      let changedPixels=0,maxDifference=0,sum=0;
      const uniqueColors=new Set();
      for(let i=0;i<native.length;i+=4){
        let d=0;for(let k=0;k<3;k++)d=Math.max(d,Math.abs(native[i+k]-gpu[i+k]));
        if(d>2)changedPixels++;maxDifference=Math.max(maxDifference,d);sum+=d;
        if(i%64===0)uniqueColors.add((native[i]<<16)|(native[i+1]<<8)|native[i+2]);
      }
      ensure(uniqueColors.size>32,'BLANK_REFERENCE_IMAGE');
      const counts=[];
      for(const batch of adapter.batches){
        ensure(!batch.disposed,'BATCH_FAILED');
        const command=new Uint32Array(await renderer.getArrayBufferAsync(batch.indirect));
        const expected=visibleStaticInstanceIndices(batch.bounds,batch.frustum);
        const matrices=new Float32Array(await renderer.getArrayBufferAsync(batch.proxy.instanceMatrix));
        const colors=new Float32Array(await renderer.getArrayBufferAsync(batch.proxy.instanceColor));
        const stride=batch.proxy.instanceColor.itemSize;
        // Atomic append order is unspecified; compare a multiset of exact
        // matrix/color pairs rather than the order in the compacted buffers.
        const wanted=new Map(),key=(m,c)=>Array.from(m).concat(Array.from(c)).join(',');
        for(const i of expected){
          const k=key(batch.source.instanceMatrix.array.subarray(i*16,i*16+16),batch.source.instanceColor.array.subarray(i*3,i*3+3));
          wanted.set(k,(wanted.get(k)||0)+1);
        }
        for(let i=0;i<command[1];i++){
          const k=key(matrices.subarray(i*16,i*16+16),colors.subarray(i*stride,i*stride+3));
          wanted.set(k,(wanted.get(k)||0)-1);
        }
        const dataMatch=[...wanted.values()].every(v=>v===0);
        ensure(command[1]===expected.length&&dataMatch,'COMPACTION_MISMATCH');
        counts.push({name:batch.source.name,source:batch.source.count,expected:expected.length,actual:command[1],dataMatch});
      }
      const restored=adapter.batches.every(b=>b.source.visible&&!b.proxy.parent);
      ensure(restored&&changedPixels<=native.length/4*.005,'IMAGE_OR_RESTORE_MISMATCH');
      reports.push({position,target,counts,changedPixels,totalPixels:native.length/4,uniqueColors:uniqueColors.size,
        maxDifference,meanMaxDifference:sum/(native.length/4),restored});
    }
    // Same moving camera sequence, alternating variants to reduce ordering
    // bias. Timings await the GPU queue, not just JavaScript submission.
    const timing={native:[],gpu:[]};
    for(let i=-4;i<samples;i++){
      for(const mode of i%2===0?['native','gpu']:['gpu','native']){
        rendering.gpuStaticInstances=mode==='gpu'?adapter:null;
        const angle=i*.075;
        pose([[11+Math.sin(angle)*8,7,15+Math.cos(angle)*6],[0,3,-31.68]]);
        const start=performance.now();await frame();
        if(i>=0)timing[mode].push(performance.now()-start);
      }
    }
    rendering.gpuStaticInstances=adapter;
    const diag=rendering.diagnostics();
    ensure(diag.postfx.enabled&&diag.health==='ready'&&!failures.length&&!diag.gpuStaticInstances.failures,'GPU_RENDER_FAILED '+JSON.stringify({diag,failures}));
    const result={schema:'agentscape.gpu-static-instances-browser-baseline',resolution:diag.resolution,
      reports,timing:Object.fromEntries(Object.entries(timing).map(([mode,v])=>[mode,{samples:v.length,p50Ms:percentile(v,.5),p95Ms:percentile(v,.95)}])),
      gpuStaticInstances:diag.gpuStaticInstances,postfx:diag.postfx,health:diag.health,failures,
      scope:'Mistwood persistent trees, no streamed understory; three native/GPU image comparisons, exact compacted matrix/color pairs, alternating moving-camera queue completion timings. Not general world FPS.'};
    return result;
  }finally{
    if(device&&onError)device.removeEventListener('uncapturederror',onError);
    if(adapter)rendering.gpuStaticInstances=adapter;
    rendering.dispose();await rendering.disposal;world.dispose();
  }
}
