import { openInstrumentPack } from '../music-hall/instrument-pack.js';

const FIRST = 59, LAST = 67;
const WHITE_WIDTH = .024;
const TRIGGER_TRAVEL = .006;
const NOTE_SECONDS = .55;
const BLACK = new Set([1,3,6,8,10]);
const silent = '无可用空间音频';
const synthetic = '合成后备音色（非施坦威实录）';
const err = (code, message) => Object.assign(new Error(message), { code });

function decorate(THREE, object, id) {
  const materials = [], geometries = [];
  const material = options => {
    const next = new THREE.MeshStandardMaterial(options);
    materials.push(next);
    return next;
  };
  const lacquer = material({color:0x211d22, metalness:.23, roughness:.2});
  const edge = material({color:0x362a29, metalness:.15, roughness:.42});
  const wood = material({color:0x7c4e30, roughness:.5});
  const brass = material({color:0xbd9455, metalness:.66, roughness:.33});
  const fabric = material({color:0x453247, roughness:.95});
  const ivory = material({color:0xf5eada, roughness:.39});
  const ebony = material({color:0x161619, roughness:.36});
  const mesh = (geometry, finish, x, y, z, parent=object, addGeometry=true) => {
    if (addGeometry) geometries.push(geometry);
    const instance = new THREE.Mesh(geometry, finish);
    instance.castShadow = instance.receiveShadow = true;
    instance.position.set(x,y,z);
    parent.add(instance);
    return instance;
  };
  const box = (w,h,d,finish,x,y,z,parent=object) =>
    mesh(new THREE.BoxGeometry(w,h,d),finish,x,y,z,parent);
  // Rounded bentside case. The units are metres; the open player side is local +Z.
  const outline = new THREE.Shape();
  outline.moveTo(-.72,-.26);
  outline.lineTo(.72,-.26);
  outline.lineTo(.72,.52);
  outline.bezierCurveTo(.72,1.05,.46,1.10,.39,1.43);
  outline.bezierCurveTo(.36,1.59,.25,1.66,.07,1.66);
  outline.lineTo(-.53,1.66);
  outline.quadraticCurveTo(-.72,1.66,-.72,1.46);
  outline.closePath();
  const caseGeometry = new THREE.ExtrudeGeometry(outline,{
    depth:.25, bevelEnabled:true, bevelSize:.02, bevelThickness:.015, bevelSegments:2, curveSegments:20
  });
  mesh(caseGeometry,lacquer,0,.70,0).rotation.x=-Math.PI/2;
  const lid = new THREE.ExtrudeGeometry(outline,{
    depth:.035, bevelEnabled:false, curveSegments:20
  });
  mesh(lid,edge,0,.97,0).rotation.x=-Math.PI/2;
  box(1.46,.12,.31,edge,0,.66,.31);
  for (const x of [-.68,.68]) box(.10,.12,.28,lacquer,x,.73,.35);
  const stand=box(.61,.23,.028,lacquer,0,1.08,.12);
  stand.rotation.x=-.2;
  for (const [x,z] of [[-.61,.24],[.61,.24],[-.34,-1.44]]) {
    mesh(new THREE.CylinderGeometry(.052,.034,.61,12),lacquer,x,.36,z);
    mesh(new THREE.CylinderGeometry(.045,.045,.04,12),brass,x,.04,z);
  }
  for (const x of [-.095,0,.095]) box(.037,.028,.125,brass,x,.071,.36);
  const benchTop=box(.68,.07,.30,fabric,0,.255,.91);
  benchTop.name='piano_bench_top';
  for (const x of [-.29,.29]) for (const z of [.793,1.027]) box(.045,.22,.045,wood,x,.11,z);
  const seatAnchor = new THREE.Object3D();
  seatAnchor.name='piano_bench_anchor';
  seatAnchor.position.set(0,.29,.91);
  object.add(seatAnchor);

  const keys = new Map();
  const whiteKey = new THREE.BoxGeometry(.0225,.015,.178);
  const blackKey = new THREE.BoxGeometry(.014,.025,.112);
  geometries.push(whiteKey,blackKey);
  let whites=0;
  for (let midi=21; midi<=108; midi++) {
    const black=BLACK.has(midi%12);
    const x=(whites-26+(black?0:.5))*WHITE_WIDTH;
    if (!black) whites++;
    const pivot=new THREE.Group();
    pivot.name=id+':key:'+midi;
    pivot.position.set(x,black?.779:.763,.265);
    object.add(pivot);
    const length=black?.112:.178;
    mesh(black?blackKey:whiteKey,black?ebony:ivory,0,0,length/2,pivot,false);
    if (midi<FIRST || midi>LAST) continue;
    const tip=new THREE.Object3D();
    tip.position.set(0,0,length*.94);
    pivot.add(tip);
    keys.set(midi,{id:pivot.name,pivot,tip,black,rest:pivot.position.y});
  }
  object.updateMatrixWorld(true);
  return {keys,benchTop,seatAnchor,disposeGeometry() {
    for (const geometry of geometries) geometry.dispose();
    for (const finish of materials) finish.dispose();
  }};
}

