import {RenderTarget} from 'three';
import {openScene} from '../../../application/scene/SceneFacade.js';
import {managedHostWorld} from '../../../application/scene/ManagedHostBindings.js';
import {CUMULUS_ID} from '../../../modules/world/content/CloudPresets.js';

// Opt-in GPU acceptance on a Vite origin. Uses the real authoring operation and
// output pixels, not FPS, synthetic cloud uniforms, or an independent renderer.
export async function verifyAuthoredClouds(id,rendererMode='webgpu'){
  const container=document.createElement('div'),width=320,height=192;
  container.style.cssText='width:320px;height:192px';
  document.body.append(container);
  let scene,target;
  try{
    scene=await openScene({container,rendererMode,project:{schema:'agentscape.scene-project',schemaVersion:1,
      name:'Preset readback',environment:{type:'builtin',id},objects:[]}});
    const world=managedHostWorld(scene),r=world.rendering,renderer=r.renderer;
    const projectSky=presentation=>scene.apply({operations:[{type:'setPresentation',presentation}]});
    const base=world.environment.rendering.volumetricClouds;
    const backend=r.diagnostics().backend;
    if(backend!==rendererMode)throw new Error('Actual backend '+backend+' != requested '+rendererMode);
    r.camera.position.set(0,3,4);r.controls.target.set(0,22,-10);r.controls.update();
    target=new RenderTarget(width,height,{depthBuffer:true});
    const read=async()=>{
      renderer.setRenderTarget(target);
      try{r.render(0);r.render(0);}finally{renderer.setRenderTarget(null);}
      return renderer.readRenderTargetPixelsAsync(target,0,0,width,height);
    };
    const diff=(a,b)=>{let n=0;for(let i=0;i<a.length;i+=4)if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])>15)n++;return n;};
    const before=await read();
    await projectSky({cloudPreset:CUMULUS_ID});
    const on=await read(),display=scene.observe().cloudDisplay,changed=diff(on,before);
    await scene.history({operation:'undo'});
    const restored=await read(),afterUndo=diff(restored,before);
    const baseRestored=(r.postFx?.cloudSource??null)===(base??null);
    const info={id,backend,adapter:renderer.backend?.device?.adapterInfo?.description??null,
      display,pixels:width*height,changed,afterUndo,baseRestored};
    if((backend==='webgpu'?(display!=='active'||changed<100):(display!=='default-sky'||changed!==0))||
      !baseRestored||afterUndo>10||r.diagnostics().postfxFailure)throw new Error('CLOUD_PRESET_READBACK_FAILED '+JSON.stringify(info));
    return info;
  }finally{target?.dispose();scene?.close();container.remove();}
}
