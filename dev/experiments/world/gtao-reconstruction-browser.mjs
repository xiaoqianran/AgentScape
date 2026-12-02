import * as THREE from 'three';
import {RenderPipeline} from 'three/webgpu';
import {vec3,vec4} from 'three/tsl';
import {createSession} from '../../../application/createSession.js';
import {createAssetModule} from '../../../modules/asset/AssetModule.js';
import {createMistwoodSanctuary} from '../../../modules/world/content/mistwoodSanctuary.js';
import {WebGpuPostFxPipeline} from '../../../modules/rendering/WebGpuPostFxPipeline.js';

const variantOptions=[
 {name:'full',scale:1,reconstruction:'linear'},
 {name:'half-linear',scale:.5,reconstruction:'linear'},
 {name:'half-bilateral',scale:.5,reconstruction:'bilateral'},
 {name:'three-quarter-bilateral',scale:.75,reconstruction:'bilateral'},
 {name:'auto',scale:'auto',reconstruction:'bilateral'},
 {name:'full-repeat',scale:1,reconstruction:'linear'}
];
function imageError(reference,image,width,height){
 let sum=0,sq=0,large=0,edgeSum=0,edgeN=0,darkSum=0,darkN=0,changed=0;
 const n=width*height;
 for(let i=0;i<n;i++){
   const p=i*4,base=reference[p],value=image[p],d=Math.abs(base-value);
   sum+=d;sq+=d*d;if(d>25)large++;if(d>2)changed++;
   if(base<230){darkSum+=d;darkN++;}
   const x=i%width,y=Math.floor(i/width);
   if(x>0&&x<width-1&&y>0&&y<height-1&&
      Math.max(Math.abs(base-reference[p-4]),Math.abs(base-reference[p+4]),
      Math.abs(base-reference[p-4*width]),Math.abs(base-reference[p+4*width]))>20){edgeSum+=d;edgeN++;}
 }
 return {mae:sum/n,rmse:Math.sqrt(sq/n),largeErrorFraction:large/n,changedFraction:changed/n,
   darkPixels:darkN,darkMae:darkSum/Math.max(1,darkN),edgePixels:edgeN,edgeMae:edgeSum/Math.max(1,edgeN)};
}
function fixture(scene){
 const root=new THREE.Group(),material=new THREE.MeshStandardMaterial({color:0xd9d9d9,roughness:.85});
 function box(x,y,z,w,h,d){
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);mesh.position.set(x,y,z);root.add(mesh);
 }
 box(0,-.15,0,12,.3,12);
 box(-1,1,-1,2,2,2);box(1.6,.85,0,.07,1.7,2.7);box(0,1.35,-2.2,5,2.7,.16);
 for(let i=0;i<7;i++)box(-2.5+i*.28,.18+i*.07,1.8,.2,.36+i*.14,.4);
 box(2.4,.5,-1.6,1,1,1);box(2.4,1.08,-1.6,1.3,.16,1.3);
 scene.add(root);
 return ()=>{scene.remove(root);root.traverse(o=>o.geometry?.dispose());material.dispose();};
}

