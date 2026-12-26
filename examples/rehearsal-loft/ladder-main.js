import * as THREE from 'three';
import { attachNativeScene } from '../../application/native-scene/NativeSceneHost.js';
import { createLoft } from './loft.js';
import { createRehearsalPiano } from './piano.js';
import { createLadderFixture } from './ladder-fixture.js';
import { createLadderClimb } from './ladder-climb.js';
import { planLadderRoute } from './ladder-route.js';
import { createLadderPose } from './ladder-pose.js';
import { bindLadderActions } from './ladder-actions.js';

const actorId='performer';
const el=id=>document.getElementById(id);
const status=(message,state='ready')=>{el('status').textContent=message;el('status').dataset.state=state;};
const scene=new THREE.Scene();
const camera=new THREE.PerspectiveCamera(40,1,.08,80);
camera.position.set(8.3,5.4,10.9);
camera.lookAt(.15,1.04,1.60);
const renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
renderer.setPixelRatio(Math.min(devicePixelRatio || 1,1.5));
renderer.toneMapping=THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure=1.11;
el('stage').append(renderer.domElement);
const resize=new ResizeObserver(()=>{
  const {clientWidth:w,clientHeight:h}=el('stage');
  if(w&&h){camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h,false);}
});
resize.observe(el('stage'));
const loft=createLoft({THREE,scene});
const piano=createRehearsalPiano(THREE,{position:loft.piano});
scene.add(piano.object);
const fixture=createLadderFixture({THREE,scene});
const ladder=fixture.ladder;
let host, climber, pose, busy=false, activeJob=null, errorState=null, lastJob=null, lastPlan=null, noWalk=null, stopped=false;
const buttons=['run','walk','dock','park','climb','cancel','recover','block-dock','block-exit'];
function controls() {
  for(const id of buttons) el(id).disabled=!climber || busy;
  el('cancel').disabled=activeJob?.action!=='climb';
}
const verified=x=>x?.result?.verification?.status==='verified';
const physicalPosition=()=>host.world.physics.getPosition(actorId);
const fail=code=>Object.assign(new Error(code),{code});
const placement=()=>fixture.readPlacement();
async function action(interaction,{requireVerification=false,expectFailure=false}={}) {
  const started=host.scene.interact({actor:actorId,...interaction});
  activeJob={id:started.id,action:interaction.name||interaction.action};
  controls();
  try {
    const job=await host.scene.waitJob(started.id);
    lastJob={id:job.id,status:job.status,action:activeJob.action,verification:job.result?.verification??null,
      value:job.result?.value??null,diagnostics:job.result?.diagnostics??[]};
    if(expectFailure) return lastJob;
    if(job.status!=='succeeded' || (requireVerification&&!verified(job))) {
      const code=lastJob.diagnostics[0]?.code || lastJob.value?.reason || (job.status==='cancelled' ? 'LADDER_CANCELLED' : 'LADDER_UNVERIFIED');
      throw fail(code);
    }
    return lastJob;
  } finally {activeJob=null;controls();}
}
const invoke=(name,opts,args)=>action({action:'invoke',target:ladder.id,name,...(args&&{args})},opts);
async function move(where) {
  const result=await invoke(where,{requireVerification:true});
  if(where==='dock'&&!placement()) throw fail('LADDER_NOT_PHYSICALLY_DOCKED');
  return result;
}
async function climb() {
  if(!placement()) throw fail('LADDER_NOT_DOCKED');
  const route=lastPlan=await planLadderRoute(host.world,fixture,actorId,ladder.exit,{allowClimb:true});
  if(!route.reachable)throw fail(route.reason);
  if(!route.legs.some(leg=>leg.kind==='climb'))throw fail('LADDER_NOT_NEEDED');
  for(const leg of route.legs){
    if(leg.kind==='walk'){
      status('角色正沿规划的步行段移动…','busy');
      await action({action:'navigate',position:leg.to});
    }else{
      status('开始逐档攀登…','busy');
      await invoke('climb',{requireVerification:true},{dockRevision:leg.dockRevision});
    }
  }
}
const messages={
  LADDER_NOT_DOCKED:'梯子还没停靠，不能攀登。',
  LADDER_NOT_NEEDED:'角色已经能直接走到夹层，不需要再攀登。',
  LADDER_ROUTE_STALE:'梯子的泊位已变化，请重新规划路线。',
  LADDER_BUSY:'已有角色在使用这把梯子。',
  LADDER_DOCK_BLOCKED:'梯子移动路线被真实碰撞体挡住。',
  LADDER_PATH_BLOCKED:'攀登路径被真实碰撞体挡住，本次不计成功。',
  LADDER_WALK_OUT_FAILED:'到顶后未能走出到夹层，本次不计成功。',
  LADDER_NOT_PHYSICALLY_DOCKED:'视觉位置到了，但物理梯具没有进入泊位。',
  LADDER_CANCELLED:'攀登已取消。本次不计成功，可尝试沿梯下撤。',
  LADDER_UNVERIFIED:'没有取得攀登成功证据。',
};
const wrap=(id,work,done)=>{
  el(id).onclick=async()=>{
    if(busy)return;
    busy=true;errorState=null;status('正在执行…','busy');controls();
    try {await work();status(done,'done');}
    catch(error){errorState=error.code||error.message;status(climber?.read().state==='needs-reset'?'原动作无法安全恢复，请重新载入场景。':messages[errorState]||error.message,'error');}
    finally{busy=false;controls();}
  };
};
try {
  host=await attachNativeScene({scene,camera,renderer,autoStart:false,
    onFixedStep:(dt,tick)=>{fixture.update(dt);climber?.update(dt,tick);},
    staticMeshes:[...loft.staticMeshes,...fixture.staticMeshes],name:'排练阁楼 · 移动梯'});
  // Start in the service aisle, clear of the moving ladder and its parked footprint.
  const aisle=[ladder.approach[0],ladder.approach[1],ladder.approach[2]-.34];
  const added=await host.scene.addModel({id:actorId,asset:'builtin://agent',position:aisle});
  if(added.status!=='succeeded')throw fail('LADDER_ACTOR_FAILED');
  const world=host.world;
  pose=createLadderPose({THREE,world,actorId});
  climber=createLadderClimb({world,actorId,ladderId:ladder.id,readPlacement:placement,pose});
  bindLadderActions({host,fixture,climber,actorId});
  renderer.setAnimationLoop(timestamp=>{
    if(stopped)return;
    try{
      host.scene.frame(timestamp);
      renderer.render(scene,camera);
    }catch(error){stopped=true;status(error.message,'error');}
  });
  wrap('walk',async()=>{
    noWalk=await action({action:'navigate',position:ladder.exit},{expectFailure:true});
    if(noWalk.status==='succeeded')throw fail('LADDER_FLOOR_NOT_ISOLATED');
  },'普通行走无法到达独立夹层。');
  wrap('dock',()=>move('dock'),'梯具已到泊位。');
  wrap('park',()=>move('park'),'梯具已回停车位。');
  wrap('climb',climb,'已逐档登顶并走进夹层。');
  wrap('recover',()=>invoke('recover',{requireVerification:true}),'已沿梯下撤。');
  wrap('run',async()=>{if(!placement())await move('dock');await climb();},'已停靠、逐档登顶并走进夹层。');
  el('cancel').onclick=()=>{if(activeJob?.action==='climb')host.scene.cancelJob(activeJob.id);};
  for(const kind of ['dock','exit'])el('block-'+kind).onchange=event=>{
    if(!busy)fixture.setBlocked(kind,event.target.checked);
  };
  window.rehearsalLadder=Object.freeze({previewRoute:()=>host.scene.diagnoseNavigation({actor:actorId,position:ladder.exit}),read:()=>structuredClone({
    ladder:fixture.read(), climb:climber.read(), position:physicalPosition(), error:errorState,
    lastJob,lastPlan,noWalk,active:activeJob,navigationSource:host.scene.capabilities.navigationSource
  })});
  status('夹层已就绪。');controls();
} catch(error) { status(error.message||String(error),'error'); }
window.addEventListener('pagehide',event=>{
  if(event.persisted)return;
  stopped=true;renderer.setAnimationLoop(null);resize.disconnect();
  climber?.dispose();pose?.dispose();fixture.dispose?.();piano.dispose();
  try{host?.close();}catch{/* Context teardown releases the world. */}
  renderer.dispose();
});
