import * as THREE from 'three';
import { attachNativeScene } from '../../application/native-scene/NativeSceneHost.js';
import { createLoft } from './loft.js';
import { createPosture } from './posture.js';
import { createRehearsalPiano } from './piano.js';

const actorId = 'performer';
const benchId = 'piano_bench';
const pianoId = 'piano';
const F_SHARP_4 = 66;
const el = id => document.getElementById(id);
const status = (message, state = 'ready') => {
  el('status').textContent = message;
  el('status').dataset.state = state;
};
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, .08, 80);
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.6));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.domElement.setAttribute('aria-label', '排练阁楼');
el('stage').prepend(renderer.domElement);
const listener = new THREE.AudioListener();
camera.add(listener);
scene.add(camera);
const loft = createLoft({ THREE, scene });
const piano = createRehearsalPiano(THREE, { id: pianoId, position: loft.piano });
scene.add(piano.object);
let closeView = false;
function setCamera() {
  if (closeView) {
    const [x,y,z] = loft.piano;
    camera.position.set(x+2.55,y+1.86,z+1.60);
    camera.lookAt(x,y+.91,z+.48);
  } else {
    camera.position.fromArray(loft.camera.position);
    camera.lookAt(...loft.camera.target);
  }
  el('view').textContent = closeView ? '切换阁楼全景' : '切换琴键近景';
}
setCamera();
el('view').onclick = () => { closeView = !closeView; setCamera(); };
const resize = new ResizeObserver(() => {
  const { clientWidth:w, clientHeight:h } = el('stage');
  if (!(w && h)) return;
  renderer.setSize(w,h,false); camera.aspect=w/h; camera.updateProjectionMatrix();
});
resize.observe(el('stage'));

let host, posture, trace = null, upstairs = null, seatReceipt = null, pressReceipt = null;
let handTask=null, handEvidence=null;
let failure = null, busy = false, audioReady = false, lastFrame, stopped = false;
const position = () => host?.world.physics.getPosition(actorId) ?? null;
const seated = () => {
  const value = posture?.read();
  return value?.posture === 'seated' && value.evidence?.supported === true;
};
const verified = terminal => terminal.result?.value?.verification?.status === 'verified'
  || terminal.result?.verification?.status === 'verified'
  || terminal.verification?.status === 'verified';
