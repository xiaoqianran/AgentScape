import { openInstrumentPack } from './InstrumentPack.js';
import {createGrandPianoGeometry,getGrandPianoGeometry} from '../../rendering/geometry/GrandPiano.js';

const FIRST = 21, LAST = 108;
const TRIGGER_TRAVEL = .006;
const NOTE_SECONDS = .55;
const silent = '无可用空间音频';
const modeled = 'Open Grand · Lune Physical 物理建模钢琴';
const err = (code, message) => Object.assign(new Error(message), { code });

export function keyAngle(black,velocity,t){
  // Closed-form critically damped travel with a velocity-dependent attack.
  const response=x=>1-(1+x)*Math.exp(-x);
  const rate=34+18*velocity;
  const level=t<.07?response(Math.max(0,t)*rate)/response(.07*rate):
    t<.14?1:Math.max(0,1-response((t-.14)*70)/response(.12*70));
  return level*((black?.105:.067)+velocity*.02);
}

/** Instrument motion is project-defined, not finger contact or a Rapier force assertion. */
export function createRehearsalPiano(THREE,{id='piano',position=[0,0,0],yaw=0,object:hostObject=null,motionOnly=false}={}) {
  const geometry=hostObject?getGrandPianoGeometry(hostObject):createGrandPianoGeometry(THREE,{id,position,yaw});
  if(!geometry)throw err('PIANO_GEOMETRY_REQUIRED','钢琴实体缺少真实琴键');
  const {object,keys,benchTop,seatAnchor,disposeGeometry}=geometry;
  // The runtime owns installed asset geometry; the standalone example owns its own.
  const keyId=midi=>id+':key:'+midi;

  const scratch=new THREE.Vector3();
  const pulses=new Map(), voices=new Map();
  const keyIds=Object.freeze(Object.fromEntries([...keys].map(([midi])=>[midi,keyId(midi)])));
  let audio, context, transport, output, bank, pack, covered=new Set(), preparing=0;
  let revision=0, lastPress=null, disposed=false;
  const audible=()=>Boolean(transport && context?.state==='running' && !disposed);
  const travel=key=>Math.max(0,key.rest-object.worldToLocal(key.tip.getWorldPosition(scratch)).y);

  let lastKeys=new Set(),lastPedals=new Set(),onFrame=()=>{};
  function animate(keysDown,pedalsDown,state,motion) {
    for(const midi of new Set([...lastKeys,...keysDown.keys(),...(motion?.keys()??[])])){
      if(pulses.has(midi))continue;
      const key=keys.get(midi),velocity=(keysDown.get(midi)??0)/127;
      const pose=motion?.get(midi);
      key.pivot.rotation.x=motion?(pose?.key??0)*(key.black?.112:.065):(velocity?keyAngle(key.black,velocity,.1):0);
      geometry.setHammer(midi,key.pivot.position.x,motion?(pose?.hammer??0):velocity);
    }
    for(const cc of new Set([...lastPedals,...pedalsDown.keys()]))geometry.pedals.get(cc).rotation.x=(pedalsDown.get(cc)??0)*.18;
    lastKeys=new Set([...keysDown.keys(),...(motion?.keys()??[])]);lastPedals=new Set(pedalsDown.keys());onFrame(state);
  }

  async function bindAudio(nativeAudio,listener,makeTransport) {
    if(disposed)throw err('PIANO_DISPOSED','钢琴已关闭');
    if(transport)return;
    if(!listener?.context)throw err('PIANO_AUDIO_REQUIRED','缺少场景 AudioListener');
    if(typeof makeTransport!=='function')throw err('PIANO_TRANSPORT_REQUIRED','缺少钢琴音源构造器');
    let next,ended=false;
    const lease=nativeAudio.attachInstrumentOutput(id,()=>{ended=true;next?.dispose();if(transport===next)transport=null;});
    try{
      next=await makeTransport(listener.context,lease.input,animate,lease.stereoInput);
      if(disposed||ended){next.dispose();throw err('PIANO_DISPOSED','钢琴已关闭');}
      audio=nativeAudio;context=listener.context;transport=next;output=lease;
    }catch(error){lease.release();throw error;}
  }

  function scorePlayer(){if(!transport)throw err('PIANO_AUDIO_REQUIRED','请先启用声音');return transport;}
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

  async function pressKey(midi,velocity=.7,{signal,contact}={}) {
    if (disposed) throw err('PIANO_DISPOSED','钢琴已关闭');
    const key=keys.get(midi);
    if (!key) throw err('PIANO_NOTE_UNAVAILABLE','可演奏范围为 MIDI 21–108');
    if (typeof velocity!=='number' || !Number.isFinite(velocity) || velocity<0 || velocity>1)
      throw err('PIANO_VELOCITY_INVALID','按键力度必须在 0 到 1 之间');
    if (signal?.aborted) throw err('PIANO_KEY_CANCELLED','演奏动作已取消');
    if (!motionOnly&&!audible()) throw err('PIANO_AUDIO_REQUIRED','请先启用场景声音');
    if (pulses.has(midi)) throw err('PIANO_KEY_BUSY','该琴键还未回弹');
    return new Promise((resolve,reject)=>{
      const pulse={key,velocity,contact,elapsed:0,previous:travel(key),signal,resolve,reject};
      pulse.cancel=()=>release(midi,pulse,err('PIANO_KEY_CANCELLED','演奏动作已取消'));
      pulses.set(midi,pulse);
      signal?.addEventListener('abort',pulse.cancel,{once:true});
    });
  }

  function update(dt) {
    if (disposed || !Number.isFinite(dt) || dt<=0) return;
    transport?.update();
    for (const [voice,end] of voices) if (end<=context.currentTime) voices.delete(voice);
    for (const [midi,pulse] of pulses) {
      if(pulse.contact&&!pulse.contact(keyPoint(midi))){
        release(midi,pulse,err('PIANO_CONTACT_LOST','琴键超出触及范围或手部路径受阻'));continue;
      }
      pulse.elapsed+=Math.min(dt,.05);
      const t=pulse.elapsed;
      pulse.key.pivot.rotation.x=keyAngle(pulse.key.black,pulse.velocity,t);
      const measured=travel(pulse.key);
      const keySpeed=Math.max(0,(measured-pulse.previous)/Math.min(dt,.05));
      if(motionOnly){
        pulse.peak=Math.max(pulse.peak??0,measured);
        if(!pulse.receipt&&measured>=TRIGGER_TRAVEL){
          lastPress=pulse.receipt={revision:++revision,keyId:keyId(midi),midi,velocity:pulse.velocity,
            travel:measured,keySpeed,source:id,timbre:'silent',onset:t,released:false,physicsVerified:false};
        }
        if(pulse.receipt)pulse.receipt.peak=pulse.peak;
      }
      if (!motionOnly && !pulse.receipt && pulse.previous<TRIGGER_TRAVEL && measured>=TRIGGER_TRAVEL) {
        if (!audible()) {release(midi,pulse,err('PIANO_AUDIO_REQUIRED','按键时音频上下文不可用')); continue;}
        const recorded=covered.has((midi-FIRST)*128+Math.round(pulse.velocity*127));

        const startedAt=context.currentTime+.005;
        try {
          const voice=recorded?bank.play({midi,velocity:pulse.velocity,startAt:startedAt,duration:NOTE_SECONDS,gain:.08+.14*pulse.velocity}):
            {entityId:id,stop:transport.strike(midi,Math.max(1,Math.round(pulse.velocity*127)),startedAt,NOTE_SECONDS)};
          if (voice?.entityId!==id || typeof voice.stop!=='function') {
            voice?.stop?.();
            throw err('PIANO_AUDIO_UNVERIFIED','空间音源回执无效');
          }
          pulse.voice=voice;
          voices.set(voice,startedAt+NOTE_SECONDS);
          lastPress=pulse.receipt={revision:++revision, keyId:keyId(midi), midi,
            velocity:pulse.velocity, travel:measured,keySpeed, source:id,
            timbre:recorded?'sample-pack':'open-grand', startedAt, released:false,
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
      revision, audioMode:!audible()?'unavailable':bank?'sample-pack':'open-grand',
      audioLabel:!audible()?silent:pack?.label??modeled,
      pack:pack?{...pack,coverage:covered.size,total:(LAST-FIRST+1)*128}:null,
      lastPress:lastPress?{...lastPress}:null,
      keys:[...keys].map(([midi,key])=>({id:keyId(midi),midi,black:key.black,travel:travel(key)}))
    };
  }

  function stop() {
    transport?.pause();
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
    output?.release();
    bank?.dispose();
    if(!hostObject)disposeGeometry();
  }

  function keyPoint(midi) {
    const key=keys.get(midi);
    if (!key) return null;
    return key.pivot.localToWorld(new THREE.Vector3(0,key.black ? .0125 : .0075,key.tip.position.z));
  }
  return {object,benchTop,seatAnchor,keyIds,keyPoint,bindAudio,audioReady:audible,scorePlayer,onFrame(fn){onFrame=fn;},loadSamplePack,pressKey,update,read,stop,dispose};
}
