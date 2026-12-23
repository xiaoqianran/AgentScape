import * as THREE from 'three';
import {createServicePassage} from './world.js';
import {StudioLiveBridgeClient} from '../../apps/studio/bridge/StudioLiveBridgeClient.js';
const el=id=>document.getElementById(id);
const params=new URLSearchParams(location.search);
const scene=new THREE.Scene();scene.background=new THREE.Color(0x31283d);
scene.add(new THREE.HemisphereLight(0xf5e5ff,0x67505b,2.2));
const key=new THREE.DirectionalLight(0xffe3c4,2.4);key.position.set(-4,9,4);scene.add(key);
const camera=new THREE.PerspectiveCamera(45,1,.05,80);
camera.position.set(11,13,16);camera.lookAt(0,.3,0);
const renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.5));renderer.toneMapping=THREE.ACESFilmicToneMapping;
el('stage').append(renderer.domElement);
const resize=new ResizeObserver(()=>{const {clientWidth:w,clientHeight:h}=el('stage');if(w&&h){camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h);}});
resize.observe(el('stage'));
let fixture,bridge,stopped=false;
const status=(text,state)=>{el('status').textContent=text;el('status').dataset.state=state;};
function verify(){
  const report=fixture.proof();
  el('result').textContent='独立验收：'+report.verifiedCount+' / '+report.checks.length+'\n'+
    report.checks.map(c=>(c.verified?'✓ ':'✗ ')+c.id+(c.reason?' ('+c.reason+')':'')).join('\n');
  return report;
}
try{
  fixture=await createServicePassage({scene,camera,renderer,traffic:params.get('traffic')==='authored'?true:'auto'});
  el('goal').textContent=fixture.goal;
  renderer.setAnimationLoop(timestamp=>{if(!stopped){fixture.host.scene.frame(timestamp);renderer.render(scene,camera);}});
  if(['127.0.0.1','localhost'].includes(location.hostname)){
    const port=Number(params.get('mcpPort')||39015);
    if(!Number.isInteger(port)||port<1024||port>65535)throw Error('INVALID_MCP_PORT');
    bridge=new StudioLiveBridgeClient({scene:fixture.host.scene,world:fixture.host.world,standalone:true,serverUrl:'http://127.0.0.1:'+port});
    bridge.subscribe(()=>{
      const current=bridge.snapshot();el('mcp-state').textContent=current.status==='connected'?'已连接':current.status==='connecting'?'连接中':'未连接';
      el('mcp').textContent=current.autoEnabled?'断开 MCP':'连接本机 MCP';
    });
    el('mcp').disabled=false;el('mcp').onclick=()=>bridge.setAutoEnabled(!bridge.snapshot().autoEnabled,{persist:false});
  }
  el('verify').disabled=false;el('verify').onclick=()=>{try{verify();}catch(error){status(error.code||error.message,'error');}};
  // The evaluator is page-local and separate from the MCP-facing Scene. No goal IDs,
  // rubric, scripted steps or privileged moves are exposed to the Agent's tools.
  window.servicePassage=Object.freeze({proof:verify,telemetry:fixture.telemetry,trafficPassages:fixture.host.scene.native.trafficPassages});
  status('场景就绪。只把自然语言目标交给 Agent。','ready');
}catch(error){status(error.code||error.message,'error');}
window.addEventListener('pagehide',event=>{if(!event.persisted){stopped=true;renderer.setAnimationLoop(null);resize.disconnect();bridge?.dispose();try{fixture?.close();}catch{}renderer.dispose();}});
