import { WorldStorage, blobChunks } from '../../application/scene/WorldStorage.js';
import { WorldDirectory } from '../../application/scene/WorldDirectory.js';
import * as THREE from 'three';
import { attachNativeScene } from '../../application/native-scene/NativeSceneHost.js';
import { PATCHES, defaultPatch, midiTrackKey, openInstrumentPack } from './instrument-pack.js';

function demoNotes() {
  const result=[];
  const track=(track,trackName,channel,program,percussion,events)=>{
    for (const [time,midi,duration,velocity] of events)
      result.push({time,midi,duration,velocity,track,trackName,channel,program,percussion});
  };
  track(0,'钢琴',0,0,false,[[0,60,.40,.35],[.45,63,.4,.42],[.9,66,.45,.38],
    [1.35,60,.75,.82],[1.35,63,.75,.65],[1.35,66,.75,.71],[2.2,60,.7,.37]]);
  track(1,'大提琴',1,42,false,[[.1,57,.8,.58],[1.05,55,.8,.62],[2,57,.75,.48]]);
  track(2,'长笛',2,73,false,[[.45,76,.42,.57],[.95,78,.38,.62],[1.55,74,.78,.48]]);
  track(3,'鼓组',9,0,true,[[0,36,.16,.63],[.45,42,.12,.45],[.9,38,.18,.72],
    [1.35,42,.12,.5],[1.8,36,.16,.65],[2.25,38,.18,.63]]);
  return result.sort((a,b)=>a.time-b.time);
}


const ui = id => document.getElementById(id);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x172537);
const camera = new THREE.PerspectiveCamera(45,1,0.1,100);
scene.add(camera);
const renderer = new THREE.WebGLRenderer({antialias:true});
document.body.append(renderer.domElement);
camera.position.set(0,2,7);
camera.lookAt(0,1,0);
function resize() {
  const height = Math.max(240,innerHeight-document.querySelector('main').offsetHeight);
  renderer.setSize(innerWidth,height);
  camera.aspect=innerWidth/height;
  camera.updateProjectionMatrix();
}
resize();
window.addEventListener('resize',resize);
scene.add(new THREE.HemisphereLight(0xfff4df,0x919cab,2));
function mesh(geometry,color,x,y) {
  const object = new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({color}));
  object.position.set(x,y,0);
  scene.add(object);
  return object;
}
mesh(new THREE.BoxGeometry(12,.3,5),0x9a7452,0,0);
const piano = mesh(new THREE.BoxGeometry(2.5,1,1),0x242831,-2,.7);
for (let i=0;i<12;i++) mesh(new THREE.BoxGeometry(.18,.1,.4),0xf7edda,-3.1+i*.2,1.15).position.z=.52;
const drum = mesh(new THREE.CylinderGeometry(.7,.7,.7,32),0xcd7642,2,.55);
const cello = mesh(new THREE.CapsuleGeometry(.22,.85,4,12),0xba743e,-.55,.9);
const flute = mesh(new THREE.CylinderGeometry(.05,.05,1,12),0xc8cad6,.6,1.04);
flute.rotation.z=Math.PI/2;
// The host animates only a material property. Physics retains its root transforms.
const flash=new THREE.AnimationMixer(drum);
const hitFlash=flash.clipAction(new THREE.AnimationClip('hit',.2,[
  new THREE.NumberKeyframeTrack('.material.emissiveIntensity',[0,.2],[1.5,0])
]));
drum.material.emissive.setHex(0xff944a);
drum.material.emissiveIntensity=0;
hitFlash.setLoop(THREE.LoopOnce,1);
hitFlash.clampWhenFinished=true;
let previousFrame;
renderer.setAnimationLoop(time=>{
  if (previousFrame!==undefined) flash.update(Math.max(0,time-previousFrame)/1000);
  previousFrame=time;
  renderer.render(scene,camera);
});

