import {createSession} from '../../../application/createSession.js';
import {createAssetModule} from '../../../modules/asset/AssetModule.js';
import {createMistwoodSanctuary} from '../../../modules/world/content/mistwoodSanctuary.js';

export async function verifyStillExport(){
 const container=document.createElement('div');container.style.cssText='position:fixed;left:0;top:0;width:640px;height:360px;z-index:99999';
 document.body.append(container);let session;
 try{
  session=createSession(container,{rendererMode:'webgpu',rendererTiming:true,rendererPixelRatioScale:1/devicePixelRatio,
    assetModule:createAssetModule({volatile:true,manifestStore:null,libraryStore:null}),
    environmentFactory:()=>createMistwoodSanctuary({chunks:4,undergrowth:8,volumetricLighting:true})});
  const {world}=session;await world.init();const r=world.rendering,renderer=r.renderer,queue=renderer.backend.device.queue;
  r.camera.position.set(3,3,12);r.controls.target.set(0,3,-10);r.controls.update();
  const frame=async()=>{r.render(performance.now());await queue.onSubmittedWorkDone();};
  for(let i=0;i<4;i++)await frame();
  const camera=r.camera.clone();camera.position.set(7,4,10);camera.lookAt(0,4,-8);camera.aspect=16/9;camera.updateProjectionMatrix();
  r.setPresentation({},camera);r.setCreativeView(true);
  const canvas=renderer.domElement,canvasTarget=renderer.getCanvasTarget(),graph=r.postFx.pipeline,
    sun=world.environment.rendering.lightShafts.light,shadow=sun.shadow,pose=camera.position.toArray(),reports=[];
  const decode=async(blob)=>{
    const bitmap=await createImageBitmap(blob),read=document.createElement('canvas');read.width=160;read.height=90;
    const ctx=read.getContext('2d');ctx.drawImage(bitmap,0,0,160,90);
    const size=[bitmap.width,bitmap.height];bitmap.close();
    return {size,pixels:ctx.getImageData(0,0,160,90).data};
  };
  let pixelsOn;
  for(const longEdge of [1920,3840]){
    const started=performance.now(),pending=r.captureStill(longEdge);
    const concurrentRejected=await r.captureStill(longEdge).then(()=>false,e=>e.message==='STILL_CAPTURE_BUSY');
    const shot=await pending,decoded=await decode(shot.blob);
    if(longEdge===1920)pixelsOn=decoded.pixels;
    let nonblack=0,min=255,max=0;
    for(let i=0;i<decoded.pixels.length;i+=4){
      const v=(decoded.pixels[i]+decoded.pixels[i+1]+decoded.pixels[i+2])/3;if(v>3)nonblack++;
      min=Math.min(min,v);max=Math.max(max,v);
    }
    await frame();
    const report={size:decoded.size,backend:shot.backend,effects:shot.effects,bytes:shot.blob.size,ms:performance.now()-started,
      nonblack,range:[min,max],concurrentRejected,sameGraph:graph===r.postFx?.pipeline,
      sameCanvas:canvas===renderer.domElement&&canvasTarget===renderer.getCanvasTarget(),canvasSize:[canvas.width,canvas.height],
      sameShadow:shadow===sun.shadow,poseUnchanged:pose.every((v,i)=>v===camera.position.toArray()[i]),
      timestampRestored:renderer.backend.trackTimestamp,health:r.diagnostics().health,failure:r.diagnostics().postfxFailure??null};
    if(report.size[0]!==longEdge||report.size[1]!==longEdge*9/16||report.backend!=='webgpu'||report.effects.length!==5||
       !report.concurrentRejected||!report.sameGraph||!report.sameCanvas||!report.sameShadow||!report.poseUnchanged||
       report.canvasSize[0]!==640||report.canvasSize[1]!==360||report.nonblack<14000||max-min<10||report.health!=='ready'||report.failure)
       throw new Error('STILL_EXPORT_REGRESSION: '+JSON.stringify(report));
    reports.push(report);
  }
  const cloud=world.environment.rendering.volumetricClouds,shaft=world.environment.rendering.lightShafts;
  const oldCloud=cloud.density,oldShaft=shaft.density;
  let off;
  try{cloud.density=0;shaft.density=0;off=await decode((await r.captureStill(1920)).blob);}
  finally{cloud.density=oldCloud;shaft.density=oldShaft;}
  let changed=0;for(let i=0;i<pixelsOn.length;i+=4){
    if(Math.abs(pixelsOn[i]-off.pixels[i])+Math.abs(pixelsOn[i+1]-off.pixels[i+1])+Math.abs(pixelsOn[i+2]-off.pixels[i+2])>6)changed++;
  }
  if(changed<100)throw new Error('STILL_VOLUME_EFFECT_MISSING');
  await frame();
  return {reports,volumePixelCheck:{changed,total:pixelsOn.length/4},canvasCount:container.querySelectorAll('canvas').length};
 }finally{try{session?.scene.close();session?.world.dispose();}finally{container.remove();}}
}
