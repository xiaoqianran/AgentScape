import * as THREE from 'three/webgpu';
import { SpzWriter } from '@sparkjsdev/spark';
import { SpzLoader } from 'three-gsmesh';
import { decodeGaussianSpz,gaussianDeviceCapacity } from '../../../modules/rendering/GaussianSpzData.js';
import { RenderingSystem } from '../../../modules/world/runtime/systems/RenderingSystem.js';

const ensure=(value,message)=>{if(!value)throw Error(message);};
const equal=(a,b)=>a.length===b.length&&a.every((x,i)=>Object.is(x,b[i]));
const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));

export async function runGaussianFidelityBaseline({container,count=600001,samples=3}={}){
  ensure(container?.clientWidth>0&&container?.clientHeight>0,'VISIBLE_VIEWPORT_REQUIRED');
  ensure(Number.isSafeInteger(count)&&count>500000&&Number.isSafeInteger(samples)&&samples>0,'INVALID_FIXTURE_OPTIONS');
  const writer=new SpzWriter({numSplats:count,shDegree:0});
  for(let i=0;i<count;i++){
    const angle=i*2.399963229728653,z=1-2*(i+.5)/count,r=Math.sqrt(1-z*z);
    writer.setCenter(i,20+r*Math.cos(angle)*1.7,z*1.7,r*Math.sin(angle)*1.7);
    writer.setAlpha(i,.8);writer.setRgb(i,.9,.35+.25*z,.12);
    writer.setScale(i,.009,.009,.009);writer.setQuat(i,0,0,0,1);
  }
  const bytes=await writer.finalize(),timings=[];
  // Compare full-fidelity decoders, not the old sampled 500k output.
  for(let i=0;i<samples;i++){
    const a=performance.now();
    const reference=await new SpzLoader({includeSH:true}).parseData(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
    const oldMs=performance.now()-a,b=performance.now();
    const decoded=await decodeGaussianSpz(bytes),newMs=performance.now()-b;
    ensure(equal(decoded.data.position,reference.position)&&equal(decoded.data.color,reference.color)&&equal(decoded.data.covariance,reference.covariance),'DECODE_DIFFERENCE');
    timings.push({oldMs,newMs,payloadBytes:decoded.payloadBytes});
  }
  const scene=new THREE.Scene(),root=new THREE.Group(),failures=[];
  scene.add(root);
  const rendering=new RenderingSystem({scene,container,rendererMode:'webgpu',events:{emit:(name,data)=>{if(name.includes('error'))failures.push({name,data});}}});
  try{
    await rendering.init();
    const device=rendering.renderer.backend.device;
    const onError=e=>failures.push({error:e.error.message});
    device.addEventListener('uncapturederror',onError);
    rendering.applyEnvironment({root,rendering:{background:0x101010,fog:{color:0x101010,near:100,far:200}},camera:{position:[20,0,6],target:[20,0,0],far:200},generated:{coordinateSystem:'y-up',metersPerUnit:1,visual:{format:'spz',source:{data:bytes,format:'spz'}}}});
    ensure(await rendering.visualTask,'GAUSSIAN_LOAD_FAILED '+JSON.stringify(rendering.diagnostics().generatedVisual));
    const draw=async()=>{
      for(let i=0;i<5;i++){
        await frame();rendering.render(performance.now());
        await device.queue.onSubmittedWorkDone();
      }
      const blob=await new Promise(resolve=>rendering.renderer.domElement.toBlob(resolve));
      ensure(blob,'CAPTURE_FAILED');
      const bitmap=await createImageBitmap(blob),canvas=new OffscreenCanvas(bitmap.width,bitmap.height),ctx=canvas.getContext('2d');
      ctx.drawImage(bitmap,0,0);bitmap.close();
      const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;
      let coloredPixels=0;
      for(let i=0;i<data.length;i+=4)if(data[i]>data[i+2]+35&&data[i]>80)coloredPixels++;
      ensure(coloredPixels>100,'GAUSSIAN_NOT_VISIBLE');
      return {bytes:blob.size,coloredPixels};
    };
    // The shader-placed cloud is near x=20, so the unit billboard at
    // the origin is outside both cameras' frusta.
    await new Promise(resolve=>setTimeout(resolve,150));
    const first=await draw();
    rendering.camera.position.set(21,1,6);rendering.camera.lookAt(20,0,0);
    const second=await draw(),diag=rendering.diagnostics();
    ensure(diag.generatedVisual.splatCount===count&&!diag.generatedVisual.sampled,'SOURCE_NOT_PRESERVED');
    ensure(diag.postfx.enabled&&!failures.length&&diag.health==='ready','GPU_RENDER_FAILED '+JSON.stringify({failures,diag}));
    device.removeEventListener('uncapturederror',onError);
    return {schema:'agentscape.gaussian-fidelity-browser-baseline',count,encodedBytes:bytes.byteLength,
      capacity:gaussianDeviceCapacity(device.limits),limits:diag.limits,timings,visual:diag.generatedVisual,
      postfx:diag.postfx,health:diag.health,first,second,failures,
      scope:'Synthetic off-origin sphere, SH0, full-fidelity CPU decode comparison, GPU visibility and two camera poses. Not a scene FPS benchmark.'};
  }finally{rendering.dispose();await rendering.disposal;}
}
