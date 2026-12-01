import * as THREE from 'three';
import {createRenderer} from '../../../modules/rendering/createRenderer.js';
import {loadGeneratedWorldManifest} from '../../../modules/world/generated/GeneratedWorldLoader.js';
import {sharedVisualContentCache} from '../../../modules/world/generated/VisualContentCache.js';
import {createMistwoodSanctuary,createForestLayout} from '../../../modules/world/content/mistwoodSanctuary.js';

const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const ensure=(value,message)=>{if(!value)throw Error(message);};
const round=v=>Number(v.toFixed(3));
const stat=values=>{const sorted=values.slice().sort((a,b)=>a-b);return {samples:sorted.length,p50:round(sorted[Math.ceil(sorted.length*.5)-1]),p95:round(sorted[Math.ceil(sorted.length*.95)-1]),max:round(sorted.at(-1))};};
function setup(renderer,scene){
  renderer.setPixelRatio(1);renderer.setSize(1920,1080);renderer.domElement.style.width='960px';renderer.domElement.style.height='540px';
  document.body.appendChild(renderer.domElement);
  const camera=new THREE.PerspectiveCamera(55,16/9,.1,2500);
  scene.background=new THREE.Color(0xc1d3c8);return camera;
}
async function adapterInfo(){
  try{const adapter=await navigator.gpu?.requestAdapter();return adapter?{vendor:adapter.info.vendor,architecture:adapter.info.architecture,device:adapter.info.device,description:adapter.info.description}:null;}catch{return null;}
}
// Each leaf domain must be represented by exactly one ancestor or leaf.
const fixtureLeaves=Array.from({length:16},(_,i)=>'tile.'+Math.floor(i/4)+'.'+i%4);
const coversFixture=cut=>fixtureLeaves.every(leaf=>cut.filter(id=>leaf===id||leaf.startsWith(id+'.')).length===1);
export async function runTilesetBaseline({samples=3,faultInjection=false,gpuMeshletBytes=0}={}){
  ensure(document.visibilityState==='visible','VISIBLE_TAB_REQUIRED');
  const {renderer,info}=await createRenderer({mode:'webgpu',antialias:false}),scene=new THREE.Scene(),camera=setup(renderer,scene);
  ensure(renderer.backend?.isWebGPUBackend,'WEBGPU_REQUIRED');
  const results=[],originalFetch=globalThis.fetch,device=renderer.backend.device,gpuErrors=[];
  const onGpuError=event=>gpuErrors.push(event.error.message);
  device.addEventListener('uncapturederror',onGpuError);
  let calls=0,failTile=false;
  globalThis.fetch=(input,init)=>{
    const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
    if(/\/tile(?:-\d+)*\.glb(?:\?|$)/.test(url))calls++;
    // Only the selected leaf is injected with a failure; all other requests
    // use real HTTP GLB data, integrity checks, workers and GPU drawing.
    if(failTile&&/\/tile-0-0\.glb(?:\?|$)/.test(url))return Promise.resolve(new Response(null,{status:503}));
    return originalFetch(input,init);
  };
  try{
    for(let i=0;i<samples;i++){
      sharedVisualContentCache.clear();failTile=false;
      const manifestUrl=new URL('/.tmp/visual-tileset-fixture/manifest.json',location.href).href;
      const manifest=await (await originalFetch(manifestUrl)).json();
      if(gpuMeshletBytes)manifest.artifacts.visualTileset.gpuMeshletBytes=gpuMeshletBytes;
      const world=await loadGeneratedWorldManifest({data:new TextEncoder().encode(JSON.stringify(manifest)),format:'json',baseUrl:manifestUrl});
      scene.add(world.root);
      ensure(world.floor.visible&&world.floor.material.visible,'BASE_FALLBACK_MISSING');
      const errors=[],visuals=world.createVisualChunks(scene,(tile,error)=>errors.push({id:tile.id,message:error.message}),{renderer});
      const root=scene.getObjectByName('GeneratedVisualChunks');
      const report=[];
      async function transition(position,expected,{allowFailure=false}={}){
        camera.position.set(...position);camera.lookAt(0,0,0);camera.updateMatrixWorld();
        await frame();let last=await frame();
        const gaps=[],start=performance.now(),callsBefore=calls,errorsBefore=errors.length,progress=[];
        let frames=0,peakResident=0,peakPending=0,peakReserved=0,peakAdmitted=0,peakMeshletBytes=0,peakMeshletBatches=0;
        let state;
        while(true){
          state=visuals.update(camera.getWorldPosition(new THREE.Vector3()),{camera});
          const active=state.hierarchy.active;
          const visible=root.children.filter(m=>m.visible&&m.material.colorWrite);
          ensure(visible.length===active.length,'PUBLISHED_VISUAL_COUNT_MISMATCH');
          ensure(world.floor.visible&&world.floor.material.visible===(active.length===0),'BASE_VISUAL_REPLACEMENT_INVALID');
          ensure(!active.length||coversFixture(active),'COVERAGE_HOLE_OR_OVERLAP');
          ensure(active.length<=16&&state.reservedBytes<=state.maxBytes,'CUT_OR_RESIDENCY_BUDGET');
          ensure(root.children.filter(m=>m.visible&&!m.material.colorWrite).length<=2,'UPLOAD_ADMISSION_LIMIT');
          if(!progress.length||progress.at(-1).count!==active.length)progress.push({count:active.length,ms:round(performance.now()-start),visibleError:state.hierarchy.visibleError});
          const prior=state.presentation.firstDraws;
          visuals.render(camera,()=>renderer.render(scene,camera));
          await device.queue.onSubmittedWorkDone();
          const after=visuals.status();
          ensure(after.presentation.firstDraws-prior<=2,'FIRST_DRAW_LIMIT_EXCEEDED');
          if(gpuMeshletBytes){
            ensure(after.meshlets.extraBytes<=gpuMeshletBytes&&!after.meshlets.failures,'MESHLET_BUDGET_OR_ERROR');
            ensure(root.children.every(mesh=>!mesh.geometry.indirect),'SOURCE_GEOMETRY_NOT_RESTORED');
            peakMeshletBytes=Math.max(peakMeshletBytes,after.meshlets.extraBytes);
            peakMeshletBatches=Math.max(peakMeshletBatches,after.meshlets.batches);
          }
          peakResident=Math.max(peakResident,after.resident);peakPending=Math.max(peakPending,after.pending);
          peakReserved=Math.max(peakReserved,after.reservedBytes);peakAdmitted=Math.max(peakAdmitted,state.presentation.lastFrame.admitted);
          frames++;
          const settled=state.pending===0&&active.length===expected;
          if(settled&&(allowFailure
            ?state.failed.includes('tile.0.0')&&state.hierarchy.qualityPending&&active.includes('tile.0')
            :!state.hierarchy.qualityPending&&state.resident===expected))break;
          if(performance.now()-start>20000||gpuErrors.length||(!allowFailure&&errors.length!==errorsBefore))
            throw Error('TILESET_TRANSITION_FAILED '+JSON.stringify({state,errors,gpuErrors}));
          const now=await frame();gaps.push(Math.max(0,now-last));last=now;
        }
        const durationMs=round(performance.now()-start);
        let pixelComparison=null;
        if(gpuMeshletBytes){
          // Admissions are deliberately spread over idle frames. Once
          // published, compare native and meshlet paths on the same cut.
          for(let j=0;j<16;j++){
            state=visuals.update(camera.getWorldPosition(new THREE.Vector3()),{camera});
            visuals.render(camera,()=>renderer.render(scene,camera));
            await device.queue.onSubmittedWorkDone();
          }
          const capture=async()=>{
            const blob=await new Promise(resolve=>renderer.domElement.toBlob(resolve));
            ensure(blob,'TILESET_CAPTURE_FAILED');
            const bitmap=await createImageBitmap(blob),canvas=new OffscreenCanvas(bitmap.width,bitmap.height),ctx=canvas.getContext('2d');
            ctx.drawImage(bitmap,0,0);bitmap.close();
            return ctx.getImageData(0,0,canvas.width,canvas.height).data;
          };
          renderer.render(scene,camera);await device.queue.onSubmittedWorkDone();const native=await capture();
          visuals.render(camera,()=>renderer.render(scene,camera));await device.queue.onSubmittedWorkDone();const optimized=await capture();
          let maxDifference=0,changedPixels=0;
          for(let i=0;i<native.length;i+=4){
            const d=Math.max(Math.abs(native[i]-optimized[i]),Math.abs(native[i+1]-optimized[i+1]),Math.abs(native[i+2]-optimized[i+2]));
            maxDifference=Math.max(maxDifference,d);if(d>2)changedPixels++;
          }
          pixelComparison={totalPixels:native.length/4,changedPixels,maxDifference};
          ensure(changedPixels===0,'TILESET_MESHLET_PIXEL_MISMATCH '+JSON.stringify(pixelComparison));
          peakMeshletBytes=Math.max(peakMeshletBytes,state.meshlets.extraBytes);
          peakMeshletBatches=Math.max(peakMeshletBatches,state.meshlets.batches);
          ensure(!state.meshlets.failures&&state.meshlets.extraBytes<=gpuMeshletBytes,'MESHLET_BUDGET_OR_ERROR');
        }
        report.push({expected,frames,durationMs,requests:calls-callsBefore,peakResident,peakPending,peakReserved,peakAdmitted,
          maxFrameGapMs:round(Math.max(0,...gaps)),active:state.hierarchy.active,progress,failed:state.failed,
          visibleError:state.hierarchy.visibleError,qualityPending:state.hierarchy.qualityPending,peakMeshletBytes,peakMeshletBatches,pixelComparison,meshlets:visuals.status().meshlets,cache:state.contentCache,decoder:state.decoder});
      }
      try{
        await transition([0,90,1100],1);
        failTile=faultInjection;
        await transition([0,115,.1],faultInjection?13:16,{allowFailure:faultInjection});
        ensure(report[1].progress.some(p=>p.count===4),'PROGRESSIVE_INTERMEDIATE_MISSING');
        await transition([0,90,1100],1);
        ensure(report[0].requests===1&&report[1].requests===20&&report[2].requests===0,'CACHE_OR_LAZY_REQUEST_MISMATCH');
        if(faultInjection){
          failTile=false;await transition([0,115,.1],16);
          ensure(report[3].requests===1&&!report[3].failed.length,'FAILED_BRANCH_RECOVERY_MISMATCH');
          await transition([0,90,1100],1);
        }
        visuals.dispose();const closed=visuals.status();
        ensure(closed.resident===0&&closed.reservedBytes===0&&closed.decoder.workers===0&&world.floor.material.visible,'TILESET_RELEASE_INCOMPLETE');
        if(gpuMeshletBytes){
          ensure(report[1].peakMeshletBatches>0,'NO_PUBLISHED_MESHLETS');
          ensure(closed.meshlets.extraBytes===0&&closed.meshlets.batches===0,'MESHLET_RELEASE_INCOMPLETE');
        }
        ensure(!gpuErrors.length,'GPU_ERROR');
        results.push({transitions:report,released:true,errors});
      }finally{visuals.dispose();world.dispose();scene.clear();}
    }
    const records=await (await originalFetch('/.tmp/visual-tileset-fixture/fixture.json')).json();
    return {schema:'agentscape.explicit-tileset-browser-baseline',version:2,generatedAt:new Date().toISOString(),
      environment:{userAgent:navigator.userAgent,renderer:info,adapter:await adapterInfo(),width:1920,height:1080},
      fixture:{tiles:records.length,triangles:records.reduce((n,r)=>n+r.triangles,0),encodedBytes:records.reduce((n,r)=>n+r.bytes,0),samples,faultInjection,gpuMeshletBytes},
      scope:'Actual HTTP GLB, workers, integrity, WebGPU first-draw and queue completion, progressive complete REPLACE cuts; optional one-leaf HTTP 503 injection, cache recovery and release. Logical leaf-domain coverage is not proof of watertight source geometry.',
      gpuErrors,results};
  }finally{device.removeEventListener('uncapturederror',onGpuError);globalThis.fetch=originalFetch;sharedVisualContentCache.clear();await renderer.dispose();renderer.domElement.remove();}
}

