import * as THREE from 'three/webgpu';
import {RenderingSystem} from '../../../modules/world/runtime/systems/RenderingSystem.js';
import {prepareVisualChunks} from '../../../modules/world/generated/GeneratedVisualChunks.js';
import {readVisualChunkBytes} from '../../../modules/world/generated/VisualChunkSource.js';
import {VisualDecodeClient} from '../../../modules/world/generated/VisualDecodeClient.js';

const assert=(ok,msg)=>{if(!ok)throw Error(msg);};
window.runPaging=async()=>{
 const tiles=await fetch('/pages/index.json').then(r=>r.json());
 const scene=new THREE.Scene(),container=document.querySelector('main');
 const errors=[],rendering=new RenderingSystem({container,scene,rendererMode:'webgpu',rendererTiming:true,pixelRatioScale:1/devicePixelRatio,authoringStage:false,
   events:{emit:(name,data)=>{if(name.includes('error'))errors.push({name,data});}}});
 let stream,device,onError,group;
 const allocations=new Map(),samples=[],drawn=new Set();
 let frameResolve,frameReject;
 try{
   await rendering.init();const renderer=rendering.renderer;device=renderer.backend.device;
   const info=device.adapterInfo;
   assert(renderer.backend.isWebGPUBackend&&info.vendor==='nvidia'&&info.isFallbackAdapter===false,'HARDWARE_REQUIRED');
   onError=e=>errors.push(e.error.message);device.addEventListener('uncapturederror',onError);
   rendering.applyEnvironment({camera:{far:80,position:[0,14,12],target:[0,0,0]},rendering:{background:0x1b2638,fog:{color:0x1b2638,near:60,far:80}}});
   const spec={tiles,loadRadius:22,retainRadius:25,maxTiles:3,maxChunkBytes:4*1024*1024,maxResidentBytes:24*1024*1024,
     maxInputBytes:1024*1024,maxEncodedBytes:3*1024*1024,downloadConcurrency:2,decodeConcurrency:1,concurrency:2,
     requireIntegrity:true,decodeWorker:true,contentCache:false,maxFirstDrawsPerFrame:1,maxFirstDrawBytesPerFrame:2*1024*1024};
   const create=prepareVisualChunks(spec,'y-up',1,{
      async download(source,signal,options){return {format:'glb',data:await readVisualChunkBytes(source,{...options,signal})};},
      createDecoder({decodeConcurrency,decodeWorker,maxGeometryBytes}){
        const client=new VisualDecodeClient({concurrency:decodeConcurrency,useWorker:decodeWorker});
        return {decode:(source,signal)=>client.decode(source,signal,{coordinateSystem:'y-up',metersPerUnit:1,maxGeometryBytes}),prepare:()=>client.prepare(),status:()=>client.status(),dispose:()=>client.dispose()};
      }
   });
   stream=create(scene,(key,error)=>errors.push({id:key?.id,message:error?.message}),{renderer});
   group=scene.getObjectByName('GeneratedVisualChunks');
   group.addEventListener('childadded',({child})=>{
      assert(!allocations.has(child),'DUPLICATE_ATTACHMENT');const entry={name:child.name,disposed:0};allocations.set(child,entry);
      child.geometry.addEventListener('dispose',()=>entry.disposed++);
   });
   const originalDraw=renderer.backend._draw;
   assert(typeof originalDraw==='function','DRAW_PROBE_UNAVAILABLE');
   renderer.backend._draw=function(object,...args){const result=originalDraw.call(this,object,...args);if(object.object.parent===group)drawn.add(object.object.name);return result;};
   let maxReserved=0,maxEncoded=0,maxResident=0,maxDrawAdmission=0,maxFrameUpload=0;
   const check=s=>{
     assert(s.reservedBytes<=s.maxBytes&&s.resident+s.pending<=s.maxChunks,'RESIDENCY_BUDGET '+JSON.stringify(s));
     assert(s.pipeline.encodedBytes<=s.pipeline.maxEncodedBytes&&s.pipeline.downloading<=2&&s.pipeline.decoding<=1,'ENCODED_BUDGET');
     assert(s.presentation.lastFrame.admitted<=1,'DRAW_BUDGET');
     assert(s.presentation.lastFrame.estimatedUploadBytes<=2*1024*1024,'UPLOAD_BUDGET');
     assert(!s.faulted&&!s.pipeline.faulted&&!s.failed.length&&!errors.length,'STREAM_FAULT '+JSON.stringify({s,errors}));
     maxReserved=Math.max(maxReserved,s.reservedBytes);maxEncoded=Math.max(maxEncoded,s.pipeline.encodedBytes);maxResident=Math.max(maxResident,s.resident);
     maxDrawAdmission=Math.max(maxDrawAdmission,s.presentation.lastFrame.admitted);maxFrameUpload=Math.max(maxFrameUpload,s.presentation.lastFrame.estimatedUploadBytes);
   };
   let enabled=true;
   await renderer.setAnimationLoop(()=>{
      if(!frameResolve)return;
      const resolve=frameResolve,reject=frameReject;frameResolve=frameReject=null;
      try{
       drawn.clear();if(enabled)check(stream.update(rendering.camera.position,{camera:rendering.camera}));
       rendering.render(performance.now());
       const names=[...drawn].sort();
       device.queue.onSubmittedWorkDone().then(async()=>{await rendering.probe.timingPromise;
        const s=stream.status();check(s);const d=rendering.diagnostics();assert(d.health==='ready'&&!d.postfxFailure,'RENDER_FAULT');
        return {status:s,names,trackedBytes:d.trackedMemory.totalBytes,attributeBytes:d.trackedMemory.attributeBytes,indexBytes:d.trackedMemory.indexBytes};
       }).then(resolve,reject);
      }catch(error){reject(error);}
   });
   const frame=()=>new Promise((resolve,reject)=>{assert(!frameResolve,'FRAME_PENDING');frameResolve=resolve;frameReject=reject;});
   const pose=region=>{const x=region*100;rendering.camera.position.set(x,14,12);rendering.controls.target.set(x,0,0);rendering.controls.update();};
   const capture=async()=>{
      const blob=await new Promise(resolve=>renderer.domElement.toBlob(resolve));assert(blob,'CAPTURE_FAILED');
      const bitmap=await createImageBitmap(blob),c=new OffscreenCanvas(renderer.domElement.width,renderer.domElement.height),ctx=c.getContext('2d');
      ctx.drawImage(bitmap,0,0);bitmap.close();return ctx.getImageData(0,0,c.width,c.height).data;
   };
   pose(99);const empty=await frame();
   pose(7);const inflight=await frame();assert(inflight.status.pending>0,'NO_PENDING_CANCEL_FIXTURE');
   pose(0);let firstImage,repeatDiff=null;
   for(const [visit,region] of [0,1,2,3,4,5,6,7,0,7,0].entries()){
      pose(region);let result,frames=0;
      const expected=Array.from({length:3},(_,j)=>'page-'+region+'-'+j).sort();
      do{result=await frame();frames++;assert(frames<240,'SETTLE_TIMEOUT '+JSON.stringify(result.status));}
      while(!result.status.ready||result.status.presentation.awaitingFirstDraw||result.names.join()!==expected.join());
      assert(result.status.resident===3&&group.children.length===3,'RESIDENT_MISMATCH');
      assert([...allocations].every(([mesh,a])=>mesh.parent===group?a.disposed===0:a.disposed===1),'DISPOSAL_MISMATCH');
      if(region===0){const image=await capture();if(!firstImage){firstImage=image;let lo=255,hi=0;for(let i=0;i<image.length;i+=4){lo=Math.min(lo,image[i]);hi=Math.max(hi,image[i]);}assert(hi-lo>25,'BLANK_FRAME');}
       else{let max=0;for(let i=0;i<image.length;i++)if(i%4!==3)max=Math.max(max,Math.abs(image[i]-firstImage[i]));repeatDiff=Math.max(repeatDiff??0,max);assert(max<=1,'REVISIT_IMAGE_MISMATCH '+max);}}
      const record={visit,region,frames,resident:result.status.resident,reservedBytes:result.status.reservedBytes,trackedBytes:result.trackedBytes,attributeBytes:result.attributeBytes,indexBytes:result.indexBytes,drawn:result.names,firstDraws:result.status.presentation.firstDraws,loaded:result.status.loaded,evicted:result.status.evicted,canceled:result.status.canceled};
      samples.push(record);await window.pagingSample(record);
   }
   pose(99);let end=await frame();for(let i=0;i<3;i++)end=await frame();
   assert(end.status.resident===0&&end.status.pending===0&&end.status.reservedBytes===0&&end.status.pipeline.encodedBytes===0&&group.children.length===0&&end.names.length===0,'EVICTION_FAILED');
   assert([...allocations.values()].every(a=>a.disposed===1),'RELEASE_NOT_EXACTLY_ONCE');
   assert(end.status.canceled>0,'NO_CANCEL');assert(end.status.decoder.workerDecoded>0,'NO_WORKER_DECODE');
   const beforeClose=end.status;
   stream.dispose();enabled=false;const closed=await frame();
   assert(closed.status.closed&&closed.status.decoder.closed&&closed.status.reservedBytes===0&&!group.parent,'CLOSE_FAILED');
   return {adapter:{vendor:info.vendor,architecture:info.architecture,fallback:info.isFallbackAdapter},pages:tiles.length,samples,maxReserved,maxEncoded,maxResident,maxDrawAdmission,maxFrameUpload,repeatDiff,allocations:allocations.size,empty:{trackedBytes:empty.trackedBytes,attributeBytes:empty.attributeBytes,indexBytes:empty.indexBytes},end:{trackedBytes:end.trackedBytes,attributeBytes:end.attributeBytes,indexBytes:end.indexBytes},beforeClose,closed:closed.status};
 }finally{stream?.dispose();device?.removeEventListener('uncapturederror',onError);rendering.dispose();await rendering.disposal;}
};