export async function measureGtaoReconstruction({width=3840,height=2160,frames=24,warmup=8,sceneKind='forest'}={}){
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<320||height<180||width>3840||height>2160||
  !Number.isInteger(frames)||frames<8||frames>120||!Number.isInteger(warmup)||warmup<3||warmup>60||
  !['forest','contacts'].includes(sceneKind))throw new RangeError('invalid benchmark options');
 const container=document.createElement('div');
 container.style.cssText='position:fixed;left:0;top:0;z-index:99999;pointer-events:none;width:'+width+'px;height:'+height+'px';
 document.body.append(container);let session,cleanup,target;
 try{
  session=createSession(container,{rendererMode:'webgpu',rendererTiming:true,rendererPixelRatioScale:1/devicePixelRatio,
    assetModule:createAssetModule({volatile:true,manifestStore:null,libraryStore:null}),
    environmentFactory:()=>createMistwoodSanctuary({chunks:4,undergrowth:8,volumetricLighting:true})});
  const {world}=session;await world.init();const r=world.rendering,renderer=r.renderer,queue=renderer.backend.device.queue;
  const settings=world.environment.rendering,options=r.postFx.options;
  if(sceneKind==='contacts'){
    world.environment.root.visible=false;cleanup=fixture(r.scene);r.scene.fog=null;
    r.camera.position.set(4,2.8,6);r.controls.target.set(0,.8,-.4);
  }else{r.camera.position.set(7,4,10);r.controls.target.set(0,4,-8);}
  r.controls.update();
  const frame=async()=>{await new Promise(requestAnimationFrame);r.render(performance.now());await queue.onSubmittedWorkDone();};
  const reports=[];let baseline=null;
  for(const v of variantOptions){
    await r.probe.timingPromise;r.postFx?.dispose();
    r.postFx=new WebGpuPostFxPipeline({renderer,scene:r.scene,camera:r.camera,
      options:{...options,ao:{...options.ao,resolutionScale:v.scale,reconstruction:v.reconstruction}}});
    if(sceneKind==='forest')r.postFx.configureAtmosphere({clouds:settings.volumetricClouds,lightShafts:settings.lightShafts});
    for(let i=0;i<warmup;i++)await frame();
    await r.probe.timingPromise;r.probe.resetMeasurements();r.probe.timingIntervalMs=0;
    for(let i=0;i<frames;i++){await frame();await r.probe.timingPromise;}
    const d=r.diagnostics();
    if(d.health!=='ready'||d.postfxFailure||d.gpuRenderMs.samples<frames||renderer.domElement.width!==width||renderer.domElement.height!==height)
       throw Error('GTAO_BENCH_INVALID '+JSON.stringify({v,health:d.health,failure:d.postfxFailure,samples:d.gpuRenderMs.samples}));
    // Read the actual AO visibility, independent of exposure/bloom/AA.
    target??=new THREE.RenderTarget(width,height,{depthBuffer:false});
    const display=new RenderPipeline(renderer);
    display.outputColorTransform=false;display.outputNode=vec4(vec3(r.postFx.aoVisibility),1);
    const timestamp=renderer.backend.trackTimestamp;
    let image;
    try{
      renderer.backend.trackTimestamp=false;
      renderer.setRenderTarget(target);display.render();renderer.setRenderTarget(null);
      image=await renderer.readRenderTargetPixelsAsync(target,0,0,width,height);
    }finally{renderer.setRenderTarget(null);renderer.backend.trackTimestamp=timestamp;display.dispose();}
    if(image.length!==width*height*4)throw Error('GTAO_READBACK_INVALID');
    const error=baseline?imageError(baseline,image,width,height):null;
    if(!baseline)baseline=image;
    if(v.name==='auto'&&d.postfx.gtao.resolutionScale===1&&error?.mae!==0)throw Error('GTAO_NATIVE_PIXEL_REGRESSION '+JSON.stringify(error));
    let min=255,max=0;for(let i=0;i<image.length;i+=4){min=Math.min(min,image[i]);max=Math.max(max,image[i]);}
    if(max-min<20)throw Error('GTAO_CONTRAST_MISSING '+JSON.stringify({v,min,max}));
    reports.push({variant:v.name,scale:v.scale,resolvedScale:d.postfx.gtao.resolutionScale,reconstruction:v.reconstruction,gpu:d.gpuRenderMs,cpu:d.renderCpuMs,
      trackedBytes:d.trackedMemory.totalBytes,drawCalls:d.workload.drawCalls,aoRange:[min,max],error});
  }
  return {scene:sceneKind,resolution:[width,height],frames,warmup,reports};
 }finally{try{target?.dispose();cleanup?.();session?.scene.close();session?.world.dispose();}finally{container.remove();}}
}


