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
export async function runTilesetBaseline({samples=3}={}){
  ensure(document.visibilityState==='visible','VISIBLE_TAB_REQUIRED');
  const {renderer,info}=await createRenderer({mode:'webgpu',antialias:false}),scene=new THREE.Scene(),camera=setup(renderer,scene);
  const results=[],originalFetch=globalThis.fetch;
  let calls=0;
  globalThis.fetch=(input,init)=>{
    const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
    if(/\/tile(?:-\d+)*\.glb(?:\?|$)/.test(url))calls++;
    return originalFetch(input,init);
  };
  try{
    for(let i=0;i<samples;i++){
      sharedVisualContentCache.clear();
      const world=await loadGeneratedWorldManifest(new URL('/.tmp/visual-tileset-fixture/manifest.json',location.href).href);
      scene.add(world.root);
      ensure(world.floor.visible&&world.floor.material.visible,'BASE_FALLBACK_MISSING');
      const errors=[],visuals=world.createVisualChunks(scene,(tile,error)=>errors.push({id:tile.id,message:error.message}),{renderer});
      const root=scene.getObjectByName('GeneratedVisualChunks');
      const report=[];
      async function transition(position,expected,oldCount){
        camera.position.set(...position);camera.lookAt(0,0,0);camera.updateMatrixWorld();
        await frame();let last=await frame();
        const gaps=[],start=performance.now(),callsBefore=calls;
        let frames=0,peakResident=0,peakPending=0,peakReserved=0,peakAdmitted=0;
        let state;
        while(true){
          state=visuals.update(camera.getWorldPosition(new THREE.Vector3()),{camera});
          const active=state.hierarchy.active;
          const visible=root.children.filter(m=>m.visible&&m.material.colorWrite);
          ensure(visible.length===active.length,'PUBLISHED_VISUAL_COUNT_MISMATCH');
          ensure(world.floor.visible&&world.floor.material.visible===(active.length===0),'BASE_VISUAL_REPLACEMENT_INVALID');
          ensure(active.length===oldCount||active.length===expected,'UNEXPECTED_TEST_CUT '+JSON.stringify({active,candidate:state.hierarchy.candidate,oldCount,expected}));
          ensure(root.children.filter(m=>m.visible&&!m.material.colorWrite).length<=2,'UPLOAD_ADMISSION_LIMIT');
          const prior=state.presentation.firstDraws;
          renderer.render(scene,camera);
          const after=visuals.status();
          ensure(after.presentation.firstDraws-prior<=2,'FIRST_DRAW_LIMIT_EXCEEDED');
          peakResident=Math.max(peakResident,after.resident);peakPending=Math.max(peakPending,after.pending);
          peakReserved=Math.max(peakReserved,after.reservedBytes);peakAdmitted=Math.max(peakAdmitted,state.presentation.lastFrame.admitted);
          frames++;
          if(active.length===expected&&state.hierarchy.candidate.length===expected&&state.pending===0&&state.resident===expected)break;
          if(performance.now()-start>20000||errors.length)throw Error('TILESET_TRANSITION_FAILED '+JSON.stringify({state,errors}));
          const now=await frame();gaps.push(Math.max(0,now-last));last=now;
        }
        report.push({expected,frames,durationMs:round(performance.now()-start),requests:calls-callsBefore,peakResident,peakPending,peakReserved,peakAdmitted,
          maxFrameGapMs:round(Math.max(0,...gaps)),active:state.hierarchy.active,cache:state.contentCache,decoder:state.decoder});
      }
      try{
        await transition([0,90,1100],1,0);
        await transition([0,115,.1],16,1);
        await transition([0,90,1100],1,16);
        ensure(report[0].requests===1&&report[1].requests===16&&report[2].requests===0,'CACHE_OR_LAZY_REQUEST_MISMATCH');
        visuals.dispose();const closed=visuals.status();
        ensure(closed.resident===0&&closed.reservedBytes===0&&closed.decoder.workers===0&&world.floor.material.visible,'TILESET_RELEASE_INCOMPLETE');
        results.push({transitions:report,released:true});
      }finally{visuals.dispose();world.dispose();scene.clear();}
    }
    const records=await (await originalFetch('/.tmp/visual-tileset-fixture/fixture.json')).json();
    return {schema:'agentscape.explicit-tileset-browser-baseline',version:1,generatedAt:new Date().toISOString(),
      environment:{userAgent:navigator.userAgent,renderer:info,adapter:await adapterInfo(),width:1920,height:1080},
      fixture:{tiles:records.length,triangles:records.reduce((n,r)=>n+r.triangles,0),encodedBytes:records.reduce((n,r)=>n+r.bytes,0),samples},
      scope:'Actual HTTP GLB, WebGPU first-draw callbacks and atomic complete REPLACE cuts; base proxy presentation replaced by explicit full-cover option only after publication. Timing includes worker and cache. Not actual GPU fence or CDN.',
      results};
  }finally{globalThis.fetch=originalFetch;sharedVisualContentCache.clear();renderer.dispose();renderer.domElement.remove();}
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
