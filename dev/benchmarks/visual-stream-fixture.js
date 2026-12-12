import * as THREE from 'three/webgpu';
import {prepareVisualChunks} from '../../modules/world/generated/GeneratedVisualChunks.js';

const MiB=1024*1024;
const n=12;
const positions=Array.from({length:n},(_,i)=>[(i%4-1.5)*2,(Math.floor(i/4)-1)*2,0]);
const percentile=(values,q)=>[...values].sort((a,b)=>a-b)[Math.ceil(values.length*q)-1]??null;
const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
window.runVisualStreamBenchmark=async(mode)=>{
  const adapter=await navigator.gpu.requestAdapter({powerPreference:'high-performance'});
  if(!adapter||adapter.info.vendor!=='nvidia'||adapter.info.isFallbackAdapter)throw Error('Native NVIDIA adapter required');
  const gpu={vendor:adapter.info.vendor,architecture:adapter.info.architecture,isFallbackAdapter:adapter.info.isFallbackAdapter};
  const renderer=new THREE.WebGPURenderer({antialias:false});
  renderer.setSize(960,640);renderer.setPixelRatio(1);
  document.body.append(renderer.domElement);
  await renderer.init();
  if(!renderer.backend.isWebGPUBackend)throw Error('WebGPU renderer required');
  const queue=renderer.backend.device.queue;
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(55,1.5,.1,100);
  scene.background=new THREE.Color(0x111111);
  camera.position.set(0,0,12);camera.lookAt(0,0,0);
  camera.coordinateSystem=renderer.coordinateSystem;camera.updateProjectionMatrix();camera.updateMatrixWorld();
  const errors=[];
  const tiles=positions.map(([x,y,z],i)=>({id:'tile-'+i,source:{url:'tile-'+i,bytes:1},bounds:{min:[x-.9,y-.9,z-.01],max:[x+.9,y+.9,z+.01]}}));
  const create=prepareVisualChunks({tiles,loadRadius:40,retainRadius:45,maxInputBytes:8,maxEncodedBytes:64,
    maxChunkBytes:4*MiB,maxResidentBytes:96*MiB,maxTiles:n,downloadConcurrency:4,decodeConcurrency:2,
    maxFirstDrawsPerFrame:4,maxFirstDrawBytesPerFrame:8*MiB,firstDrawTargetMs:mode==='adaptive'?8:null},'y-up',1,{
      download:async source=>({source,data:new Uint8Array([1])}),
      decode:({source})=>{const i=Number(source.url.split('-').at(-1));const g=new THREE.PlaneGeometry(1.8,1.8,128,128);g.translate(...positions[i]);return g;}
    });
  const stream=create(scene,(key,error)=>errors.push(String(error)),{renderer});
  try{
    // Separate decoding time from the measured first-draw workload.
    const startLoad=performance.now();
    while(stream.status().resident!==n){
      stream.update(camera.position,{camera});
      if(errors.length||performance.now()-startLoad>10000)throw Error('Decode failed: '+errors.join(';'));
      await nextFrame();
    }
    const decodedMs=performance.now()-startLoad;
    const ready=stream.status();
    const frames=[];let peakReserved=ready.reservedBytes;
    const begin=performance.now();
    while(stream.status().presentation.firstDraws<n){
      await nextFrame();
      const started=performance.now();
      const state=stream.update(camera.position,{camera});
      stream.render(camera,()=>renderer.render(scene,camera));
      const finished=stream.status();
      frames.push({cpuMs:performance.now()-started,admitted:state.presentation.lastFrame.admitted,nominalBytes:state.presentation.lastFrame.estimatedUploadBytes,firstDraws:finished.presentation.firstDraws,effectiveDraws:finished.presentation.budget.effectiveDraws,effectiveBytes:finished.presentation.budget.effectiveBytes});
      peakReserved=Math.max(peakReserved,finished.reservedBytes);
      if(errors.length||frames.length>100)throw Error('First draw failed: '+errors.join(';'));
    }
    const submitMs=performance.now()-begin;
    await queue.onSubmittedWorkDone();
    const completeMs=performance.now()-begin;
    // Read back a real render target after the last page is published.
    // Unlike a canvas PNG after presentation, this cannot pass on a cleared
    // drawing buffer. A non-background pixel assertion guards the hash.
    const target=new THREE.RenderTarget(384,256);
    let hash,nonBackground=0;
    try{
      renderer.setRenderTarget(target);
      renderer.render(scene,camera);
      const pixels=await renderer.readRenderTargetPixelsAsync(target,0,0,384,256);
      if(pixels.byteLength!==384*256*4)throw Error('Unexpected pixel format');
      for(let i=0;i<pixels.length;i+=4){
        if(pixels[i]!==pixels[0]||pixels[i+1]!==pixels[1]||pixels[i+2]!==pixels[2])nonBackground++;
      }
      if(nonBackground<1000)throw Error('Rendered image is empty');
      hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',pixels)),v=>v.toString(16).padStart(2,'0')).join('');
    }finally{renderer.setRenderTarget(null);target.dispose();}
    const final=stream.status();
    camera.position.z=100;camera.updateMatrixWorld();stream.update(camera.position,{camera});
    const released=stream.status();
    return {gpu,mode,decodedMs,submitMs,completeMs,frames:frames.length,frameCpuP95:percentile(frames.map(f=>f.cpuMs),.95),maxFrameCpuMs:Math.max(...frames.map(f=>f.cpuMs)),peakReserved,finalFirstDraws:final.presentation.firstDraws,finalResident:final.resident,afterEviction:released.reservedBytes,afterEvictionResident:released.resident,hash,nonBackground,trace:frames,errors};
  }finally{stream.dispose();renderer.dispose();renderer.domElement.remove();}
};
