import * as THREE from 'three';
import {createRenderer} from '../../../modules/rendering/createRenderer.js';
import {loadGeneratedWorld} from '../../../modules/world/generated/GeneratedWorldLoader.js';
import {sharedVisualContentCache} from '../../../modules/world/generated/VisualContentCache.js';
import {VisualDecodeClient} from '../../../modules/world/generated/VisualDecodeClient.js';
const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const ensure=(ok,msg)=>{if(!ok)throw Error(msg);};
const round=v=>Number(v.toFixed(3));
const stats=values=>{const s=values.slice().sort((a,b)=>a-b);return {samples:s.length,p50:round(s[Math.ceil(s.length*.5)-1]),p95:round(s[Math.ceil(s.length*.95)-1]),max:round(s.at(-1))};};
export async function runVisualDecodeCacheBaseline({samples=5,manifestUrl='/.tmp/visual-pipeline-fixture/manifest.json'}={}){
  ensure(document.visibilityState==='visible','VISIBLE_TAB_REQUIRED');
  const baseUrl=new URL(manifestUrl,location.href),manifest=await (await fetch(baseUrl)).json(),spec=manifest.artifacts.visualChunks;
  const base={format:'glb',data:new Uint8Array(await (await fetch(new URL(manifest.artifacts.environment.path,baseUrl))).arrayBuffer())};
  const originalFetch=globalThis.fetch;
  let detailRequests=0;
  globalThis.fetch=(input,init)=>{
    const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
    if(/\/tile-\d+\.glb(?:\?|$)/.test(url))detailRequests++;
    return originalFetch(input,init);
  };
  let renderer,info;
  const results={local:[],worker:[]},cacheRuns=[];
  const totalBytes=spec.tiles.reduce((n,t)=>n+t.bytes,0);
  async function sample({decodeWorker,contentCache,mirror=''}){
    const world=await loadGeneratedWorld({mesh:base,visualChunks:{...spec,decodeWorker,contentCache,tiles:spec.tiles.map(tile=>({
      ...tile,source:{url:new URL(tile.path+mirror,baseUrl).href,format:'glb',bytes:tile.bytes,sha256:tile.sha256}
    }))}});
    const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(55,960/540,.1,200),errors=[];
    camera.position.set(0,38,35);camera.lookAt(0,80,80);
    scene.add(world.root);
    const visuals=world.createVisualChunks(scene,(tile,error)=>errors.push({id:tile.id,message:error.message}),{renderer});
    const update=()=>visuals.update(camera.getWorldPosition(new THREE.Vector3()),{camera});
    try{
      renderer.render(scene,camera);
      await frame();let last=await frame();
      const gaps=[],longTasks=[],observer=PerformanceObserver.supportedEntryTypes.includes('longtask')?new PerformanceObserver(list=>longTasks.push(...list.getEntries())):null;
      observer?.observe({type:'longtask'});
      const requestStart=detailRequests,started=performance.now();
      let state=update();
      try{
        while(state.resident<spec.tiles.length){
          if(performance.now()-started>20000||errors.length)throw Error('VISUAL_FIXTURE_FAILED '+JSON.stringify({errors,state}));
          const now=await frame();gaps.push(Math.max(0,now-last));last=now;
          state=update();
        }
        const loadMs=performance.now()-started,ended=performance.now();
        await frame();await new Promise(resolve=>setTimeout(resolve,0));
        longTasks.push(...(observer?.takeRecords()||[]));
        const blocking=longTasks.filter(e=>e.startTime>=started&&e.startTime<ended);
        const decoder=state.decoder,pipeline=state.pipeline,content=state.contentCache;
        ensure(decoder.mode===(decodeWorker?'worker':'local')&&decoder.workerDecoded+decoder.localDecoded===spec.tiles.length,'DECODER_MODE_INVALID');
        ensure(state.presentation.firstDraws===0,'OFFSCREEN_DRAW');
        camera.lookAt(0,0,0);
        let drawFrames=0;
        while(visuals.status().presentation.awaitingFirstDraw){
          await frame();const before=visuals.status().presentation.firstDraws;
          update();renderer.render(scene,camera);drawFrames++;
          ensure(visuals.status().presentation.firstDraws-before<=2,'FIRST_DRAW_LIMIT');
          ensure(drawFrames<=30,'DRAW_INCOMPLETE');
        }
        const result={loadMs:round(loadMs),maxFrameGapMs:round(Math.max(0,...gaps)),longTasks:blocking.length,
          longTaskMs:round(blocking.reduce((n,e)=>n+e.duration,0)),detailRequests:detailRequests-requestStart,drawFrames,
          decoder,pipeline:{peakDownloading:pipeline.peakDownloading,peakDecoding:pipeline.peakDecoding,peakEncodedBytes:pipeline.peakEncodedBytes},...(content?{contentCache:content}:{})};
        visuals.dispose();
        const closed=visuals.status();
        ensure(closed.reservedBytes===0&&closed.pipeline.encodedBytes===0&&closed.decoder.workers===0&&closed.decoder.busy===0,'RELEASE_INCOMPLETE');
        return {...result,released:true};
      }finally{observer?.disconnect();}
    }finally{visuals.dispose();world.dispose();scene.clear();}
  }
  try{
    ({renderer,info}=await createRenderer({mode:'webgpu',antialias:false}));
    renderer.setPixelRatio(1);renderer.setSize(960,540);document.body.appendChild(renderer.domElement);
    for(let i=-1;i<samples;i++)for(const name of i%2?['worker','local']:['local','worker']){
      const value=await sample({decodeWorker:name==='worker',contentCache:false});
      if(i>=0)results[name].push(value);
    }
    sharedVisualContentCache.clear();
    const cold=await sample({decodeWorker:true,contentCache:true,mirror:'?content=first'});
    const warm=await sample({decodeWorker:true,contentCache:true,mirror:'?content=mirror'});
    ensure(cold.detailRequests===spec.tiles.length&&warm.detailRequests===0,'CONTENT_CACHE_DID_NOT_REUSE');
    ensure(warm.contentCache.hits-cold.contentCache.hits===spec.tiles.length,'CONTENT_CACHE_HIT_COUNT_INVALID');
    ensure(warm.contentCache.avoidedNetworkBytes-cold.contentCache.avoidedNetworkBytes===totalBytes,'CONTENT_CACHE_BYTES_INVALID');
    cacheRuns.push(cold,warm);
    // Real meshopt and PLY worker requests, including a cancellation that
    // terminates the active producer and allows an independent retry.
    const meshopt=new Uint8Array(await (await originalFetch('/tests/fixtures/meshopt-triangle.glb')).arrayBuffer());
    const ply=new TextEncoder().encode('ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n0 0 0\n1 0 0\n0 0 1\n3 0 1 2\n');
    const client=new VisualDecodeClient(),options={coordinateSystem:'y-up',metersPerUnit:1,maxGeometryBytes:4096};
    let canceled=false,verified=[];
    try{
      const abort=new AbortController(),pending=client.decode({format:'glb',data:meshopt.slice()},abort.signal,options);
      abort.abort();
      try{await pending;}catch(error){canceled=error.name==='AbortError';}
      ensure(canceled&&client.status().workers===0,'WORKER_CANCEL_FAILED');
      for(const [format,data] of [['glb',meshopt],['ply',ply]]){
        const geometry=await client.decode({format,data:data.slice()},undefined,options);
        try{ensure(geometry.attributes.position.count===3,'GEOMETRY_INVALID');verified.push(format);}finally{geometry.dispose();}
      }
    }finally{client.dispose();}
    const summary=Object.fromEntries(Object.entries(results).map(([name,values])=>[name,{
      loadMs:stats(values.map(v=>v.loadMs)),maxFrameGapMs:stats(values.map(v=>v.maxFrameGapMs)),longTasks:values.reduce((n,v)=>n+v.longTasks,0),
      workerDecoded:values.reduce((n,v)=>n+v.decoder.workerDecoded,0),localDecoded:values.reduce((n,v)=>n+v.decoder.localDecoded,0)
    }]));
    return {schema:'agentscape.visual-decode-cache-browser-baseline',version:1,generatedAt:new Date().toISOString(),
      environment:{userAgent:navigator.userAgent,renderer:info},fixture:{tiles:spec.tiles.length,triangles:spec.tiles.length*32768,encodedBytes:totalBytes,samples},
      scope:'Actual same-origin HTTP GLB, visible browser, offscreen preload and actual WebGPU first draws. One warmup per variant. Frame gaps are event-loop responsiveness during decode, not GPU execution; cache disabled for decoder comparison. Cold/warm separate worlds use distinct URL query strings with identical SHA-256.',
      summary,results,cacheRuns,workerSmoke:{canceled,verified,closed:client.status()}};
  }finally{globalThis.fetch=originalFetch;sharedVisualContentCache.clear();renderer?.dispose();renderer?.domElement.remove();}
}
