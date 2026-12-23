import * as THREE from 'three';
import {attachNativeScene} from '../../application/native-scene/NativeSceneHost.js';
import {createFreightLift} from './lift.js';

const $=id=>document.getElementById(id);
const status=(text,state)=>{$('status').textContent=text;$('status').dataset.state=state;};
const scene=new THREE.Scene();
scene.background=new THREE.Color(0x211a27);
scene.fog=new THREE.Fog(0x211a27,12,26);
const camera=new THREE.PerspectiveCamera(39,1,.05,50);
camera.position.set(7.0,5.8,-3.8);camera.lookAt(0,.83,1);
const renderer=new THREE.WebGLRenderer({antialias:true});
renderer.toneMapping=THREE.ACESFilmicToneMapping;
renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.5));
$('stage').append(renderer.domElement);
const resize=new ResizeObserver(()=>{
  const {clientWidth:w,clientHeight:h}=$('stage');
  if(w&&h){camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h,false);}
});
resize.observe($('stage'));
scene.add(new THREE.HemisphereLight(0xf5deff,0x70505a,2.25));
const sun=new THREE.DirectionalLight(0xffe3c5,2.4);
sun.position.set(3,8,1);scene.add(sun);
const fill=new THREE.DirectionalLight(0xd4a6ee,1.0);
fill.position.set(-3,3,-4);scene.add(fill);

const model=createFreightLift({THREE,scene}), actor='porter';
let host, active=null, ready=false, lastJob=null, walkOnly=null, stopped=false;
const controls=()=>{
  const state=model.read().state;
  for(const [id,on] of Object.entries({
    deliver:state==='lower'&&!active, recover:state==='needs-recovery'&&!active,
    walk:!active, block:state==='lower'&&!active, cancel:active?.action==='deliver'
  }))$(id).disabled=!ready||!on;
};
async function run(action,interaction) {
  if(!ready||active)return;
  status('正在推进物理世界…','busy');
  try{
    const started=host.scene.interact({actor,...interaction});
    active={id:started.id,action};controls();
    lastJob=await host.scene.waitJob(started.id);
    if(action==='walk'){
      walkOnly={status:lastJob.status,diagnostics:lastJob.result?.diagnostics??[]};
      return status(lastJob.status==='succeeded'?'步行意外到达':'只有步行，不能抵达隔离的二层。',lastJob.status==='succeeded'?'error':'done');
    }
    if(lastJob.status==='succeeded'&&lastJob.result?.verification?.status==='verified')
      return status(action==='deliver'?'角色和箱子都已离台，抵达二层。':'角色与货箱已随平台回到底层。','done');
    const world=model.read();
    status(world.state==='needs-reset'?'平台不在安全泊位，原角色已无法接力。请重新载入场景。':
      world.last?.code==='LIFT_EXIT_BLOCKED'?'出口被真实挡板堵住，没有记作送达。可随平台下撤。':
      lastJob.status==='cancelled'?'动作已取消，没有记作送达。':world.last?.code||'动作没有通过验收。','error');
  }catch(error){status(error.code||error.message,'error');}
  finally{active=null;controls();}
}
const invoke=name=>run(name,{action:'invoke',target:model.liftId,name});
try{
  host=await attachNativeScene({scene,camera,renderer,autoStart:false,staticMeshes:model.staticMeshes,
    onFixedStep:model.update,name:'夜班货运 · 世界评测'});
  model.install(host);
  for(const [id,start] of [[actor,model.start],['assistant',model.rival]]) {
    const result=await host.scene.addModel({id,asset:'builtin://agent',position:start});
    if(result.status!=='succeeded')throw Error('LIFT_ACTOR_LOAD_FAILED');
  }
  renderer.setAnimationLoop(time=>{
    if(stopped)return;
    try{host.scene.frame(time);renderer.render(scene,camera);}
    catch(error){stopped=true;status(error.message,'error');}
  });
  $('deliver').onclick=()=>invoke('deliver');
  $('recover').onclick=()=>invoke('recover');
  $('walk').onclick=()=>run('walk',{action:'navigate',position:model.target});
  $('block').onchange=event=>model.setBlocked(event.target.checked);
  $('cancel').onclick=()=>{if(active?.action==='deliver')host.scene.cancelJob(active.id);};
  window.freightLift=Object.freeze({read:()=>structuredClone({
    ...model.read(),lastJob,walkOnly,actorPosition:host.world.physics.getPosition(actor)
  })});
  ready=true;
  status('装载区已就绪。','ready');controls();
}catch(error){status(error.code||error.message,'error');}
window.addEventListener('pagehide',event=>{
  if(event.persisted)return;
  stopped=true; renderer.setAnimationLoop(null);resize.disconnect();model.dispose();
  try{host?.close();}finally{renderer.dispose();}
});