ui('enable').onclick = async () => {
  ui('enable').disabled=true;
  const listener = new THREE.AudioListener();
  camera.add(listener);
  let host;
  try {
    await listener.context.resume();
    host = await attachNativeScene({scene,camera,renderer,audioListener:listener,autoStart:true});
    const native = host.scene.native;
    for (const [id,object,bus] of [['piano',piano,'music'],['drum',drum,'sfx'],['cello',cello,'music'],['flute',flute,'music']]) {
      native.bindComponent({id,object,audio:true,audioOptions:{bus}});
    }
    const audio=native.audio;
    const files={
      calm:new URL('./calm.wav',import.meta.url),
      bright:new URL('./bright.wav',import.meta.url),
      hit:new URL('./hit.wav',import.meta.url)
    };
    const load = async name => {
      const response=await fetch(files[name]);
      if (!response.ok) throw new Error('无法读取音频 '+name);
      return response.arrayBuffer();
    };
    const [calmBytes,brightBytes,hitBytes]=await Promise.all(Object.keys(files).map(load));
    const [calm,bright,hit]=await Promise.all([audio.loadSlot('piano','calm',calmBytes,{loop:true}),
      audio.loadSlot('piano','bright',brightBytes,{loop:true}),audio.loadSlot('drum','hit',hitBytes.slice(0))]);
    const director=audio.createMusicDirector({calm,bright},{bpm:120});
    ui('calm').onclick=()=>director.transition('calm');
    ui('bright').onclick=()=>director.transition('bright');
    const keyResponse=await fetch(new URL('./key-c4.wav',import.meta.url));
    if (!keyResponse.ok) throw new Error('无法读取中央 C 采样');
    const sampleKey='agentscape.music-hall.sample.v1';
    let storage;
    if (navigator.storage?.getDirectory) {
      try {
        const root=await navigator.storage.getDirectory();
        storage=new WorldStorage(new WorldDirectory(await root.getDirectoryHandle('music-hall',{create:true})));
      } catch { /* Browsers without writable OPFS can still play local samples. */ }
    }
    const openStoredSample=async ref=>{
      const {byteLength}=await storage.describeResource(ref);
      if (byteLength>32*1024*1024) throw new RangeError('采样超过音乐厅的 32 MiB 解码上限');
      const bytes=new Uint8Array(byteLength);
      let offset=0;
      for await (const block of storage.resource(ref)) { bytes.set(block,offset); offset+=block.length; }
      return audio.createSampleInstrument('piano',bytes.buffer);
    };
    let keys=await audio.createSampleInstrument('piano',await keyResponse.arrayBuffer());
    if (storage) {
      try {
        const previous=localStorage.getItem(sampleKey);
        if (previous) {
          const restored=await openStoredSample(JSON.parse(previous));
          keys.dispose();
          keys=restored;
          document.querySelector('output').textContent='已恢复本地钢琴采样';
        }
      } catch { document.querySelector('output').textContent='采样恢复失败，已载入内置音色'; }
    }

    let generation=0, stopMidi=()=>{}, activeBanks=new Map();
    let notes, player, pack;
    const status=document.querySelector('output'), assignments=new Map();
    const tone = (id,waveform) => audio.createInstrument(id,{waveform});
    const fallback = {cello:tone('cello','triangle'),flute:tone('flute','sine')};
    const drumFallback = await audio.createSampleInstrument('drum', hitBytes.slice(0), {rootMidi:36});
    const currentPatch = note => assignments.get(midiTrackKey(note)) || defaultPatch(note);
    const stopTransport=()=>{
      generation++;
      stopMidi();
      stopMidi=()=>{};
      for (const bank of activeBanks.values()) bank.dispose();
      activeBanks.clear();
    };
    function showTracks() {
      const list=ui('tracks');
      list.replaceChildren();
      const unique = new Map();
      for (const note of notes ?? []) if (!unique.has(midiTrackKey(note))) unique.set(midiTrackKey(note),note);
      for (const [track,note] of [...unique].sort((a,b)=>a[1].track-b[1].track)) {
        const row=document.createElement('label'), select=document.createElement('select');
        row.append(document.createTextNode((note.trackName || '音轨 '+(note.track+1))+' · '));
        for (const [id,label] of Object.entries(PATCHES)) {
          const option=document.createElement('option');
          option.value=id;
          option.textContent=pack?.label(id) || label+'（后备）';
          select.append(option);
        }
        select.value=currentPatch(note);
        select.onchange=()=>{stopTransport();assignments.set(track,select.value);status.textContent='已更改音轨音色';};
        row.append(select);
        list.append(row);
      }
    }
    async function startMidi(sequence, finished='MIDI 播放完毕') {
      stopTransport();
      const request=generation;
      const guarded=()=>request===generation;
      const select=currentPatch;
      status.textContent='正在准备 MIDI 音色';
      try {
        player ??= await import('./midi.js');
        if (!guarded()) return;
        const {prepared,covered}=pack ? await pack.prepare(sequence,select,guarded) :
          {prepared:new Map(),covered:new Set()};
        if (!guarded()) return;
        for (const [id,zones] of prepared) {
          activeBanks.set(id,audio.createSampleBankInstrument(id==='drums'?'drum':id,zones));
        }
        const basic = requestNote => {
          const id = select(requestNote);
          // 鼓无对应真采样时只回退已声明的三个基础键，不把旋律键映射成鼓。
          const instrument = id==='drums' ? ([36,38,42].includes(requestNote.midi) ? drumFallback : null) :
            id==='piano' ? keys : fallback[id];
          if (!instrument) return undefined;
          return {play:({midi,velocity,...options})=>instrument.play({...options,
            frequency:440*2**(((id==='drums' ? 36 : midi)-69)/12)})};
        };
        ui('performance').textContent='音色覆盖：'+covered.size+' / '+sequence.length+
          ' 个音符使用实录包，其余使用标明的后备或静音';
        status.textContent='正在播放 MIDI';
        stopMidi=player.playMidi(sequence,note=>covered.has(note)?activeBanks.get(select(note)):basic(note),
          listener.context,()=>{
            if (!guarded()) return;
            stopTransport();
            status.textContent=finished;
          });
      } catch(error) {
        if (guarded()) {stopTransport();status.textContent=error.message;}
      }
    }
    let packRequest=0;
    ui('pack').onchange=async event=>{
      const request=++packRequest, packFiles=Array.from(event.target.files);
      if (!packFiles.length) return;
      stopTransport();
      try {
        const opened=await openInstrumentPack(packFiles,listener.context);
        if (request!==packRequest) return;
        stopTransport();
        pack=opened;
        ui('attribution').textContent=pack.name+' · '+pack.attribution;
        showTracks();
        status.textContent='已载入音色清单：'+pack.name+'（播放时加载采样）';
      } catch(error) {if(request===packRequest) status.textContent=error.message;}
    };
    ui('stop').onclick=()=>{director.stop();stopTransport();status.textContent='已停止播放';};
    ui('replay').onclick=()=>{if (notes) void startMidi(notes);};
    ui('demo').onclick=()=>{
      ui('midi').value='';
      assignments.clear();
      notes=demoNotes();
      showTracks();
      ui('replay').disabled=false;
      void startMidi(notes);
    };
    ui('midi').onchange=async event=>{
      const file=event.target.files[0];
      if (!file) return;
      stopTransport();
      ui('replay').disabled=true;
      try {
        if (file.size>8*1024*1024) throw new Error('MIDI 文件超过 8 MiB 上限');
        player=await import('./midi.js');
        const parsed=player.readMidi(await file.arrayBuffer());
        if (ui('midi').files[0]!==file) return;
        notes=parsed;
        assignments.clear();
        showTracks();
        ui('replay').disabled=false;
        status.textContent=file.name+' · '+notes.length+' 个音符';
      } catch(error) { if(ui('midi').files[0]===file) status.textContent=error.message; }
    };
    ui('sample').onchange=async event=>{
      const file=event.target.files[0];
      if (!file) return;
      try {
        if (file.size>32*1024*1024) throw new RangeError('采样超过音乐厅的 32 MiB 解码上限');
        const ref=storage ? await storage.putResource(blobChunks(file),{format:file.type || 'application/octet-stream'}) : null;
        const next=ref ? await openStoredSample(ref) : await audio.createSampleInstrument('piano',await file.arrayBuffer());
        if (ui('sample').files[0]!==file) { next.dispose(); return; }
        stopTransport();
        keys.dispose();
        keys=next;
        status.textContent='已载入采样 '+file.name;
        if (ref) {
          try { localStorage.setItem(sampleKey,JSON.stringify(ref)); }
          catch { status.textContent+='（仅本次会话）'; }
        }
      } catch(error) { if(ui('sample').files[0]===file) status.textContent=error.message; }
    };
    native.bindComponent({id:'audience',object:camera});
    native.timeline.onCue('sound',cue=>{
      if (cue.source!=='drum' || cue.category!=='drum.hit') return;
      hitFlash.reset().play();
      hit.stop();
      hit.play();
      const heard=native.timeline.observeSounds('audience').find(sound=>sound.source==='drum');
      if (heard) status.textContent='听到鼓声 · 距离 '+heard.distance.toFixed(1)+' 米';
    });
    ui('drum').onclick=()=>native.timeline.schedule(native.timeline.tick+1,{
      kind:'sound',source:'drum',category:'drum.hit',radius:24,ticks:12
    });
    ui('chord').onclick=()=>{
      if (!pack) return [261.63,329.63,392].forEach(frequency=>keys.play({frequency,duration:.75,gain:.18}));
      void startMidi([60,63,66].map(midi=>({time:0,midi,duration:.8,velocity:.55,track:-1,channel:0,program:0})), '钢琴试听完毕');
    };
    ui('position').oninput=()=>{camera.position.x=Number(ui('position').value);};
    ui('volume').oninput=()=>audio.setBusVolume('music',Number(ui('volume').value));
    ui('volume').oninput();
    document.querySelector('fieldset').disabled=false;
    window.addEventListener('pagehide',event=>{ if (!event.persisted) { packRequest++; stopTransport(); host.close(); } });
  } catch(error) {
    host?.close();
    listener.removeFromParent();
    document.querySelector('output').textContent=error.message;
    ui('enable').disabled=false;
  }
};
