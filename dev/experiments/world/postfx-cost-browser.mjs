import {createSession} from '../../../application/createSession.js';
import {createAssetModule} from '../../../modules/asset/AssetModule.js';
import {createMistwoodSanctuary} from '../../../modules/world/content/mistwoodSanctuary.js';
import {WebGpuPostFxPipeline} from '../../../modules/rendering/WebGpuPostFxPipeline.js';

// Experimental cost isolation only. No default quality changes. Each variant
// has the same beauty geometry, native shadow maps, camera and resolution.
export async function measurePostFxCost({width=3840,height=2160,warmup=10,frames=24}={}){
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<320||height<180||width>3840||height>2160||
   !Number.isInteger(warmup)||warmup<3||warmup>60||!Number.isInteger(frames)||frames<8||frames>120)throw new RangeError('invalid benchmark options');
 const container=document.createElement('div');
 container.style.cssText='position:fixed;left:0;top:0;z-index:99999;pointer-events:none;width:'+width+'px;height:'+height+'px';
 document.body.append(container);let session;
 try{
   session=createSession(container,{rendererMode:'webgpu',rendererTiming:true,rendererPixelRatioScale:1/devicePixelRatio,
     assetModule:createAssetModule({volatile:true,manifestStore:null,libraryStore:null}),
     environmentFactory:()=>createMistwoodSanctuary({chunks:4,undergrowth:8,volumetricLighting:true})});
   const {world}=session;await world.init();
   const r=world.rendering,renderer=r.renderer,queue=renderer.backend.device.queue;
   r.camera.position.set(7,4,10);r.controls.target.set(0,4,-8);r.controls.update();
   const settings=world.environment.rendering,options=r.postFx.options;
   const variants=[
     {name:'full'},
     {name:'without-gtao',options:{ao:false}},
     {name:'without-clouds',clouds:false},
     {name:'without-light-shafts',shafts:false},
     {name:'without-bloom',options:{bloom:false}},
     {name:'without-smaa',options:{antialias:'none'}},
     {name:'full-repeat'}
   ];
   const frame=async()=>{await new Promise(requestAnimationFrame);r.render(performance.now());await queue.onSubmittedWorkDone();};
   const reports=[];
   for(const variant of variants){
     await r.probe.timingPromise;
     r.postFx?.dispose();
     r.postFx=new WebGpuPostFxPipeline({renderer,scene:r.scene,camera:r.camera,options:{...options,...variant.options}});
     r.postFx.configureAtmosphere({clouds:variant.clouds===false?null:settings.volumetricClouds,
       lightShafts:variant.shafts===false?null:settings.lightShafts});
     for(let i=0;i<warmup;i++)await frame();
     await r.probe.timingPromise;
     r.probe.resetMeasurements();r.probe.timingIntervalMs=0;
     for(let i=0;i<frames;i++){await frame();await r.probe.timingPromise;}
     const d=r.diagnostics();
     if(d.health!=='ready'||d.postfxFailure||d.gpuRenderMs.samples<frames||renderer.domElement.width!==width||renderer.domElement.height!==height)
       throw new Error('POSTFX_COST_INVALID: '+JSON.stringify({variant:variant.name,health:d.health,samples:d.gpuRenderMs.samples,failure:d.postfxFailure}));
     reports.push({variant:variant.name,effects:d.postfx.effects,gpu:d.gpuRenderMs,cpu:d.renderCpuMs,
       trackedBytes:d.trackedMemory.totalBytes,drawCalls:d.workload.drawCalls,triangles:d.workload.triangles});
   }
   return {scenario:'compact-mistwood-48m',resolution:[width,height],warmup,frames,backend:'webgpu',reports};
 }finally{try{session?.scene.close();session?.world.dispose();}finally{container.remove();}}
}