/** Instrument motion is project-defined, not finger contact or a Rapier force assertion. */
export function createRehearsalPiano(THREE,{id='piano',position=[0,0,0],yaw=0}={}) {
  const object=new THREE.Group();
  object.name=id;
  object.position.fromArray(position);
  object.rotation.y=yaw;
  const {keys,benchTop,seatAnchor,disposeGeometry}=decorate(THREE,object,id);
  const scratch=new THREE.Vector3();
  const pulses=new Map(), voices=new Map();
  const keyIds=Object.freeze(Object.fromEntries([...keys].map(([midi,key])=>[midi,key.id])));
  let audio, context, fallback, bank, pack, covered=new Set(), preparing=0;
  let revision=0, lastPress=null, disposed=false;
  const audible=()=>Boolean(fallback && context?.state==='running' && !disposed);
  const travel=key=>Math.max(0,key.rest-object.worldToLocal(key.tip.getWorldPosition(scratch)).y);

  function bindAudio(nativeAudio,listener) {
    if (disposed) throw err('PIANO_DISPOSED','钢琴已关闭');
    if (audio) return;
    if (!listener?.context) throw err('PIANO_AUDIO_REQUIRED','缺少场景 AudioListener');
    const instrument=nativeAudio.createInstrument(id,{waveform:'triangle'});
    audio=nativeAudio;
    context=listener.context;
    fallback=instrument;
  }

  async function loadSamplePack(fileList) {
    if (!audio || disposed) throw err('PIANO_AUDIO_REQUIRED','请先启用钢琴的空间音频');
    const requested=++preparing;
    const current=()=>requested===preparing && !disposed;
    const opened=await openInstrumentPack(fileList,context);
    const notes=Array.from({length:(LAST-FIRST+1)*128},(_,i)=>({
      midi:FIRST+Math.floor(i/128), velocity:(i%128)/127
    }));
    const prepared=await opened.prepare(notes,()=> 'piano',current);
    if (!current()) throw err('PIANO_PACK_CANCELLED','更早的音色准备已取消');
    const zones=prepared.prepared.get('piano');
    if (!zones?.length) throw err('PIANO_PACK_UNAVAILABLE','所选目录没有任何中央琴键的匹配音色');
    const next=audio.createSampleBankInstrument(id,zones);
    bank?.dispose();
    bank=next;
    covered=new Set();
    notes.forEach((note,index)=>{ if(prepared.covered.has(note)) covered.add(index); });
    pack={name:opened.name, attribution:opened.attribution, label:opened.label('piano')};
    return {...pack,coverage:covered.size,total:notes.length};
  }

  function release(midi,pulse,error) {
    pulse.key.pivot.rotation.x=0;
    pulses.delete(midi);
    pulse.signal?.removeEventListener('abort',pulse.cancel);
    if (error) {
      if (pulse.voice) {
        pulse.voice.stop();
        voices.delete(pulse.voice);
      }
      if (pulse.receipt) pulse.receipt.cancelled=true;
      pulse.reject(error);
    } else {
      pulse.receipt.released=true;
      pulse.resolve({...pulse.receipt});
    }
  }

  async function pressKey(midi,velocity=.7,{signal}={}) {
    if (disposed) throw err('PIANO_DISPOSED','钢琴已关闭');
    const key=keys.get(midi);
    if (!key) throw err('PIANO_NOTE_UNAVAILABLE','本场景可按键号为 MIDI 59–67');
    if (typeof velocity!=='number' || !Number.isFinite(velocity) || velocity<0 || velocity>1)
      throw err('PIANO_VELOCITY_INVALID','按键力度必须在 0 到 1 之间');
    if (signal?.aborted) throw err('PIANO_KEY_CANCELLED','演奏动作已取消');
    if (!audible()) throw err('PIANO_AUDIO_REQUIRED','请先启用场景声音');
    if (pulses.has(midi)) throw err('PIANO_KEY_BUSY','该琴键还未回弹');
    return new Promise((resolve,reject)=>{
      const pulse={key,velocity,elapsed:0,previous:travel(key),signal,resolve,reject};
      pulse.cancel=()=>release(midi,pulse,err('PIANO_KEY_CANCELLED','演奏动作已取消'));
      pulses.set(midi,pulse);
      signal?.addEventListener('abort',pulse.cancel,{once:true});
    });
  }

  function update(dt) {
    if (disposed || !Number.isFinite(dt) || dt<=0) return;
    for (const [voice,end] of voices) if (end<=context.currentTime) voices.delete(voice);
    for (const [midi,pulse] of pulses) {
      pulse.elapsed+=Math.min(dt,.05);
      const t=pulse.elapsed, level=t<.07?t/.07:t<.14?1:Math.max(0,1-(t-.14)/.12);
      pulse.key.pivot.rotation.x=level*((pulse.key.black?.105:.067)+pulse.velocity*.02);
      const measured=travel(pulse.key);
      if (!pulse.receipt && pulse.previous<TRIGGER_TRAVEL && measured>=TRIGGER_TRAVEL) {
        if (!audible()) {release(midi,pulse,err('PIANO_AUDIO_REQUIRED','按键时音频上下文不可用')); continue;}
        const recorded=covered.has((midi-FIRST)*128+Math.round(pulse.velocity*127));
        const instrument=recorded?bank:fallback;
        const startedAt=context.currentTime+.005;
        try {
          const voice=instrument.play({midi, velocity:pulse.velocity, startAt:startedAt,
            duration:NOTE_SECONDS, gain:.08+.14*pulse.velocity});
          if (voice?.entityId!==id || typeof voice.stop!=='function') {
            voice?.stop?.();
            throw err('PIANO_AUDIO_UNVERIFIED','空间音源回执无效');
          }
          pulse.voice=voice;
          voices.set(voice,startedAt+NOTE_SECONDS);
          lastPress=pulse.receipt={revision:++revision, keyId:pulse.key.id, midi,
            velocity:pulse.velocity, travel:measured, source:id,
            timbre:recorded?'sample-pack':'synthetic', startedAt, released:false,
            physicsVerified:false};
        } catch (error) {release(midi,pulse,error); continue;}
      }
      pulse.previous=measured;
      if (t>=.26) {
        release(midi,pulse,pulse.receipt?null:err('PIANO_KEY_TRAVEL_UNVERIFIED','按键未达到实际行程阈值'));
      }
    }
  }

  function read() {
    return {
      revision, audioMode:!audible()?'unavailable':bank?'sample-pack':'synthetic',
      audioLabel:!audible()?silent:pack?.label??synthetic,
      pack:pack?{...pack,coverage:covered.size,total:(LAST-FIRST+1)*128}:null,
      lastPress:lastPress?{...lastPress}:null,
      keys:[...keys].map(([midi,key])=>({id:key.id,midi,black:key.black,travel:travel(key)}))
    };
  }

  function stop() {
    const error=err('PIANO_KEY_CANCELLED','演奏动作已取消');
    for (const [midi,pulse] of pulses) release(midi,pulse,error);
    for (const voice of voices.keys()) voice.stop();
    voices.clear();
  }

  function dispose() {
    if (disposed) return;
    disposed=true;
    preparing++;
    stop();
    fallback?.dispose();
    bank?.dispose();
    disposeGeometry();
  }

  function keyPoint(midi) {
    const key=keys.get(midi);
    if (!key) return null;
    return key.pivot.localToWorld(new THREE.Vector3(0,key.black ? .0125 : .0075,key.tip.position.z));
  }
  return {object,benchTop,seatAnchor,keyIds,keyPoint,bindAudio,loadSamplePack,pressKey,update,read,stop,dispose};
}