export async function runForestBaseline({samples=3,frames=180}={}){
  ensure(document.visibilityState==='visible','VISIBLE_TAB_REQUIRED');
  const {renderer,info}=await createRenderer({mode:'webgpu',antialias:false}),scene=new THREE.Scene(),camera=setup(renderer,scene);
  const results={eager:[],streamed:[]},layout=createForestLayout();
  const plants=layout.cells.reduce((sum,cell)=>sum+layout.plants(cell).length,0);
  try{
    for(let i=-1;i<samples;i++)for(const mode of i%2===0?['eager','streamed']:['streamed','eager']){
      const start=performance.now(),world=createMistwoodSanctuary({streaming:mode==='streamed'}),creationMs=performance.now()-start;
      scene.add(world.root);scene.background=new THREE.Color(world.rendering.background);scene.fog=new THREE.Fog(world.rendering.fog.color,world.rendering.fog.near,world.rendering.fog.far);
      const initial=world.visualPartition.status(),updateTimes=[],submitTimes=[],frameGaps=[],drawCalls=[],triangles=[];
      let peakResident=0,peakBytes=0;
      function pose(t){
        const x=42*Math.sin(t*Math.PI*2),z=42*Math.cos(t*Math.PI*2);
        camera.position.set(x,world.terrain.heightAt(x,z)+5+3*Math.sin(t*Math.PI)**2,z);camera.lookAt(0,3,-10);camera.updateMatrixWorld();
      }
      try{
        pose(0);world.updateVisualResidency(camera,{complete:true});renderer.render(scene,camera);
        for(let j=0;j<12;j++){await frame();renderer.render(scene,camera);}
        let last=await frame();
        for(let j=0;j<frames;j++){
          const now=await frame();frameGaps.push(Math.max(0,now-last));last=now;
          pose(j/(frames-1));
          const begin=performance.now(),state=world.updateVisualResidency(camera);updateTimes.push(performance.now()-begin);
          const draw=performance.now();renderer.render(scene,camera);submitTimes.push(performance.now()-draw);
          const render=renderer.info.render;
          drawCalls.push(render.drawCalls??render.calls??0);triangles.push(render.triangles??0);
          peakResident=Math.max(peakResident,state.resident);peakBytes=Math.max(peakBytes,state.reservedBytes);
          ensure(state.resident<=state.maxChunks&&state.reservedBytes<=state.maxBytes&&!state.failed.length,'FOREST_BUDGET_EXCEEDED');
        }
        const final=world.visualPartition.status(),t=performance.now();world.dispose();const disposalMs=performance.now()-t,closed=world.visualPartition.status();
        ensure(closed.resident===0&&closed.reservedBytes===0,'FOREST_RELEASE_INCOMPLETE');
        if(i>=0)results[mode].push({creationMs:round(creationMs),initialResident:initial.resident,peakResident,peakBytes,
          updateMs:stat(updateTimes),submitMs:stat(submitTimes),frameGapMs:stat(frameGaps),drawCalls:stat(drawCalls),triangles:stat(triangles),
          loaded:final.loaded,evicted:final.evicted,disposalMs:round(disposalMs),released:true});
      }finally{world.dispose();scene.clear();}
    }
    return {schema:'agentscape.mistwood-browser-baseline',version:1,generatedAt:new Date().toISOString(),
      environment:{userAgent:navigator.userAgent,renderer:info,adapter:await adapterInfo(),width:1920,height:1080},
      fixture:{seed:2718,span:144,terrainChunks:144,trees:layout.trees.length,plantCandidates:layout.cells.length*720,actualPlants:plants,samples,frames},
      scope:'Actual visible PC2 WebGPU, same deterministic camera path, one warmup per variant, 180 frames each. rAF gaps measure observed presentation cadence, CPU update and render submission are not GPU fence timing. Instance bytes exclude persistent tree, terrain, shared geometry and driver overhead.',
      results};
  }finally{renderer.dispose();renderer.domElement.remove();}
}
