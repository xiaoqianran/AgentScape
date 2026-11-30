import * as THREE from 'three';
import {createRenderer} from '../../../modules/rendering/createRenderer.js';
import {loadGeneratedWorldManifest} from '../../../modules/world/generated/GeneratedWorldLoader.js';

const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const ensure=(value,message)=>{if(!value)throw Error(message);};
const round=v=>Number(v.toFixed(3));
export async function runVisualPipelineBaseline({manifestUrl='/.tmp/visual-pipeline-fixture/manifest.json',mode='webgpu',samples=3}={}){
  ensure(document.visibilityState==='visible','VISIBLE_TAB_REQUIRED');
  const url=new URL(manifestUrl,location.href),manifest=await (await fetch(url)).json();
  const {renderer,info}=await createRenderer({mode,antialias:false});
  renderer.setPixelRatio(1);renderer.setSize(960,540);
  document.body.appendChild(renderer.domElement);
  const reports={burst:[],bounded:[]};
  try{
    for(let sample=-1;sample<samples;sample++)for(const name of sample%2?['bounded','burst']:['burst','bounded']){
      const spec=structuredClone(manifest);
      spec.artifacts.visualChunks.maxFirstDrawsPerFrame=name==='burst'?16:2;
      const world=await loadGeneratedWorldManifest({baseUrl:url.href,data:new TextEncoder().encode(JSON.stringify(spec)),format:'json'});
      const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(55,960/540,.1,200);
      camera.position.set(0,38,35);camera.lookAt(0,80,80);
      const errors=[],visuals=world.createVisualChunks(scene,(tile,error)=>errors.push({id:tile.id,message:error.message}),{renderer});
      scene.add(world.root);
      const update=()=>visuals.update(camera.getWorldPosition(new THREE.Vector3()),{camera});
      try{
        renderer.render(scene,camera);
        const started=performance.now();
        let state=update(),frames=0;
        while(state.resident<spec.artifacts.visualChunks.tiles.length){
          if(performance.now()-started>15000||errors.length)throw Error('FIXTURE_LOAD_FAILED '+JSON.stringify({state,errors}));
          await frame();state=update();frames++;
        }
        const loadMs=performance.now()-started;
        ensure(state.presentation.firstDraws===0,'OFFSCREEN_MESH_WAS_DRAWN');
        const before=state.pipeline;
        camera.lookAt(0,0,0);
        const drawFrames=[];
        for(let i=0;i<30;i++){
          await frame();
          const prior=visuals.status().presentation.firstDraws;
          const active=update(),start=performance.now();
          renderer.render(scene,camera);
          const submitMs=performance.now()-start,after=visuals.status();
          drawFrames.push({admitted:active.presentation.lastFrame.admitted,estimatedUploadBytes:active.presentation.lastFrame.estimatedUploadBytes,
            firstDraws:after.presentation.firstDraws-prior,submitMs:round(submitMs)});
          ensure(drawFrames.at(-1).firstDraws<=spec.artifacts.visualChunks.maxFirstDrawsPerFrame,'FIRST_DRAW_LIMIT_EXCEEDED');
          if(!after.presentation.awaitingFirstDraw)break;
        }
        const final=visuals.status();
        ensure(final.presentation.firstDraws===12&&final.presentation.awaitingFirstDraw===0,'DRAW_INCOMPLETE '+JSON.stringify(final.presentation));
        ensure(!errors.length,'UNEXPECTED_LOAD_FAILURE');
        const report={loadMs:round(loadMs),loadFrames:frames,drawFrames,peakFirstDraws:Math.max(...drawFrames.map(f=>f.firstDraws)),
          peakEstimatedUploadBytes:Math.max(...drawFrames.map(f=>f.estimatedUploadBytes)),maxRenderSubmitMs:Math.max(...drawFrames.map(f=>f.submitMs)),
          pipeline:{peakDownloading:before.peakDownloading,peakDecoding:before.peakDecoding,peakEncodedBytes:before.peakEncodedBytes,
            maxEncodedBytes:before.maxEncodedBytes,downloaded:before.downloaded,decoded:before.decoded},reservedBytes:final.reservedBytes};
        visuals.dispose();
        ensure(visuals.status().resident===0&&visuals.status().reservedBytes===0&&visuals.status().pipeline.encodedBytes===0,'RELEASE_INCOMPLETE');
        if(sample>=0)reports[name].push({...report,released:true});
      }finally{visuals.dispose();world.dispose();scene.clear();}
    }
  }finally{renderer.dispose();renderer.domElement.remove();}
  return {schema:'agentscape.visual-pipeline-browser-baseline',version:1,generatedAt:new Date().toISOString(),
    environment:{userAgent:navigator.userAgent,renderer:info},fixture:{tiles:12,trianglesPerTile:32768,totalTriangles:393216,samples,
      encodedBytes:manifest.artifacts.visualChunks.tiles.reduce((n,t)=>n+t.bytes,0)},
    scope:'Visible Chromium tab; real same-origin HTTP GLB reads, static geometry decode, actual Three renderer first-draw callbacks. Predecode all tiles offscreen before turning camera; one warmup per variant, then alternating first draw burst vs bounded admission. CPU render submission time is not GPU completion time.',
    reports};
}
