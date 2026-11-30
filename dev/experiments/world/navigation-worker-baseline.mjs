import * as THREE from 'three';
import {RecastNavigationBackend} from '../../../modules/navigation/RecastNavigationBackend.js';

const config={agentRadius:.3,agentHeight:1.7,maxClimb:.3,maxSlope:45};
const fixture={width:96,segments:128,samples:8};
function geometry(z){
  const plane=new THREE.PlaneGeometry(fixture.width,fixture.width,fixture.segments,fixture.segments);
  plane.rotateX(-Math.PI/2);
  const box=new THREE.BoxGeometry(.8,2,8);box.translate(0,1,z);
  const input=[plane,box].map(g=>({positions:g.attributes.position.array,indices:g.index.array}));
  plane.dispose();box.dispose();return input;
}
function stats(values){
  const sorted=values.slice().sort((a,b)=>a-b);
  const q=p=>Number(sorted[Math.ceil(p*sorted.length)-1].toFixed(3));
  return {samples:values.length,p50:q(.5),p95:q(.95),max:q(1)};
}
const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const task=()=>new Promise(resolve=>setTimeout(resolve,0));
function verify(result,mode,execution){
  if(!result.success||result.metrics.mode!==mode||result.metrics.execution!==execution)throw Error(JSON.stringify(result));
}
function path(backend){
  const route=backend.queryPath([-36,0,0],[36,0,0],{halfExtents:[.75,1.7,.75]});
  if(!route.computed?.success||Math.abs(route.computed.path.at(-1).x-36)>.3)throw Error('ROUTE_FAILED');
  return route.computed.path.slice(1).reduce((n,v,i)=>n+Math.hypot(v.x-route.computed.path[i].x,v.y-route.computed.path[i].y,v.z-route.computed.path[i].z),0);
}
async function sample(fn){
  await frame();const baseline=await frame();
  const gaps=[];let last=baseline,active=true,raf;
  function tick(now){gaps.push(Math.max(0,now-last));last=now;if(active)raf=requestAnimationFrame(tick);}
  raf=requestAnimationFrame(tick);
  const longTasks=[];
  const observer=PerformanceObserver.supportedEntryTypes.includes('longtask')?new PerformanceObserver(list=>longTasks.push(...list.getEntries())):null;
  observer?.observe({type:'longtask'});
  const start=performance.now();
  try{
    const value=await fn(),duration=performance.now()-start,end=performance.now();
    await frame();await task();
    longTasks.push(...(observer?.takeRecords()||[]));
    const durations=longTasks.filter(e=>e.startTime>=start&&e.startTime<end).map(e=>e.duration);
    return {value,duration,maxFrameGap:Math.max(0,...gaps),longTasks:durations.length,longTaskMs:durations.reduce((n,v)=>n+v,0)};
  }finally{active=false;cancelAnimationFrame(raf);observer?.disconnect();}
}
export async function runNavigationWorkerBaseline(){
  if(document.visibilityState!=='visible')throw Error('BENCHMARK_REQUIRES_VISIBLE_TAB');
  const before=geometry(0),after=geometry(12);
  const backends={local:new RecastNavigationBackend({staticWorker:false}),worker:new RecastNavigationBackend()};
  const samples={local:{full:[],edit:[],unchanged:[]},worker:{full:[],edit:[],unchanged:[]}};
  let cancellation;
  try{
    for(const [name,b] of Object.entries(backends)){verify(await b.build(before,config),'full-tiled',name);b.clear();}
    for(let i=0;i<fixture.samples;i++){
      for(const name of i%2?['worker','local']:['local','worker']){
        const b=backends[name],record=samples[name];
        b.clear();
        const full=await sample(()=>b.build(before,config));verify(full.value,'full-tiled',name);record.full.push(full);
        const edit=await sample(()=>b.build(after,config));verify(edit.value,'incremental',name);record.edit.push(edit);
        if(Math.abs(path(b)-72)>.2)throw Error('EDIT_ROUTE_MISMATCH');
        const unchanged=await sample(()=>b.build(after,config));verify(unchanged.value,'unchanged',name);record.unchanged.push(unchanged);
      }
    }
    const b=backends.worker,old=b.query,producer=b.staticWorker.worker;
    const pending=b.build(before,config);
    // Wait for the request to be posted, without allowing the message event
    // to run: cancel must terminate an actual in-flight worker, not preflight.
    for(let i=0;i<32&&!b.staticWorker?.pending;i++)await Promise.resolve();
    if(!b.staticWorker?.pending)throw Error('WORKER_REQUEST_NOT_POSTED');
    b.cancelPendingBuild();
    const canceled=await pending;
    if(canceled.success||b.query!==old||b.staticWorker.worker===producer)throw Error('CANCEL_DID_NOT_PRESERVE_ACTIVE');
    const retry=await b.build(before,config);verify(retry,'full-tiled','worker');
    cancellation={canceled,preservedOldQuery:true,retry:retry.metrics.mode};
  }finally{for(const b of Object.values(backends))b.dispose();}
  const summarize=entries=>({durationMs:stats(entries.map(e=>e.duration)),maxFrameGapMs:stats(entries.map(e=>e.maxFrameGap)),longTaskCount:entries.reduce((n,e)=>n+e.longTasks,0),longTaskMs:entries.reduce((n,e)=>n+e.longTaskMs,0),rasterizedTiles:entries.map(e=>e.value.metrics.rasterizedTiles),...(entries[0].value.metrics.execution==='worker'?{workerRoundTripMs:stats(entries.map(e=>e.value.metrics.workerRoundTripMs))}:{})});
  return {schema:'agentscape.navigation-worker-browser-baseline',version:1,generatedAt:new Date().toISOString(),environment:{userAgent:navigator.userAgent,schedulerYield:typeof globalThis.scheduler?.yield==='function',longTaskSupported:PerformanceObserver.supportedEntryTypes.includes('longtask')},fixture:{...fixture,triangles:before.reduce((n,g)=>n+g.indices.length/3,0)},scope:'Visible isolated browser tab, local cooperative vs module Worker. Full starts with new Worker; edit and unchanged reuse it. RAF gaps are event-loop responsiveness, not GPU rendering frame times.',results:Object.fromEntries(Object.entries(samples).map(([name,s])=>[name,Object.fromEntries(Object.entries(s).map(([kind,entries])=>[kind,summarize(entries)]))])),cancellation};
}
