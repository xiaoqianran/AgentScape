import {createSession} from '../../../application/createSession.js';
import {createAssetModule} from '../../../modules/asset/AssetModule.js';
import {createMistwoodSanctuary} from '../../../modules/world/content/mistwoodSanctuary.js';

// Run on the Vite origin with a real WebGPU browser, not software-mode CI.
// One renderer, fixed camera, explicit resolution, warm-up, GPU timestamps.
// Pixel comparison changes only the light-shaft density.
export async function measureCreativeRendering({resolutions=[[1920,1080],[2560,1440],[3840,2160]],frames=8}={}){
 if(!Number.isInteger(frames)||frames<3||frames>60)throw new RangeError('invalid frame count');
 const container=document.createElement('div');container.style.cssText='position:fixed;left:0;top:0;width:640px;height:384px;z-index:99999;pointer-events:none';document.body.append(container);
 let session,target;
 try{
   session=createSession(container,{rendererMode:'webgpu',rendererTiming:true,rendererPixelRatioScale:1/devicePixelRatio,
     assetModule:createAssetModule({volatile:true,manifestStore:null,libraryStore:null}),
     environmentFactory:()=>createMistwoodSanctuary({chunks:4,undergrowth:8,volumetricLighting:true})});
   const {world}=session;await world.init();const r=world.rendering,renderer=r.renderer;
   r.camera.position.set(3,3,12);r.controls.target.set(0,3,-10);r.controls.update();
   const queue=renderer.backend.device.queue;
   const frame=async()=>{r.render(performance.now());await queue.onSubmittedWorkDone();};
   for(let i=0;i<4;i++)await frame();
   const diagnostics=()=>r.diagnostics();
   if(!diagnostics().postfx.effects.includes('shadowed-light-shafts'))throw new Error('SHADOWED_LIGHT_SHAFTS_UNAVAILABLE');
   const authored=r.camera.clone();authored.position.set(7,4,10);authored.lookAt(0,4,-8);authored.aspect=16/9;authored.updateProjectionMatrix();
   const graph=r.postFx.pipeline,active=r.postFx.camera,nav=r.camera.position.toArray();
   r.setPresentation({},authored);r.setCreativeView(true);await frame();
   const creative={renderPath:diagnostics().renderPath,view:diagnostics().view,sameGraph:graph===r.postFx.pipeline,
      sameCamera:active===r.postFx.camera,canvas:container.querySelectorAll('canvas').length,authoredAspect:authored.aspect,
      navUnchanged:nav.every((v,i)=>v===r.camera.position.toArray()[i]),effects:diagnostics().postfx.effects};
   if(!creative.sameGraph||!creative.sameCamera||!creative.navUnchanged||creative.renderPath!=='postfx')throw new Error('CREATIVE_CAMERA_REGRESSION');
   const shaft=world.environment.rendering.lightShafts,density=shaft.density,Target=r.postFx.scenePass.renderTarget.constructor;
   target=new Target(320,192,{depthBuffer:false});
   const read=async(value)=>{
     shaft.density=value;renderer.setRenderTarget(target);
     try{await frame();}finally{renderer.setRenderTarget(null);}
     return renderer.readRenderTargetPixelsAsync(target,0,0,320,192);
   };
   const on=await read(2.8),off=await read(0);
   let changed=0,mean=0;
   for(let i=0;i<on.length;i+=4){const d=Math.abs(on[i]-off[i])+Math.abs(on[i+1]-off[i+1])+Math.abs(on[i+2]-off[i+2]);mean+=d;if(d>6)changed++;}
   shaft.density=density;target.dispose();target=null;
   const pixels={size:[320,192],changed,meanRgbDifference:mean/(on.length/4)};
   if(changed<100)throw new Error('LIGHT_SHAFT_PIXEL_DIFFERENCE_TOO_SMALL: '+JSON.stringify(pixels));
   const reports=[];
   for(const [width,height] of resolutions){
     if(!Number.isInteger(width)||!Number.isInteger(height)||width<320||height<180||width>3840||height>2160)throw new RangeError('invalid resolution');
     container.style.width=width+'px';container.style.height=height+'px';r.resize();
     for(let i=0;i<3;i++)await frame();
     await r.probe.timingPromise;r.probe.resetMeasurements();r.probe.timingIntervalMs=0;
     for(let i=0;i<frames;i++){await frame();await r.probe.timingPromise;}
     const d=diagnostics();
     reports.push({requested:[width,height],actual:[renderer.domElement.width,renderer.domElement.height],
       gpuRenderMs:d.gpuRenderMs,renderCpuMs:d.renderCpuMs,trackedMemory:d.trackedMemory,
       workload:d.workload,health:d.health,postfxFailure:d.postfxFailure??null,effects:d.postfx.effects});
   }
   r.setCreativeView(false);await frame();
   const report={backend:'webgpu',scenario:'compact-mistwood-48m',creative,pixels,resolutions:reports,
     restored:{view:diagnostics().view,renderPath:diagnostics().renderPath,sameGraph:graph===r.postFx?.pipeline}};
   if(reports.some(v=>v.health!=='ready'||v.postfxFailure||v.actual[0]!==v.requested[0]||v.actual[1]!==v.requested[1]))throw new Error('RESOLUTION_BASELINE_FAILED: '+JSON.stringify(report));
   return report;
 }finally{try{target?.dispose();session?.scene.close();session?.world.dispose();}finally{container.remove();}}
}
