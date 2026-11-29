import { WorldStorage, blobChunks } from '../../application/scene/WorldStorage.js';
import { WorldDirectory } from '../../application/scene/WorldDirectory.js';
import * as THREE from 'three';
import { attachNativeScene } from '../../application/native-scene/NativeSceneHost.js';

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
    for (const [id,object,bus] of [['piano',piano,'music'],['drum',drum,'sfx']]) {
      native.bindComponent({id,object,audio:true,audioOptions:{bus}});
    }
    const audio=native.audio;
    const files={
      calm:new URL('./calm.wav',import.meta.url),
      bright:new URL('./bright.wav',import.meta.url),
      hit:new URL('./hit.wav',import.meta.url)
    };
    const load = async (id,name,loop) => {
      const response=await fetch(files[name]);
      if (!response.ok) throw new Error('无法读取音频 '+name);
      return audio.loadSlot(id,name,await response.arrayBuffer(),{loop});
    };
    const [calm,bright,hit]=await Promise.all([load('piano','calm',true),load('piano','bright',true),load('drum','hit',false)]);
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
    let stopMidi=()=>{};
    let notes, player;
    const status=document.querySelector('output');
    ui('stop').onclick=()=>{director.stop();stopMidi();status.textContent='已停止播放';};
    ui('replay').onclick=()=>{
      stopMidi();
      status.textContent='正在播放 MIDI';
      stopMidi=player.playMidi(notes,keys,listener.context,()=>{status.textContent='MIDI 播放完毕';});
    };
    ui('midi').onchange=async event=>{
      const file=event.target.files[0];
      if (!file) return;
      stopMidi();
      ui('replay').disabled=true;
      try {
        player=await import('./midi.js');
        const parsed=player.readMidi(await file.arrayBuffer());
        if (ui('midi').files[0]!==file) return;
        notes=parsed;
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
        stopMidi();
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
    ui('chord').onclick=()=>[261.63,329.63,392].forEach(frequency=>keys.play({frequency,duration:.75,gain:.18}));
    ui('position').oninput=()=>{camera.position.x=Number(ui('position').value);};
    ui('volume').oninput=()=>audio.setBusVolume('music',Number(ui('volume').value));
    ui('volume').oninput();
    document.querySelector('fieldset').disabled=false;
    window.addEventListener('pagehide',event=>{ if (!event.persisted) { stopMidi(); host.close(); } });
  } catch(error) {
    host?.close();
    listener.removeFromParent();
    document.querySelector('output').textContent=error.message;
    ui('enable').disabled=false;
  }
};