async function action(interaction, check = false) {
  failure=null;
  const job = host.scene.interact({ actor:actorId, ...interaction });
  const terminal = await host.scene.waitJob(job.id);
  if (terminal.status !== 'succeeded' || (check && !verified(terminal))) {
    failure = { interaction, terminal };
    const reason = terminal.result?.diagnostics?.[0]?.code ?? terminal.result?.errors?.[0]?.code ?? terminal.result?.error?.code ?? terminal.error?.code ?? terminal.result?.value?.verification?.status;
    throw new Error((interaction.name || interaction.action) + '：' + (reason || terminal.status + (check ? '（未验证）' : '')));
  }
  return terminal;
}
function recordHeight() {
  if (!trace) return;
  const pos = position();
  if (!pos || trace.length >= 1800) return;
  const last = trace.at(-1);
  if (!last || pos.some((value,i) => Math.abs(value-last[i]) > .025)) trace.push([...pos]);
}
async function walkUp() {
  if (seated()) throw new Error('请先起身。');
  if (upstairs && Math.abs(position()[1] - loft.top[1]) < .20) return upstairs;
  if (Math.abs(position()[1] - loft.start[1]) > .18) throw new Error('请从一楼起点重新开始。');
  status('正在沿真实楼梯上二楼…', 'busy');
  trace = [];
  recordHeight();
  try {
    const terminal = await action({ action:'navigate', position:loft.top });
    recordHeight();
    const samples = trace.map(point=>point[1]);
    const intermediate = new Set(samples.filter(y=>y>.10&&y<loft.top[1]-.14).map(y=>Math.floor(y/.12)));
    const observed = position();
    if (!observed || Math.abs(observed[1]-loft.top[1])>.20 || intermediate.size<4)
      throw new Error('未观察到连续楼梯轨迹。');
    upstairs = { jobId:terminal.id, start:trace[0], end:[...observed], intermediateHeights:intermediate.size, samples:trace.length,
      navigationSource:host.scene.capabilities.navigationSource };
    return upstairs;
  } finally { trace=null; }
}
async function sitAtBench() {
  if (!upstairs) throw new Error('请先真实走上二楼。');
  if (seated()) return;
  status('正在走向琴凳并坐下…','busy');
  const approach = posture.approachPosition();
  await action({ action:'navigate', position:approach });
  seatReceipt = await action({ action:'invoke', target:benchId, name:'sit' }, true);
  if (!seated()) throw new Error('未观察到有效的坐姿支撑。');
  closeView=true;setCamera();
}
async function standUp() {
  standReceipt = await action({ action:'invoke', target:benchId, name:'stand' }, true);
  if (posture.read().posture !== 'standing') throw new Error('未观察到站姿。');
}
let standReceipt = null;
async function enableAudio() {
  await listener.context.resume();
  if (!audioReady) {
    const {createGrandTransport}=await import('../../modules/world/content/open-grand/GrandTransport.js');
    await piano.bindAudio(host.scene.native.audio,listener,createGrandTransport);
    audioReady=true;
    el('audio').disabled=true; el('pack').disabled=false;
    el('sound').textContent='Open Grand 物理建模音源；也可加载本地实录音色包。';
  }
}
async function playBlackKey() {
  if (!seated()) throw new Error('请先坐稳，再弹琴。');
  await enableAudio();
  pressReceipt = await action({ action:'invoke', target:pianoId, name:'press_key',
    args:{ midi:F_SHARP_4, velocity:.78 } }, true);
}
function controls() {
  for (const id of ['run','up','sit','press','stand']) el(id).disabled = !host || !posture || busy;
}
const run = (id, perform, label) => {
  el(id).onclick = async () => {
    if (busy) return;
    busy=true;controls();
    try { await perform();status(label,'done'); }
    catch(error) { status(error.message || String(error),'error'); }
    finally { busy=false;controls(); }
  };
};
try {
  host=await attachNativeScene({ scene, camera, renderer, autoStart:false, audioListener:listener, staticMeshes:loft.staticMeshes,
    name:'排练阁楼', onFixedStep:(dt,tick)=>posture?.update(dt,tick) });
  const added=await host.scene.addModel({ id:actorId, asset:'builtin://agent', position:loft.start });
  if (!host.world.store.has(actorId)) throw new Error(added.error?.code || '角色加载失败');
  const seat = { anchor:piano.seatAnchor, depth:.30, width:.68, floorOffset:.29 };
  posture=await createPosture({THREE,sceneApi:host.scene,world:host.world,scene,actorId,benchId,seat});
  host.scene.native.bindComponent({ id:benchId, object:piano.benchTop, semantic:{ label:'二楼琴凳',read:()=>posture.read() },
    physics:{ body:'fixed', colliders:[{ shape:'box',halfExtents:[.34,.035,.15] }] },
    actions:[
      { name:'sit', description:'在琴凳上坐稳', available:({actor})=>actor===actorId&&Boolean(upstairs)&&posture.read().posture==='standing',
        execute:(_args,{signal})=>posture.sit({signal}), verify:()=>({verified:seated(),kind:'supported-seat',physicsVerified:false}) },
      { name:'stand', description:'从琴凳上起身', available:({actor})=>actor===actorId&&seated(),
        execute:(_args,{signal})=>posture.stand({signal}),
        verify:({before,after})=>({verified:before.posture==='seated'&&after.posture==='standing',kind:'standing-clearance',physicsVerified:false}) },
    ] });
  host.scene.native.bindComponent({ id:pianoId, object:piano.object, audio:true,audioOptions:{bus:'music'},
    semantic:{label:'三角钢琴',read:()=>piano.read()},
    actions:[{name:'press_key',description:'坐稳后压下指定琴键并发声',
      parameters:{type:'object',required:['midi','velocity'],additionalProperties:false,properties:{
        midi:{type:'integer',minimum:59,maximum:67},velocity:{type:'number',minimum:0,maximum:1}
      }},
      available:({actor})=>actor===actorId&&seated()&&audioReady,
      execute:async({midi,velocity},{signal})=>{
        const initial=posture.reach(piano.keyPoint(midi));
        if (!initial.reached) throw Object.assign(new Error('角色手指无法够到该琴键。'),{ code:'LOFT_KEY_OUT_OF_REACH' });
        const hand={midi,atSound:null,previousRevision:piano.read().revision};
        handTask=hand; handEvidence=null;
        try {
          const note=await piano.pressKey(midi,velocity,{signal});
          if (!hand.atSound?.reached) throw Object.assign(new Error('无法验证指尖与琴键的位置。'),{ code:'LOFT_KEY_REACH_UNVERIFIED' });
          handEvidence=hand.atSound;
          return {...note,hand:handEvidence};
        } finally { handTask=null;posture.releaseReach(); }
      },
      verify:({before,after,args,value})=>({verified:seated()&&after.revision>before.revision&&after.lastPress?.midi===args.midi&&
          value?.hand?.reached===true&&after.lastPress.released===true&&after.lastPress.travel>=.006&&Number.isFinite(after.lastPress.startedAt),
        kind:'key-travel-and-audio',physicsVerified:false})
    }] });
  renderer.setAnimationLoop(timestamp=>{
    if (stopped) return;
    const dt=lastFrame==null?0:Math.min(.1,Math.max(0,(timestamp-lastFrame)/1000));
    lastFrame=timestamp;
    try { host.scene.frame(timestamp); piano.update(dt);
      if (handTask) {
        const point=posture.reach(piano.keyPoint(handTask.midi));
        const note=piano.read().lastPress;
        if (note?.revision>handTask.previousRevision&&!handTask.atSound) handTask.atSound=point;
      }
      recordHeight(); renderer.render(scene,camera); }
    catch(error) { stopped=true;status(error.message||String(error),'error'); }
  });
  el('audio').disabled=false;
  el('audio').onclick=()=>enableAudio().catch(error=>status(error.message,'error'));
  el('pack').onchange=async event=>{
    if (busy || !event.target.files.length) return;
    busy=true;controls();
    try {
      await piano.loadSamplePack(event.target.files);
      el('sound').textContent='已加载本地音色包；单次按键的实际声源见验收读数。';
    } catch(error) { status(error.message,'error'); }
    finally { busy=false;controls(); }
  };
  run('up',walkUp,'已走上二楼。');
  run('sit',sitAtBench,'已坐在琴凳上。');
  run('stand',standUp,'已起身。');
  run('press',playBlackKey,'F♯4 已下压、发声并回弹。');
  run('run',async()=>{await enableAudio();await walkUp();await sitAtBench();await playBlackKey();},'完成：登楼、坐稳、演奏 F♯4。');
  status('排练馆已就绪。'); controls();
  // Read-only acceptance surface; actions still run via Scene jobs and UI.
  window.rehearsalLoft=Object.freeze({read:()=>structuredClone({ upstairs, failure, handEvidence, posture:posture.read(),
    piano:piano.read(), seatVerified:seatReceipt?verified(seatReceipt):false,
    standVerified:standReceipt?verified(standReceipt):false,
    pressVerified:pressReceipt?verified(pressReceipt):false, position:position(), audioState:listener.context.state }),
    inspect:target=>host.scene.inspect(target,{actor:actorId}) });
} catch(error) {
  status(error.message||String(error),'error');
}
window.addEventListener('pagehide',event=>{
  if (event.persisted) return;
  stopped=true;renderer.setAnimationLoop(null);resize.disconnect();piano.dispose();posture?.dispose();
  try { host?.close(); } catch { /* Browser teardown also releases the world. */ }
  renderer.dispose();
});
