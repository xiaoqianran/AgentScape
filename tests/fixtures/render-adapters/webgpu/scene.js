import { WebGPURenderer, Scene, PerspectiveCamera, Color, Object3D, RenderTarget } from 'three/webgpu';
import { SpzWriter } from '@sparkjsdev/spark';
import { attach } from 'agentscape3d';
import { loadGaussianSplatVisual } from 'agentscape3d-gaussian';

window.measure = async () => {
  const renderer = new WebGPURenderer({antialias:false});
  await renderer.init();
  if (!renderer.backend.isWebGPUBackend) throw Error('WebGPU backend required for this acceptance');
  renderer.setSize(128,96);
  // Offscreen target tests actual shading without relying on a compositor.
  const target=new RenderTarget(128,96);renderer.setRenderTarget(target);
  const scene = new Scene(), camera = new PerspectiveCamera(45,128/96,.1,100);
  scene.background = new Color(0);
  camera.position.set(0,0,3);camera.lookAt(0,0,0);
  const world=attach(scene), device=renderer.backend.device, errors=[];
  device.addEventListener('uncapturederror',event=>errors.push(event.error.message));
  let visual, stage='empty scene';
  async function brightPixels(){
    for(let i=0;i<3;i++){renderer.render(scene,camera);await device.queue.onSubmittedWorkDone();}
    const data=await renderer.readRenderTargetPixelsAsync(target,0,0,128,96);
    let count=0;for(let i=0;i<data.length;i+=4)if(data[i]>60)count++;return count;
  }
  try {
    const before=await brightPixels(), writer=new SpzWriter({numSplats:25,shDegree:0});
    for(let i=0;i<25;i++){
      writer.setCenter(i,(i%5-2)*.12,(Math.floor(i/5)-2)*.12,0);
      writer.setAlpha(i,.95);writer.setRgb(i,1,.1,.2);writer.setScale(i,.1,.1,.1);writer.setQuat(i,0,0,0,1);
    }
    stage='load SPZ';visual=await loadGaussianSplatVisual({source:{format:'spz',data:await writer.finalize()},renderer});
    scene.add(visual.object);world.register(visual.object,{id:'scan'});
    const sameHost=world.getObject('scan')===visual.object && visual.object instanceof Object3D;
    stage='draw Gaussian';const shown=await brightPixels();
    world.unregister('scan');visual.object.removeFromParent();visual.dispose();visual=null;
    stage='draw empty again';const after=await brightPixels();
    return {before,shown,after,sameHost,errors,adapter:renderer.backend.adapter?.info?.architecture ?? 'unknown'};
  } catch(error) {throw Error(stage+': '+error.message+'; '+errors.join('; '));} finally {visual?.dispose();world.dispose();renderer.setRenderTarget(null);target.dispose();await renderer.dispose();}
};
