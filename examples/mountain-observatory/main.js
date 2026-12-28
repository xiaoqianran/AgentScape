import * as THREE from 'three';
import {attachNativeScene} from '../../application/native-scene/NativeSceneHost.js';
import {createRenderer,disposeOwnedRenderer} from '../../modules/rendering/createRenderer.js';
import {createObservatoryPhysics} from './physics.js';
import {createObservatoryVisuals} from './visuals.js';

const $=id=>document.getElementById(id);
const stage=$('stage'), query=new URLSearchParams(location.search);
const fixedClock=query.get('clock')==='fixed',fixedDt=1/60,maxSubSteps=12;
const status=(message,state='ready')=>{$('status').textContent=message;$('status').dataset.state=state;};
const condition=(value,code)=>{if(!value)throw Error(code);};
const zone=x=>x< -12?'west':x>12?'east':'bridge';
const verified=terminal=>terminal?.result?.verification?.status==='verified'||terminal?.result?.value?.verification?.status==='verified';
let session=null,busy=false,closing=null,lastClosed=null,lastError=null,generation=0,result=null;
let snapshots=[],track=[],lastPosition=null,lastZone=null;
const controls=()=>{
  for(const id of ['mission','return','blocked','close'])$(id).disabled=!session||busy||Boolean(closing);
  $('open').disabled=Boolean(session)||busy||Boolean(closing);
};
function position(s=session){
  if(!s)return null;
  const value=s.host.world.physics.getPosition(s.model.actorId);
  return Array.isArray(value)?[...value]:value?.toArray?.()??null;
}
function sample(s){
  const p=position(s);if(!p)return;
  if(!lastPosition||p.some((v,i)=>Math.abs(v-lastPosition[i])>=.40)){
    lastPosition=p; track.push({tick:s.host.world.simulation.tick,position:p,zone:zone(p[0])});
    if(track.length>2500)track.shift();
  }
}
function sceneIdentity(s){
  return s.host.world.store.get(s.model.actorId)?.object===s.actorObject;
}
function snapshot(s=session,label='sample'){
  if(!s)return null;
  return {label,tick:s.host.world.simulation.tick,position:position(s),actorStable:sceneIdentity(s),backend:s.backend,adapter:s.adapter,
    physical:s.model.read(),visual:s.visuals.read(),render:s.lastRender};
}
function updateReport(){
  $('report').textContent=JSON.stringify(session?snapshot(session):lastClosed,null,2);
}
function draw(s,{betweenFrames=false}={}){
  const p=position(s); if(!p)return;
  s.visuals.update(p);
  const after=position(s);
  condition(sceneIdentity(s)&&after&&p.every((v,i)=>v===after[i]),'PRESENTATION_CHANGED_PHYSICAL_ACTOR');
  // Advancing the fixed clock still updates residency every batch. Full
  // presentation is needed at region transitions and settled milestones,
  // not at every intermediate sample on a software-rasterized browser.
  if(betweenFrames)return;
  const [x,y,z]=p;
  s.camera.position.set(x-8,y+5.0,z+10);
  s.camera.lookAt(x+4,y+1.3,z);
  const info=s.renderer.info;
  if(fixedClock)info.reset();
  s.renderer.render(s.scene,s.camera);
  // Three resets its frame counters on the next RAF even when we don't
  // draw. Keep the actual completed draw's counters for later reads.
  s.lastRender={calls:info.render.drawCalls??info.render.calls??null,triangles:info.render.triangles??null,
    textures:info.memory?.textures??null,frames:(s.lastRender?.frames??0)+1};
  if(s.lastReport==null||performance.now()-s.lastReport>250){s.lastReport=performance.now();updateReport();}
}
function step(s){
  s.host.scene.step();
  if(busy)sample(s);
}
function present(s,continuous){
  const p=position(s),region=p&&zone(p[0]),changed=region&&region!==lastZone;
  draw(s,{betweenFrames:!continuous&&!changed});
  if(changed){
    lastZone=region;if(busy)snapshots.push(snapshot(s,'enter-'+region));
  }
}
function failFrame(s,error){s.failed=true;lastError=error.message;status(error.message,'error');controls();}
function stepFixedFrame(){
  const s=session;
  if(!s||!busy||closing||s.failed)return;
  try{
    for(let i=0;i<maxSubSteps;i++)step(s);
    present(s,false);
  }catch(error){failFrame(s,error);}
}
function loop(s,time){
  if(session!==s||closing||s.failed)return;
  try{
    const elapsed=s.previous==null?0:Math.min(.08,Math.max(0,(time-s.previous)/1000));
    s.previous=time;
    s.accumulator=Math.min(.20,s.accumulator+elapsed*Number($('speed').value));
    let steps=0;
    while(s.accumulator>=fixedDt&&steps<maxSubSteps){
      step(s);s.accumulator-=fixedDt;steps++;
    }
    present(s,true);
    s.raf=requestAnimationFrame(t=>loop(s,t));
  }catch(error){failFrame(s,error);}
}
async function settle(s,label){
  const p=position(s);condition(p,'OBSERVATORY_ACTOR_UNAVAILABLE');
  const deadline=performance.now()+10000;
  do {
    await s.visuals.settle(p,{timeoutMs:Math.max(1,deadline-performance.now())});
    if(!s.visuals.read().regions.pending)break;
    await new Promise(resolve=>setTimeout(resolve,16));
  } while(performance.now()<deadline);
  condition(session===s&&!s.failed,'OBSERVATORY_SESSION_CHANGED');
  draw(s);
  const r=snapshot(s,label);condition(r.actorStable,'ACTOR_IDENTITY_CHANGED');
  condition(r.physical.bridgeSupported,'OBSERVATORY_BRIDGE_COLLIDER_MISSING');
  const {regions,forest}=r.visual;
  condition(regions.ready&&!regions.pending&&!regions.errors&&!regions.disposeErrors,'OBSERVATORY_REGION_UNREADY');
  if(regions.residentSources)condition(Object.keys(regions.residentSources).length===regions.asset.resources,'RESOURCE_OWNERSHIP_MISMATCH');
  condition(forest.covered===forest.authored,'OBSERVATORY_FOREST_COVERAGE_INVALID');
  snapshots.push(r);return r;
}
async function action(s,interaction){
  const started=s.host.scene.interact({actor:s.model.actorId,...interaction});
  let terminal;
  // Runtime steps continue through the chosen clock; wall-clock timeout only guards a hung job.
  let timeout;
  try{ terminal=await Promise.race([s.host.scene.waitJob(started.id),new Promise((_,reject)=>{
    timeout=setTimeout(()=>{s.host.scene.cancelJob(started.id);reject(Error('OBSERVATORY_JOB_TIMEOUT'));},60000);})]);}
  finally{clearTimeout(timeout);}
  return terminal;
}
async function travel(destination,interaction=false){
  if(!session||busy||closing)return;
  const s=session;busy=true;lastError=null;result=null;track=[];snapshots=[];lastPosition=null;lastZone=null;controls();
  status(destination==='east'?'正在穿过栈桥前往观测站…':'正在返回西区…','busy');
  const target=destination==='east'?s.model.target:s.model.start;
  const blocked=$('blocked').checked;
  try{
    const initial=await settle(s,'start');sample(s);
    let bridge=null;
    // A genuine navigational waypoint gives the asset stream time to settle
    // without teleporting the actor or holding a fake success.
    if(!blocked&&zone(initial.position[0])!==zone(target[0])){
      const waypoint=s.model.bridgeTarget??[0,0,0];
      bridge=await action(s,{action:'navigate',position:waypoint});sample(s);
      const read=await settle(s,'bridge');
      condition(bridge.status==='succeeded'&&zone(read.position[0])==='bridge','OBSERVATORY_BRIDGE_UNREACHED');
    }
    const nav=await action(s,{action:'navigate',position:target});sample(s);
    const arrived=await settle(s,'arrival');
    const final=arrived.position;
    const reached=Math.hypot(final[0]-target[0],final[2]-target[2])<.8;
    if(blocked&&destination==='east'){
      condition(nav.status!=='succeeded'&&!reached&&arrived.physical.bridgeRay==='observatory-bridge-barrier','BLOCKED_CROSSING_FALSE_SUCCESS');
      result={destination,blocked,accepted:false,nav,initial,final:arrived,snapshots:[...snapshots],track:[...track]};
      status('栈桥已封闭，角色没有到达观测站。','done');return;
    }
    condition(nav.status==='succeeded'&&reached,'OBSERVATORY_NAVIGATION_FAILED');
    let receipt=null;
    if(interaction){
      receipt=await action(s,{action:'invoke',target:s.model.stationId,name:s.model.stationAction});
      condition(receipt.status==='succeeded'&&verified(receipt),'OBSERVATORY_INTERACTION_UNVERIFIED');
    }
    const finished=await settle(s,'final');sample(s);
    const visited=[...new Set(track.map(p=>p.zone))];
    result={destination,blocked:false,accepted:true,bridge,nav,receipt,visited,initial,final:finished,snapshots:[...snapshots],track:[...track]};
    status(destination==='east'?'角色已穿过栈桥并完成真实观测动作。':'已沿栈桥返回西区。','done');
  }catch(error){lastError=error.message;result={destination,accepted:false,error:lastError,snapshots:[...snapshots],track:[...track]};status(lastError,'error');}
  finally{busy=false;controls();updateReport();}
}
async function closeWorld(){
  if(closing)return closing;
  const s=session;if(!s)return lastClosed;
  closing=(async()=>{
    cancelAnimationFrame(s.raf);s.resize.disconnect();
    const before=snapshot(s,'before-close');
    const failures=[];let released;
    try{
      try{released=await s.visuals.close();}catch(error){failures.push(error);}
      try{s.host.close();}catch(error){failures.push(error);}
      try{s.model.dispose();}catch(error){failures.push(error);}
      try{await disposeOwnedRenderer(s.renderer);}catch(error){failures.push(error);}
      finally{s.renderer.domElement.remove();}
      lastClosed={generation:s.generation,before,visual:released,canvasCount:stage.querySelectorAll('canvas').length,errors:failures.map(e=>e.message)};
      condition(lastClosed.canvasCount===0,'OBSERVATORY_CANVAS_LEAK');
      if(failures.length)throw new AggregateError(failures,'观测站关闭不完整');
      return lastClosed;
    }finally{session=null;closing=null;$('blocked').checked=false;controls();updateReport();}
  })();controls();return closing;
}
async function openWorld(){
  if(session||busy||closing)return;
  busy=true;controls();status('正在准备观测站…','busy');lastError=null;result=null;track=[];snapshots=[];lastPosition=null;lastZone=null;
  let renderer,host,model,visuals;
  try{
    const mode=query.get('backend')||'webgl2';
    const created=await createRenderer({mode,antialias:true});
    renderer=created.renderer;
    const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(48,16/9,.08,260);
    scene.background=new THREE.Color(0xa8a0b2);scene.fog=new THREE.FogExp2(0xa8a0b2,.013);
    scene.add(new THREE.HemisphereLight(0xffefeb,0x5c5667,2.1));
    const sun=new THREE.DirectionalLight(0xffe5be,2.3);sun.position.set(-36,70,22);scene.add(sun);
    renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.5));stage.append(renderer.domElement);
    model=createObservatoryPhysics({THREE,scene});
    host=await attachNativeScene({scene,camera,renderer,autoStart:false,staticMeshes:model.staticMeshes,
      ...(model.onFixedStep?{onFixedStep:model.onFixedStep}:{}),name:'山地观测站'});
    await model.install(host);
    if(!host.world.store.has(model.actorId)){
      const added=await host.scene.addModel({id:model.actorId,asset:'builtin://agent',position:model.start});
      condition(added.status==='succeeded','OBSERVATORY_ACTOR_LOAD_FAILED');
    }
    visuals=await createObservatoryVisuals({scene,renderer});
    const info=renderer.backend.device?.adapterInfo,gl=renderer.backend.gl,debug=gl?.getExtension('WEBGL_debug_renderer_info');
    const adapter=info?{vendor:info.vendor,architecture:info.architecture,fallback:info.isFallbackAdapter??null}:debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):null;
    const s={scene,camera,renderer,model,host,visuals,backend:created.info.backend,adapter,generation:++generation,actorObject:host.world.store.get(model.actorId).object,previous:null,accumulator:0,lastRender:null};
    const resize=()=>{const w=stage.clientWidth,h=stage.clientHeight;if(w&&h){camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h,false);}};
    s.resize=new ResizeObserver(resize);s.resize.observe(stage);resize();
    session=s;$('backend').textContent=created.info.backend;
    await settle(s,'open');
    if(!fixedClock)s.raf=requestAnimationFrame(t=>loop(s,t));
    status('观测站已就绪。','ready');
  }catch(error){
    lastError=error.message;status(lastError,'error');
    if(session){try{await closeWorld();}catch{}}
    else {try{await visuals?.close();}finally{try{host?.close();model?.dispose();}finally{if(renderer){await disposeOwnedRenderer(renderer);renderer.domElement.remove();}}}}
  }finally{busy=false;controls();}
}
$('mission').onclick=()=>travel('east',true);$('return').onclick=()=>travel('west');
$('blocked').onchange=event=>{try{session?.model.setBlocked(event.target.checked);}catch(error){lastError=error.message;status(lastError,'error');}};
$('close').onclick=()=>closeWorld().then(()=>status('世界已关闭，资源归属已释放。','done')).catch(error=>{lastError=error.message;status(lastError,'error');});
$('open').onclick=openWorld;
window.mountainObservatory=Object.freeze({read:()=>structuredClone({open:Boolean(session),busy,generation,lastError,result,live:snapshot(),lastClosed}),
  ...(fixedClock?{stepFixedFrame}:{})});
window.addEventListener('pagehide',event=>{if(!event.persisted)void closeWorld().catch(()=>{});});
controls();void openWorld();
