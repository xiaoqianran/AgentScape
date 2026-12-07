import * as THREE from 'three/webgpu';
import {RenderingSystem} from '../../../modules/world/runtime/systems/RenderingSystem.js';
import {visibleStaticInstanceIndices} from '../../../modules/rendering/GpuStaticInstances.js';
import {GpuStaticInstances as LegacyGpuStaticInstances} from 'virtual:large-world-legacy';
import {GpuStaticInstances as ContainedGpuStaticInstances} from 'virtual:large-world-candidate';

const ensure=(v,m)=>{if(!v)throw Error(m)};
const pct=(a,p)=>a.toSorted((x,y)=>x-y)[Math.ceil(a.length*p)-1];
const stats=a=>({samples:a.length,p50:pct(a,.5),p95:pct(a,.95)});
function compare(a,b){
 ensure(a.length===b.length,'IMAGE_SIZE');let max=0,sum=0,over2=0,lo=255,hi=0;
 for(let i=0;i<a.length;i+=4){let d=0;for(let k=0;k<3;k++){d=Math.max(d,Math.abs(a[i+k]-b[i+k]));lo=Math.min(lo,a[i+k]);hi=Math.max(hi,a[i+k]);}max=Math.max(max,d);sum+=d;if(d>2)over2++;}
 ensure(hi-lo>30,'BLANK_IMAGE');return {max,meanMax:sum/(a.length/4),over2,pixels:a.length/4,range:[lo,hi]};
}
export async function runLargeWorld(count,{clustered=false,clusterSize=256,metric='isotropic',shared=false}={}){
 ensure([10000,100000,1000000].includes(count),'INVALID_COUNT');
 const width=1920,height=1080,container=document.querySelector('main');
 Object.assign(container.style,{width:width+'px',height:height+'px'});
 const scene=new THREE.Scene(),geometry=new THREE.SphereGeometry(.32,8,8),material=new THREE.MeshStandardMaterial({color:0xffffff,roughness:.85});
 const mesh=new THREE.InstancedMesh(geometry,material,count),matrix=new THREE.Matrix4(),color=new THREE.Color(),side=Math.ceil(Math.sqrt(count));
 mesh.name='LargeWorldInstances';
 for(let i=0;i<count;i++){
   const x=(i%side-side/2)*1.1,z=(Math.floor(i/side)-side/2)*1.1;
   matrix.makeTranslation(x,.35+Math.sin(i*.13)*.08,z);mesh.setMatrixAt(i,matrix);
   color.setRGB(.22+(i%19)/30,.22+(i%13)/25,.22+(i%29)/40);mesh.setColorAt(i,color);
 }
 mesh.instanceMatrix.needsUpdate=true;mesh.instanceColor.needsUpdate=true;scene.add(mesh,new THREE.HemisphereLight(0xffffff,0x7894b5,3));
 const light=new THREE.DirectionalLight(0xffe7ce,2);light.position.set(20,50,30);scene.add(light);
 const errors=[],rendering=new RenderingSystem({container,scene,rendererMode:'webgpu',rendererTiming:true,pixelRatioScale:1/devicePixelRatio,authoringStage:false,
  events:{emit:(name,data)=>{if(name.includes('error'))errors.push({name,data});}}});
 let adapter,legacy,device,onError;
 try{
  await rendering.init();
  const r=rendering.renderer;device=r.backend.device;const info=device.adapterInfo;
  ensure(info.vendor==='nvidia'&&!info.isFallbackAdapter&&r.backend.isWebGPUBackend,'HARDWARE_REQUIRED');
  onError=e=>errors.push(e.error.message);device.addEventListener('uncapturederror',onError);
  const start=performance.now();
  rendering.applyEnvironment({camera:{far:3000,position:[0,12,15],target:[0,0,-8]},rendering:{background:0x121923,fog:{color:0x121923,near:2000,far:3000}}});
  adapter=new ContainedGpuStaticInstances(r,[mesh],error=>errors.push(String(error)));rendering.gpuStaticInstances=adapter;const admissionMs=performance.now()-start;
  ensure(adapter?.batches.length===1,'BATCH_MISSING');const batch=adapter.batches[0],tri=geometry.index.count/3;
  const legacyStart=performance.now();legacy=shared?adapter:new LegacyGpuStaticInstances(r,[mesh],error=>errors.push(String(error)));const legacyAdmissionMs=shared?null:performance.now()-legacyStart;
  ensure(legacy.batches.length===1,'LEGACY_BATCH_MISSING');
  const selectPath=variant=>{
    if(shared&&variant!=='native'){const enabled=variant==='adaptive';if(batch.clusterEnabled!==enabled){batch.clusterEnabled=enabled;batch.computed=false;}}
    const selected=variant==='adaptive'?adapter:variant==='legacy'?legacy:null;rendering.gpuStaticInstances=selected;return selected;
  };
  // Use the renderer-owned animation callback: Three advances its node frame
  // before invoking this callback. A separate RAF can race that advancement.
  // Three r187 omits indirect submissions from Info.update. Observe the
  // actual backend draw boundary for this fixture, without changing source
  // mesh hooks (which would disqualify the static instance path).
  let sceneDraws=0,indirectDraws=0;
  const draw=r.backend._draw;
  ensure(typeof draw==='function','DRAW_PROBE_UNAVAILABLE');
  r.backend._draw=function(object,...args){
    const result=draw.call(this,object,...args);
    if(object.object===mesh||object.object===batch.proxy||object.object===legacy.batches[0].proxy){
      sceneDraws++;if(object.getIndirect()!==null)indirectDraws++;
    }
    return result;
  };
  let pendingFrame=null;
  await r.setAnimationLoop(()=>{
    if(!pendingFrame)return;
    const {resolve,reject}=pendingFrame;pendingFrame=null;
    const t=performance.now();
    try{
      sceneDraws=0;indirectDraws=0;
      rendering.render(t);
      const work={...rendering.probe.lastWorkload,sceneDraws,indirectDraws};
      ensure(work.sceneDraws===1,'SCENE_DRAW_MISMATCH '+JSON.stringify(work));
      const selected=rendering.gpuStaticInstances;
      const expectedIndirect=selected===legacy||selected===adapter&&!batch.nativeContained?1:0;
      ensure(work.indirectDraws===expectedIndirect,'DRAW_PATH_MISMATCH '+JSON.stringify(work));
      device.queue.onSubmittedWorkDone().then(async()=>{
        const elapsed=performance.now()-t;
        await rendering.probe.timingPromise;
        return {elapsed,...work};
      }).then(resolve,reject);
    }catch(error){reject(error);}
  });
  const frame=()=>new Promise((resolve,reject)=>{
    ensure(pendingFrame===null,'FRAME_ALREADY_PENDING');
    pendingFrame={resolve,reject};
  });
  const pose=(mode,i=0)=>{const angle=i*.053;if(mode==='local'){
    rendering.camera.position.set(Math.sin(angle)*3,9,6);rendering.controls.target.set(0,0,2);
   }else if(mode==='sparse'){
    rendering.camera.position.set(Math.sin(angle)*4,4.5,8+Math.cos(angle)*2);
    rendering.controls.target.set(0,0,-4);
   }else{
    rendering.camera.position.set(Math.sin(angle)*side*.12,side*1.5,side*.65);
    rendering.controls.target.set(0,0,0);
   }rendering.controls.update();};
  const capture=async()=>{const blob=await new Promise(resolve=>r.domElement.toBlob(resolve));ensure(blob,'CAPTURE_FAILED');const bitmap=await createImageBitmap(blob),canvas=new OffscreenCanvas(width,height),ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();return ctx.getImageData(0,0,width,height).data;};
  const reports=[];
  for(const mode of clustered?['local','sparse','broad']:['sparse','broad']){
   pose(mode);rendering.gpuStaticInstances=null;for(let j=0;j<4;j++)await frame();const native=await capture();
   const verifyCommand=async(b)=>{
    const cmd=new Uint32Array(await r.getArrayBufferAsync(b.indirect)),expected=visibleStaticInstanceIndices(b.bounds,b.frustum);
    ensure(cmd[0]===geometry.index.count&&cmd[1]===expected.length&&cmd[1]>0,'INDIRECT_COUNT '+JSON.stringify([...cmd]));
    const matrices=new Float32Array(await r.getArrayBufferAsync(b.proxy.instanceMatrix)),colors=new Float32Array(await r.getArrayBufferAsync(b.proxy.instanceColor)),stride=b.proxy.instanceColor.itemSize;
    const want=new Set(expected),positionToIndex=new Map();
    for(const i of expected)positionToIndex.set([mesh.instanceMatrix.array[i*16+12],mesh.instanceMatrix.array[i*16+14]].join(','),i);
    for(let i=0;i<cmd[1];i++){const source=positionToIndex.get([matrices[i*16+12],matrices[i*16+14]].join(','));ensure(want.delete(source),'UNEXPECTED_INSTANCE');
      for(let k=0;k<16;k++)ensure(matrices[i*16+k]===mesh.instanceMatrix.array[source*16+k],'MATRIX_MISMATCH');
      for(let k=0;k<3;k++)ensure(colors[i*stride+k]===mesh.instanceColor.array[source*3+k],'COLOR_MISMATCH');
    }
    ensure(want.size===0&&mesh.visible&&!b.proxy.parent,'SOURCE_OR_DATA_MISMATCH');return cmd[1];
   };
   selectPath('legacy');for(let j=0;j<4;j++)await frame();const oldImage=compare(native,await capture());
   const retained=await verifyCommand(legacy.batches[0]);ensure(oldImage.over2<=oldImage.pixels*.005,'LEGACY_IMAGE_DIFF');
   const before=adapter.computePasses;
   selectPath('adaptive');for(let j=0;j<4;j++)await frame();const image=compare(native,await capture());
   const contained=Boolean(batch.nativeContained);
   if(contained)ensure(retained===count&&adapter.computePasses===before&&adapter.activeBatches===0,'CONTAINED_INVALID');
   else ensure(await verifyCommand(batch)===retained,'ADAPTIVE_COUNT_MISMATCH');
   ensure(mesh.visible&&!batch.proxy.parent&&image.over2<=image.pixels*.005,'ADAPTIVE_IMAGE_DIFF '+JSON.stringify(image));
   const pairs=[];
   const orders=[['native','legacy','adaptive'],['legacy','adaptive','native'],['adaptive','native','legacy'],['adaptive','legacy','native'],['legacy','native','adaptive'],['native','adaptive','legacy']];
   for(let pair=0;pair<orders.length;pair++){
    for(const variant of orders[pair]){
     const selected=selectPath(variant);
     for(let i=-4;i<0;i++){pose(mode,i);await frame();}
     rendering.probe.resetMeasurements();rendering.probe.timingIntervalMs=0;
     const computeBefore=selected?.computePasses??0,elapsed=[],workload=[];
     for(let i=0;i<12;i++){pose(mode,i);const work=await frame();elapsed.push(work.elapsed);workload.push({drawCalls:work.drawCalls,triangles:work.triangles,sceneDraws:work.sceneDraws,indirectDraws:work.indirectDraws,candidates:variant==='adaptive'&&batch.clusterSelection?Math.min(count,batch.clusterSelection.candidates):count,visited:variant==='adaptive'?batch.clusterSelection?.visited??0:0});}
     const d=rendering.diagnostics();ensure(d.health==='ready'&&!d.postfxFailure&&!errors.length&&d.gpuRenderMs.samples===12,'INVALID_GPU '+JSON.stringify({errors,health:d.health,postfx:d.postfxFailure,gpu:d.gpuRenderMs}));
     ensure(r.domElement.width===width&&r.domElement.height===height&&d.postfx.enabled,'QUALITY_CHANGED');
     pairs.push({pair:pair+1,variant,renderGpu:d.gpuRenderMs,cpu:d.renderCpuMs,complete:stats(elapsed),workload,accountedBytes:d.trackedMemory.totalBytes,computePasses:(selected?.computePasses??0)-computeBefore,containedBatches:selected?.diagnostics().nativeContainedBatches??0});
    }
   }
   const result={mode,sourceInstances:count,trianglesPerInstance:tri,sourceTriangles:count*tri,retainedInstances:retained,retainedTriangles:retained*tri,exactData:true,contained,image,oldImage,pairs};reports.push(result);await window.largeWorldSample(result);
  }
  const transitions=[];
  for(const [mode,i] of [['sparse',2],['broad',3],['sparse',2]]){
    pose(mode,i);rendering.gpuStaticInstances=null;await frame();const native=await capture();
    selectPath('adaptive');const before=adapter.computePasses;await frame();const difference=compare(native,await capture());
    ensure(difference.over2===0&&mesh.visible&&!batch.proxy.parent,'TRANSITION_IMAGE_DIFF '+JSON.stringify(difference));
    transitions.push({mode,contained:Boolean(batch.nativeContained),computePasses:adapter.computePasses-before,difference,candidates:batch.clusterSelection?.candidates??count});
  }
  if(clustered)ensure(transitions.every(t=>!t.contained&&t.computePasses===1),'CLUSTER_TRANSITION_MISMATCH '+JSON.stringify(transitions));
  else ensure(transitions[0].contained===false&&transitions[1].contained===true&&transitions[2].contained===false&&
    transitions[1].computePasses===0&&transitions[2].computePasses===0,'TRANSITION_CACHE_MISMATCH '+JSON.stringify(transitions));
  ensure(!errors.length&&adapter.failures===0&&legacy.failures===0,'GPU_ERRORS');
  return {count,width,height,clustered,clusterSize,metric,shared,adapter:{vendor:info.vendor,architecture:info.architecture,fallback:info.isFallbackAdapter},admissionMs,legacyAdmissionMs,reports,transitions,diagnostics:adapter.diagnostics()};
 }finally{device?.removeEventListener('uncapturederror',onError);if(legacy!==adapter)legacy?.dispose();if(adapter)rendering.gpuStaticInstances=adapter;rendering.dispose();await rendering.disposal;mesh.dispose();geometry.dispose();material.dispose();}
}
