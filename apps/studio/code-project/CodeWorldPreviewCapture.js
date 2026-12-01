import {worldPreviewStore,WORLD_PREVIEW_MAX_BYTES} from '../persistence/WorldPreviewStore.js';

function waitForFrame(ready,signal,timeoutMs=2000){
  return new Promise((resolve,reject)=>{
    let frame,timer,settled=false;
    const done=(error)=>{
      if(settled)return;settled=true;
      if(frame!=null)cancelAnimationFrame(frame);clearTimeout(timer);
      signal.removeEventListener('abort',abort);
      document.removeEventListener('visibilitychange',resetDeadline);
      error?reject(error):resolve();
    };
    const abort=()=>done(new Error('WORLD_PREVIEW_CANCELLED'));
    const poll=()=>{
      if(signal.aborted){abort();return;}
      try{if(ready()){done();return;}}catch(error){done(error);return;}
      frame=requestAnimationFrame(poll);
    };
    if(signal.aborted){abort();return;}
    signal.addEventListener('abort',abort,{once:true});
    function resetDeadline(){
      clearTimeout(timer);
      if(document.visibilityState!=='hidden')timer=setTimeout(()=>done(new Error('WORLD_PREVIEW_FRAME_TIMEOUT')),timeoutMs);
    }
    document.addEventListener('visibilitychange',resetDeadline);
    resetDeadline();
    frame=requestAnimationFrame(poll);
  });
}

/** Copy the actual native WebGL frame synchronously before the drawing buffer
 * is cleared by compositing. No new renderer, context, simulation step or
 * camera changes. Unsupported renderer types deliberately keep their old cover.
 */
export async function captureCodeWorldFrame(session,{signal,isCurrent}){
  const renderer=session?.scene?.native?.renderer,canvas=renderer?.domElement;
  if(!renderer?.isWebGLRenderer||!canvas||typeof document==='undefined'||
    typeof requestAnimationFrame!=='function')throw new Error('WORLD_PREVIEW_RENDERER_UNSUPPORTED');
  const ready=()=>{
    if(!isCurrent()||session.world.faultCode)throw new Error('WORLD_PREVIEW_STALE');
    return !session.world.writesFrozen&&!session.world.restoring&&!session.world.mutationOwner&&
      document.visibilityState!=='hidden'&&canvas.isConnected&&canvas.clientWidth>0&&canvas.clientHeight>0&&
      canvas.width>=128&&canvas.height>=72&&(session.playback?.status().frames||0)>0;
  };
  await waitForFrame(ready,signal);
  if(!ready()||renderer.getContext?.()?.isContextLost?.())throw new Error('WORLD_PREVIEW_FRAME_UNAVAILABLE');
  // Center crop, never upscale a small backing buffer.
  const width=Math.min(1280,canvas.width,Math.floor(canvas.height*16/9)),height=Math.round(width*9/16);
  if(width<128||height<72)throw new Error('WORLD_PREVIEW_FRAME_UNAVAILABLE');
  const target=document.createElement('canvas');target.width=width;target.height=height;
  try{
    const context=target.getContext('2d');
    if(!context)throw new Error('WORLD_PREVIEW_CANVAS_UNAVAILABLE');
    const sourceWidth=Math.min(canvas.width,canvas.height*16/9),sourceHeight=sourceWidth*9/16;
    session.renderCurrent();
    context.drawImage(canvas,(canvas.width-sourceWidth)/2,(canvas.height-sourceHeight)/2,sourceWidth,sourceHeight,0,0,width,height);
    // Reject an empty transparent readback. Sampling a small CPU canvas keeps
    // the validation bounded and accepts intentional dark or monochrome art.
    const sample=document.createElement('canvas');sample.width=8;sample.height=8;
    const sampleContext=sample.getContext('2d',{willReadFrequently:true});
    if(!sampleContext)throw new Error('WORLD_PREVIEW_CANVAS_UNAVAILABLE');
    sampleContext.drawImage(target,0,0,8,8);
    const pixels=sampleContext.getImageData(0,0,8,8).data;
    if(!pixels.some((value,index)=>index%4===3&&value>0))throw new Error('WORLD_PREVIEW_EMPTY_FRAME');
    const blob=await new Promise((resolve,reject)=>{
      let settled=false;
      const finish=(error,value)=>{
        if(settled)return;settled=true;clearTimeout(timer);signal.removeEventListener('abort',abort);
        error?reject(error):resolve(value);
      };
      const abort=()=>finish(new Error('WORLD_PREVIEW_CANCELLED'));
      const timer=setTimeout(()=>finish(new Error('WORLD_PREVIEW_ENCODE_TIMEOUT')),5000);
      signal.addEventListener('abort',abort,{once:true});
      if(signal.aborted){abort();return;}
      try{target.toBlob(value=>value?finish(null,value):finish(new Error('WORLD_PREVIEW_ENCODE_FAILED')),'image/webp',0.82);}
      catch(error){finish(error);}
    });
    if(signal.aborted||!isCurrent()||blob.size>WORLD_PREVIEW_MAX_BYTES)throw new Error('WORLD_PREVIEW_STALE_OR_TOO_LARGE');
    return {blob,width,height};
  }finally{target.width=0;target.height=0;}
}

/** One capture owner per Studio project controller. Failed captures are
 * non-authoritative and never delete the last good preview. */
export class CodeWorldPreviewCapture {
  constructor({store=worldPreviewStore,capture=captureCodeWorldFrame,now=()=>Date.now()}={}){
    this.store=store;this.capture=capture;this.now=now;this.controller=null;
  }
  cancel(){this.controller?.abort();this.controller=null;}
  schedule({session,id,version,isCurrent,readVersion}){
    this.cancel();
    if(!Number.isSafeInteger(version)||version<1)return Promise.resolve(false);
    const controller=new AbortController(),capturedAt=this.now();this.controller=controller;
    const current=()=>!controller.signal.aborted&&isCurrent();
    return (async()=>{
      try{
        const image=await this.capture(session,{signal:controller.signal,isCurrent:current});
        if(!current()||await readVersion()!==version||!current())return false;
        return await this.store.put({id,version,capturedAt,...image},{isCurrent:current});
      }catch{return false;}
      finally{if(this.controller===controller)this.controller=null;}
    })();
  }
}
