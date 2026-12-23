import * as THREE from 'three';
import {createCanalStation} from './station.js';
const el=id=>document.getElementById(id);
const scene=new THREE.Scene();
scene.background=new THREE.Color(0x30283e);
const camera=new THREE.PerspectiveCamera(43,1,.05,100);
camera.position.set(17,18,23);camera.lookAt(0,0,4);
scene.add(new THREE.HemisphereLight(0xf4daff,0x635056,2.25));
const key=new THREE.DirectionalLight(0xffe0b9,2.2);key.position.set(-6,10,5);scene.add(key);
const renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.5));renderer.toneMapping=THREE.ACESFilmicToneMapping;
el('stage').append(renderer.domElement);
const resize=new ResizeObserver(()=>{const {clientWidth:w,clientHeight:h}=el('stage');if(w&&h){camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h);}});
resize.observe(el('stage'));
let fixture,busy=false,plan=null,lastJob=null,stopped=false;
const status=(text,state)=>{el('status').textContent=text;el('status').dataset.state=state;};
async function refresh(){
  const api=fixture.host.scene,observation=api.observe({actor:fixture.actor});
  const sample=observation.project.entities.find(e=>e.id==='sample-button');
  const diagnostic=await api.diagnoseNavigation({actor:fixture.actor,position:sample.state.approach});
  plan=diagnostic.actionRoute;
  el('route').textContent=[
    '普通寻路：'+(diagnostic.current.reachable?'可达':'不可达'),
    '当前动作路线：'+(plan.reachable?'可规划（未验证）':plan.reason),
    ...plan.legs.map(l=>l.kind==='walk'?'步行 → '+l.to.join(', '):'动作 → '+l.target+' / '+l.name),
    '取样键：'+(sample.state.measured?'已验证行程 '+(sample.state.travel*1000).toFixed(2)+' mm':'未取样')
  ].join('\n');
  el('next').disabled=busy||!plan.recommendation||sample.state.measured;
  el('sample').disabled=busy||!sample.actions.some(a=>a.name==='sample'&&a.available);
}
async function execute(interaction){
  if(busy||!interaction)return;
  busy=true;el('next').disabled=el('sample').disabled=true;
  status('正在执行物理动作…','busy');
  let message,state;
  try{
    const api=fixture.host.scene,job=api.interact(interaction);
    lastJob=await api.waitJob(job.id);
    const verified=lastJob.status==='succeeded'&&lastJob.result?.verification?.status==='verified';
    message=verified?'本段回执已验证':'动作未验证：'+(lastJob.result?.diagnostics?.[0]?.code??lastJob.status);
    state=verified?'ready':'error';
  }catch(error){message=error.code||error.message;state='error';}
  finally{busy=false;try{await refresh();status(message,state);}catch(error){status(error.code||error.message,'error');}}
}
try{
  const blocked=new URLSearchParams(location.search).get('blocked');
  fixture=await createCanalStation({renderer,scene,camera,blocked:blocked?[blocked]:[]});
  renderer.setAnimationLoop(timestamp=>{if(!stopped){fixture.host.scene.frame(timestamp);renderer.render(scene,camera);}});
  el('next').onclick=()=>execute(plan?.recommendation);
  el('sample').onclick=()=>execute({action:'invoke',actor:fixture.actor,target:'sample-button',name:'sample',source:'project',args:{}});
  window.canalStation=Object.freeze({read:()=>({plan,lastJob,position:fixture.host.scene.actors().agents[0].position,
    sample:fixture.host.scene.inspect('sample-button',{actor:fixture.actor}).state})});
  await refresh();status('已就绪；每次执行一段，再重新规划。','ready');
}catch(error){status(error.code||error.message,'error');}
window.addEventListener('pagehide',event=>{if(!event.persisted){stopped=true;renderer.setAnimationLoop(null);resize.disconnect();try{fixture?.close();}catch{}renderer.dispose();}});
