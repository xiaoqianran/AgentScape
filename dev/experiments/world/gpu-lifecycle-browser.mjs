import {createSession} from '../../../application/createSession.js';
import {createAssetModule} from '../../../modules/asset/AssetModule.js';
import {createBlankWorld} from '../../../modules/world/content/blankWorld.js';
import {createMistwoodSanctuary} from '../../../modules/world/content/mistwoodSanctuary.js';
const assert=(ok,message)=>{if(!ok)throw Error(message)};
const deadline=(p,ms,label)=>{let timer;return Promise.race([p,new Promise((_,reject)=>timer=setTimeout(()=>reject(Error(label)),ms))]).finally(()=>clearTimeout(timer));};
const container=document.querySelector('main');
async function sessionFixture(width,height,forest=false){
 Object.assign(container.style,{width:width+'px',height:height+'px'});
 const assets=createAssetModule({volatile:true,manifestStore:null,libraryStore:null});
 const session=createSession(container,{assetModule:assets,rendererMode:'webgpu',rendererTiming:forest,rendererPixelRatioScale:1/devicePixelRatio,
 environmentFactory:forest?()=>createMistwoodSanctuary({chunks:4,undergrowth:8,volumetricLighting:true}):()=>createBlankWorld()});
 try{
   await deadline(session.world.init(),20000,'WORLD_INIT_TIMEOUT');
   const r=session.world.rendering,renderer=r.renderer,device=renderer.backend.device,info=device.adapterInfo;
   assert(renderer.backend.isWebGPUBackend&&info.vendor==='nvidia'&&!info.isFallbackAdapter,'HARDWARE_REQUIRED');
   assert(renderer.domElement.width===width&&renderer.domElement.height===height,'WRONG_RESOLUTION');
   return {...session,assets,r,renderer,device,adapter:{vendor:info.vendor,architecture:info.architecture,fallback:info.isFallbackAdapter}};
 }catch(error){try{session.scene.close();}finally{session.world.dispose();}throw error;}
}
async function closeSession(s){
 const lost=s.device.lost;
 try{s.scene.close();}finally{s.world.dispose();}
 await deadline(s.r.disposal,10000,'RENDERER_DISPOSAL_TIMEOUT');
 const loss=await deadline(lost,10000,'GPU_DEVICE_NOT_DESTROYED');
 assert(loss.reason==='destroyed','UNEXPECTED_DEVICE_LOSS:'+loss.reason);
 const a=s.assets.loader.stats();
 assert(!container.querySelector('canvas')&&!a.references&&!a.resources&&!s.world.store.size&&!s.world.events.listeners.size,'RETAINED_WORLD_RESOURCES');
 return {destroyed:loss.reason,assets:a,canvas:container.querySelectorAll('canvas').length,objects:s.world.store.size,events:s.world.events.listeners.size};
}
async function frame(s,timestamp){assert(!s.world.simulation.step().skipped,'SIMULATION_SKIPPED');s.r.render(timestamp);await deadline(s.device.queue.onSubmittedWorkDone(),10000,'GPU_QUEUE_TIMEOUT');}
window.runCycle=async i=>{
 const start=performance.now(),s=await sessionFixture(640,360);
 try{
   await deadline(s.world.spawn('cabinet',{id:'cycle-probe',position:[0,0,0]}),10000,'GLB_LOAD_TIMEOUT');
   assert(s.assets.loader.stats().references>0,'GLB_NOT_RETAINED');
   await frame(s,performance.now());
   const d=s.r.diagnostics();assert(d.health==='ready'&&!d.postfxFailure,'RENDER_HEALTH:'+JSON.stringify(d.postfxFailure));
   const closed=await closeSession(s);
   return {cycle:i,adapter:s.adapter,elapsedMs:performance.now()-start,health:d.health,workload:d.workload,closed};
 }finally{if(!s.world.disposed){try{s.scene.close();}finally{s.world.dispose();}}}
};
window.runFrames=async ([width,height])=>{
 const s=await sessionFixture(width,height,true);
 try {
   const {r,renderer}=s;r.camera.position.set(7,4,10);r.controls.target.set(0,4,-8);r.controls.update();
   for(let i=0;i<12;i++){await frame(s,performance.now());await r.probe.timingPromise;}
   r.probe.resetMeasurements();r.probe.timingIntervalMs=0;
   const timings=[];const start=performance.now();
   for(let i=0;i<24;i++){const t=performance.now();await frame(s,t);timings.push(performance.now()-t);await r.probe.timingPromise;}
   const elapsed=performance.now()-start,d=r.diagnostics();
   assert(d.health==='ready'&&!d.postfxFailure,'RENDER_HEALTH:'+JSON.stringify(d.postfxFailure));
   assert(renderer.domElement.width===width&&renderer.domElement.height===height,'RESOLUTION_CHANGED');
   timings.sort((a,b)=>a-b);const closed=await closeSession(s);
   return {width,height,samples:24,warmup:12,frameSubmitP50:timings[11],frameSubmitP95:timings[22],elapsedMs:elapsed,gpu:d.gpuRenderMs,cpu:d.renderCpuMs,workload:d.workload,effects:d.postfx.effects,trackedMemory:d.trackedMemory,adapter:s.adapter,closed};
 }finally{if(!s.world.disposed){try{s.scene.close();}finally{s.world.dispose();}}}
};
window.probeReady=true;
window.runSteady=async seconds=>{
 const s=await sessionFixture(3840,2160,true);
 try {
   const {r,renderer}=s;
   r.camera.position.set(7,4,10);r.controls.target.set(0,4,-8);r.controls.update();
   for(let i=0;i<12;i++){await frame(s,performance.now());await r.probe.timingPromise;}
   const start=performance.now();let nextSample=0,frames=0;
   do {
     await new Promise(requestAnimationFrame);
     await frame(s,performance.now());frames++;
     const elapsed=performance.now()-start;
     if(elapsed>=nextSample){
       const d=r.diagnostics(),stats=s.assets.loader.stats();
       assert(d.health==='ready'&&!d.postfxFailure,'STEADY_RENDER_HEALTH');
       assert(renderer.domElement.width===3840&&renderer.domElement.height===2160,'STEADY_RESOLUTION_CHANGED');
       await window.reportSteadySample({elapsedMs:elapsed,frames,health:d.health,trackedBytes:d.trackedMemory.totalBytes,
         assets:stats,workload:d.workload,effects:d.postfx.effects});
       nextSample+=10000;
     }
   }while(performance.now()-start<seconds*1000);
   return {seconds,elapsedMs:performance.now()-start,frames,closed:await closeSession(s)};
 }finally{if(!s.world.disposed){try{s.scene.close();}finally{s.world.dispose();}}}
};