// Exercise the actual default policy, attachment resizing, and the existing
// native still-export path rather than only constructing individual variants.
export async function verifyGtaoAuto(){
 const container=document.createElement('div');
 container.style.cssText='position:fixed;left:0;top:0;z-index:99999;pointer-events:none;width:640px;height:360px';
 document.body.append(container);let session;
 try{
   session=createSession(container,{rendererMode:'webgpu',rendererTiming:true,rendererPixelRatioScale:1/devicePixelRatio,
     assetModule:createAssetModule({volatile:true,manifestStore:null,libraryStore:null}),
     environmentFactory:()=>createMistwoodSanctuary({chunks:4,undergrowth:8,volumetricLighting:true})});
   const {world}=session;await world.init();
   const r=world.rendering,renderer=r.renderer,queue=renderer.backend.device.queue;
   r.camera.position.set(7,4,10);r.controls.target.set(0,4,-8);r.controls.update();
   const frame=async()=>{await new Promise(requestAnimationFrame);r.render(performance.now());await queue.onSubmittedWorkDone();};
   for(let i=0;i<4;i++)await frame();
   const graph=r.postFx.pipeline,node=r.postFx.aoNode,visibility=r.postFx.aoVisibility,canvas=renderer.domElement;
   const reports=[];
   const verify=async(width,height,expected)=>{
     container.style.width=width+'px';container.style.height=height+'px';r.resize();
     for(let i=0;i<5;i++)await frame();
     await r.probe.timingPromise;r.probe.resetMeasurements();r.probe.timingIntervalMs=0;
     for(let i=0;i<12;i++){await frame();await r.probe.timingPromise;}
     const d=r.diagnostics(),ao=node.getTextureNode().value.image;
     const report={size:[canvas.width,canvas.height],aoSize:[ao.width,ao.height],gtao:d.postfx.gtao,gpu:d.gpuRenderMs,
       health:d.health,effects:d.postfx.effects,sameGraph:graph===r.postFx?.pipeline,sameNode:node===r.postFx?.aoNode,
       sameVisibility:visibility===r.postFx?.aoVisibility,canvasCount:container.querySelectorAll('canvas').length};
     if(report.size[0]!==width||report.size[1]!==height||report.aoSize[0]!==Math.round(width*expected)||report.aoSize[1]!==Math.round(height*expected)||
       report.gtao.resolutionScale!==expected||report.health!=='ready'||report.effects.length!==5||
       !report.sameGraph||!report.sameNode||!report.sameVisibility||report.canvasCount!==1||report.gpu.samples!==12)
       throw Error('GTAO_AUTO_INVALID '+JSON.stringify(report));
     reports.push(report);
   };
   await verify(1920,1080,1);
   await verify(2560,1440,1);
   await verify(3840,2160,.5);
   const authored=r.camera.clone();authored.aspect=16/9;authored.updateProjectionMatrix();
   r.setPresentation({},authored);r.setCreativeView(true);await frame();
   const started=performance.now(),shot=await r.captureStill(3840),bitmap=await createImageBitmap(shot.blob);
   const output={size:[bitmap.width,bitmap.height],bytes:shot.blob.size,gtao:shot.gtao,effects:shot.effects,ms:performance.now()-started};
   bitmap.close();await frame();
   if(output.size[0]!==3840||output.size[1]!==2160||output.gtao?.resolutionScale!==1||output.effects.length!==5||
      r.postFx.options.ao.resolutionScale!=='auto'||r.postFx.aoNode.resolutionScale!==.5||r.postFx.pipeline!==graph||renderer.domElement!==canvas)
     throw Error('GTAO_STILL_INVALID '+JSON.stringify(output));
   await verify(1920,1080,1);
   return {reports,output,liveAfterExport:'auto',sameGraph:graph===r.postFx.pipeline};
 }finally{try{session?.scene.close();session?.world.dispose();}finally{container.remove();}}
}
