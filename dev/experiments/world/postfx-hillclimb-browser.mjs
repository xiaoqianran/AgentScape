import * as THREE from 'three';
import {verifyPostFxMotion} from './postfx-hillclimb-motion.mjs';
import {createSession} from '../../../application/createSession.js';
import {createAssetModule} from '../../../modules/asset/AssetModule.js';
import {createMistwoodSanctuary} from '../../../modules/world/content/mistwoodSanctuary.js';
import {WebGpuPostFxPipeline as Baseline} from '../../../modules/rendering/WebGpuPostFxPipeline.js';
import {WebGpuPostFxPipeline as Candidate} from 'virtual:postfx-hillclimb-candidate';
const expected=['gtao','bloom','volumetric-clouds','shadowed-light-shafts','smaa'];
const assert=(ok,msg)=>{if(!ok)throw Error(msg);};
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function compare(a,b){
 assert(a.length===b.length,'IMAGE_SIZE');let sum=0,max=0,over1=0,over2=0,rangeMin=255,rangeMax=0;
 for(let i=0;i<a.length;i++){if(i%4===3)continue;const d=Math.abs(a[i]-b[i]);sum+=d;max=Math.max(max,d);if(d>1)over1++;if(d>2)over2++;rangeMin=Math.min(rangeMin,a[i]);rangeMax=Math.max(rangeMax,a[i]);}
 const n=a.length/4*3;assert(rangeMax-rangeMin>20,'BLANK_READBACK');return {mae:sum/n,max,over1:over1/n,over2:over2/n,range:[rangeMin,rangeMax]};
}
export async function runHillclimb({width=3840,height=2160,pairs=5,frames=24,warmup=12,variant='cloud'}={}){
 const container=document.querySelector('main');Object.assign(container.style,{width:width+'px',height:height+'px'});
 const session=createSession(container,{rendererMode:'webgpu',rendererTiming:true,rendererPixelRatioScale:1/devicePixelRatio,
  assetModule:createAssetModule({volatile:true,manifestStore:null,libraryStore:null}),environmentFactory:()=>createMistwoodSanctuary({chunks:4,undergrowth:8,volumetricLighting:true})});
 const {world,scene}=session;let target;
 try{
 await world.init();const r=world.rendering,renderer=r.renderer,device=renderer.backend.device,info=device.adapterInfo,queue=device.queue;
 assert(renderer.backend.isWebGPUBackend&&info.vendor==='nvidia'&&!info.isFallbackAdapter,'HARDWARE_REQUIRED');
 const options=r.postFx.options,settings=world.environment.rendering;
 const setPose=([position,look])=>{r.camera.position.set(...position);r.controls.target.set(...look);r.controls.update();};
 const fixed=[[7,4,10],[0,4,-8]];setPose(fixed);
 const frame=async()=>{r.render(performance.now());await queue.onSubmittedWorkDone();await r.probe.timingPromise;};
 const switchTo=async(name)=>{
  await r.probe.timingPromise;r.postFx?.dispose();
  const Pipeline=name==='A'?Baseline:Candidate;
  r.postFx=new Pipeline({renderer,scene:r.scene,camera:r.camera,options});
  r.postFx.configureAtmosphere({clouds:settings.volumetricClouds,lightShafts:settings.lightShafts});
 };
 const report=[];let fixedWorkload;
 for(let pair=0;pair<pairs;pair++){
  for(const mode of pair%2===0?['A','B']:['B','A']){
   await switchTo(mode);
   for(let i=0;i<warmup;i++)await frame();
   r.probe.resetMeasurements();r.probe.timingIntervalMs=0;
   const start=performance.now();
   for(let i=0;i<frames;i++)await frame();
   const elapsed=performance.now()-start,d=r.diagnostics();
   assert(d.health==='ready'&&!d.postfxFailure&&d.gpuRenderMs?.samples===frames,'BENCH_INVALID '+JSON.stringify({health:d.health,lastError:d.lastError,timing:d.gpuRenderMs,failure:d.postfxFailure}));
   assert(renderer.domElement.width===width&&renderer.domElement.height===height&&equal(d.postfx.effects,expected),'QUALITY_CHANGED');
   const work={drawCalls:d.workload.drawCalls,triangles:d.workload.triangles,gtao:d.postfx.gtao,cloud:d.postfx.volumetricClouds,shafts:d.postfx.lightShafts};
   const extra=variant==='gtao-guide'&&mode==='B'?1:0;
   const comparable={...work,drawCalls:work.drawCalls-extra,triangles:work.triangles-extra};
   fixedWorkload??=comparable;assert(equal(comparable,fixedWorkload),'WORK_CHANGED');
   const guide=r.postFx.guide?{width:r.postFx.guide.renderTarget.width,height:r.postFx.guide.renderTarget.height}:null;
   const result={pair:pair+1,variant:mode,guide,health:d.health,effects:d.postfx.effects,gpu:d.gpuRenderMs,cpu:d.renderCpuMs,elapsedMs:elapsed,trackedBytes:d.trackedMemory.totalBytes,work};
   report.push(result);await window.hillclimbSample(result);
  }
 }
 const images=[];
 {
  target=new THREE.RenderTarget(width,height,{depthBuffer:false});
  const capture=async(name)=>{
   await switchTo(name);for(let i=0;i<5;i++)await frame();
   const old=renderer.backend.trackTimestamp;renderer.backend.trackTimestamp=false;
   try{renderer.setRenderTarget(target);r.postFx.render(r.camera);renderer.setRenderTarget(null);
    const img=await renderer.readRenderTargetPixelsAsync(target,0,0,width,height);await queue.onSubmittedWorkDone();assert(r.diagnostics().health==='ready'&&!r.diagnostics().postfxFailure,'INVALID_IMAGE_RENDER');assert(img.length===width*height*4,'READBACK_LENGTH');return img.slice();
   }finally{renderer.setRenderTarget(null);renderer.backend.trackTimestamp=old;}
  };
  const poses=variant.startsWith('cloud')?[['forest',fixed],['sky',[[0,5,3],[0,18,-16]]],['within-cloud',[[0,15,3],[0,15,-16]]]]:[['forest',fixed],['near-ground',[[1,1.4,2],[0,.6,-6]]],['portal',[[5,3,-12],[0,3,-14]]]];
  for(const [name,pose] of poses){
    setPose(pose);
    const a=await capture('A'),b=await capture('B'),repeat=await capture('A');
    const result={name,difference:compare(a,b),baselineRepeat:compare(a,repeat)};
    images.push(result);await window.hillclimbImage(result);
  }
 }
 const motion=await verifyPostFxMotion({r,renderer,queue,switchTo,frame,width,height});
 return {variant,motion,resolution:[width,height],adapter:{vendor:info.vendor,architecture:info.architecture,fallback:info.isFallbackAdapter},pairs,frames,warmup,report,images};
 }finally{target?.dispose();const rendering=world.rendering;try{scene.close();}finally{world.dispose();}await rendering.disposal;}
}
