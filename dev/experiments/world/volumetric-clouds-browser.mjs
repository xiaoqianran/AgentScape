import {createSession} from '../../../application/createSession.js';
import {createAssetModule} from '../../../modules/asset/AssetModule.js';
import {createBlankWorld} from '../../../modules/world/content/blankWorld.js';
import {disposeObject3D} from '../../../modules/rendering/disposeObject3D.js';

// Run on the Vite development origin in a real WebGPU browser:
// await import('/dev/experiments/world/volumetric-clouds-browser.mjs')
//   .then(module=>module.verifyVolumetricClouds())
// Deterministic camera, same scene, GPU readback, no paid services.
export async function verifyVolumetricClouds(){
  const container=document.createElement('div');
  container.style.cssText='position:fixed;left:0;top:0;width:640px;height:384px;z-index:99999';
  document.body.append(container);
  let session,target;
  try{
    const settings={baseHeight:7,topHeight:21,noiseScale:.075,tint:0xaab8de,coverage:1,density:.25,maxDistance:100};
    session=createSession(container,{rendererMode:'webgpu',rendererTiming:true,rendererPixelRatioScale:1,
      assetModule:createAssetModule({volatile:true,manifestStore:null,libraryStore:null}),environmentFactory:()=>{
        const env=createBlankWorld({id:'volume-occlusion-check'});
        env.rendering={background:0x182339,exposure:1,fog:{color:0x182339,near:500,far:1000},volumetricClouds:settings};
        const block=env.floor.clone();block.name='OcclusionProbe';
        block.geometry=new env.floor.geometry.constructor(3,3,1);block.material=env.floor.material.clone();
        block.position.set(-1.6,3,-1);env.root.add(block);
        env.dispose=()=>disposeObject3D(env.root);
        return env;
      }});
    const {world}=session;await world.init();
    const r=world.rendering,renderer=r.renderer;
    r.camera.position.set(0,2,5);r.controls.target.set(0,8,-30);r.controls.update();
    const Target=r.postFx.scenePass.renderTarget.constructor;
    const width=320,height=192;target=new Target(width,height,{depthBuffer:false});
    async function sample(density){
      settings.density=density;renderer.setRenderTarget(target);
      try{r.render(performance.now());}finally{renderer.setRenderTarget(null);}
      return renderer.readRenderTargetPixelsAsync(target,0,0,width,height);
    }
    const on=await sample(.25),off=await sample(0);
    const {x,y}=world.environment.root.getObjectByName('OcclusionProbe').position.clone().project(r.camera);
    const cx=Math.floor((x*.5+.5)*width),cy=Math.floor((.5-y*.5)*height);
    const diff=(xx,yy)=>{
      const i=(yy*width+xx)*4;
      return Math.abs(on[i]-off[i])+Math.abs(on[i+1]-off[i+1])+Math.abs(on[i+2]-off[i+2]);
    };
    let skyChanged=0,blockChanged=0,blockMax=0;
    for(let yy=5;yy<50;yy++)for(let xx=180;xx<315;xx++)if(diff(xx,yy)>15)skyChanged++;
    for(let yy=cy-8;yy<=cy+8;yy++)for(let xx=cx-8;xx<=cx+8;xx++){
      const d=diff(xx,yy);if(d>2)blockChanged++;blockMax=Math.max(blockMax,d);
    }
    // Measure warm, queue-complete frames with identical camera, resolution
    // and render pipeline. GPU timestamp support is optional. CPU submission
    // and rAF are not substituted for missing GPU results.
    r.probe.timingIntervalMs=250;
    async function measure(density){
      settings.density=density;
      await r.probe.timingPromise;
      r.probe.resetMeasurements();
      const stop=performance.now()+1100;
      do{
        await new Promise(requestAnimationFrame);
        r.render(performance.now());
        await renderer.backend.device.queue.onSubmittedWorkDone();
      }while(performance.now()<stop);
      await r.probe.timingPromise;
      const d=r.diagnostics();
      return {gpuRenderMs:d.gpuRenderMs,gpuTimingState:d.gpuTimingState,renderCpuMs:d.renderCpuMs,trackedMemory:d.trackedMemory};
    }
    const clear=await measure(0),cloudy=await measure(.25),diagnostics=r.diagnostics();
    const report={backend:renderer.backend.isWebGPUBackend?'webgpu':'unknown',adapter:renderer.backend.device.adapterInfo?.description??null,
      output:[width,height],viewport:[renderer.domElement.width,renderer.domElement.height],
      skyPixels:6075,skyChanged,occluderInteriorPixels:289,blockChanged,blockMax,
      postfx:diagnostics.postfx,health:diagnostics.health,postfxFailure:diagnostics.postfxFailure??null,clear,cloudy};
    if(report.backend!=='webgpu'||!report.postfx.effects.includes('volumetric-clouds')||report.postfxFailure||
      report.health!=='ready'||skyChanged<5000||blockChanged>0)throw new Error('VOLUME_BROWSER_VALIDATION_FAILED: '+JSON.stringify(report));
    return report;
  }finally{try{target?.dispose();session?.scene.close();session?.world.dispose();}finally{container.remove();}}
}
