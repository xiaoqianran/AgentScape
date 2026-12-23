import * as THREE from 'three';
import {createCanalStation} from './station.js';
import {StudioLiveBridgeClient} from '../../apps/studio/bridge/StudioLiveBridgeClient.js';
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
let fixture,bridge,busy=false,plan=null,lastJob=null,stopped=false,lastRemoteRead=0;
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
  const remote=Boolean(bridge?.snapshot().autoEnabled);
  el('next').disabled=busy||remote||!plan.recommendation||sample.state.measured;
  el('sample').disabled=busy||remote||!sample.actions.some(a=>a.name==='sample'&&a.available);
}
function readRemoteStatus(timestamp){
  if(!bridge?.snapshot().autoEnabled||timestamp-lastRemoteRead<250)return;
  lastRemoteRead=timestamp;
  try{
    const api=fixture.host.scene,actor=api.actors().agents[0];
    const sample=api.inspect('sample-button',{actor:fixture.actor}).state;
    el('route').textContent=[
    '远程 Agent 控制中；路径规划与验证由 MCP 客户端发起。',
    '角色位置：'+(actor?.position?.map(n=>n.toFixed(2)).join(', ')??'不可读'),
    ...fixture.shuttles.map(s=>{const v=s.read();return s.id+'：'+(v.blocked?'维护受阻':v.state);}),
    '取样键行程：'+(Number.isFinite(sample.travel)?(sample.travel*1000).toFixed(2)+' mm':'不可读')
    ].join('\n');
  }catch{el('route').textContent='远程 Agent 控制中；当前物理状态不可读。';}
}
async function execute(interaction){
  if(busy||bridge?.snapshot().autoEnabled||!interaction)return;
  busy=true;el('mcp').disabled=el('next').disabled=el('sample').disabled=true;
  status('正在执行物理动作…','busy');
  let message,state;
  try{
    const api=fixture.host.scene,job=api.interact(interaction);
    lastJob=await api.waitJob(job.id);
    const verified=lastJob.status==='succeeded'&&lastJob.result?.verification?.status==='verified';
    message=verified?'本段回执已验证':'动作未验证：'+(lastJob.result?.diagnostics?.[0]?.code??lastJob.status);
    state=verified?'ready':'error';
  }catch(error){message=error.code||error.message;state='error';}
  finally{busy=false;if(bridge)el('mcp').disabled=false;try{await refresh();status(message,state);}catch(error){status(error.code||error.message,'error');}}
}
try{
  const blocked=new URLSearchParams(location.search).get('blocked');
  fixture=await createCanalStation({renderer,scene,camera,blocked:blocked?[blocked]:[]});
  renderer.setAnimationLoop(timestamp=>{if(!stopped){fixture.host.scene.frame(timestamp);renderer.render(scene,camera);readRemoteStatus(timestamp);}});
  // Explicit, page-scoped local MCP opt-in. This reuses the established
  // authenticated Studio bridge; no MCP bearer credential enters this page.
  if(['127.0.0.1','localhost'].includes(location.hostname)){
    const port=Number(new URLSearchParams(location.search).get('mcpPort')||39015);
    if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('INVALID_MCP_PORT');
    bridge=new StudioLiveBridgeClient({scene:fixture.host.scene,world:fixture.host.world,standalone:true,serverUrl:'http://127.0.0.1:'+port});
    bridge.subscribe(()=>{
      const current=bridge.snapshot();
      el('mcp-state').textContent=current.status==='connected'?'已连接':current.status==='connecting'?'连接中':'未连接';
      el('mcp').textContent=current.autoEnabled?'断开 MCP':'连接本机 MCP';
      if(current.autoEnabled){el('next').disabled=el('sample').disabled=true;status('MCP 已启用，等待 Agent 工具操作。','remote');}
    });
    el('mcp').onclick=()=>{
      const enabled=!bridge.snapshot().autoEnabled;
      bridge.setAutoEnabled(enabled,{persist:false});
      if(!enabled)void refresh().then(()=>status('已断开 MCP，可继续手动操作。','ready')).catch(error=>status(error.code||error.message,'error'));
    };
  }
  for(const [key,id] of [['north','north-shuttle'],['south','south-shuttle']]){
    const input=el('maintenance-'+key),shuttle=fixture.shuttles.find(s=>s.id===id);
    input.checked=shuttle.read().blocked;input.disabled=false;
    input.onchange=()=>{
      try {
        shuttle.setBlocked(input.checked);
        // Solver consumes the new kinematic transform on its next frame;
        // observe/plan only after that physical update.
        requestAnimationFrame(()=>requestAnimationFrame(()=>{
          if(!busy&&!bridge?.snapshot().autoEnabled)void refresh().catch(error=>status(error.code||error.message,'error'));
        }));
      }catch(error){input.checked=shuttle.read().blocked;status(error.code||error.message,'error');}
    };
  }
  el('next').onclick=()=>execute(plan?.recommendation);
  el('sample').onclick=()=>execute({action:'invoke',actor:fixture.actor,target:'sample-button',name:'sample',source:'project',args:{}});
  window.canalStation=Object.freeze({read:()=>({plan,lastJob,bridge:bridge?.snapshot()??null,position:fixture.host.scene.actors().agents[0].position,
    sample:fixture.host.scene.inspect('sample-button',{actor:fixture.actor}).state})});
  await refresh();if(bridge)el('mcp').disabled=false;status('已就绪；每次执行一段，再重新规划。','ready');
}catch(error){status(error.code||error.message,'error');}
window.addEventListener('pagehide',event=>{if(!event.persisted){stopped=true;renderer.setAnimationLoop(null);resize.disconnect();bridge?.dispose();try{fixture?.close();}catch{}renderer.dispose();}});
