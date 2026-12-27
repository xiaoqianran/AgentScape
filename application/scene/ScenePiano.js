import * as THREE from 'three';
import {getGrandPianoGeometry} from '../../modules/rendering/geometry/GrandPiano.js';
import {createRehearsalPiano} from '../../modules/world/content/PianoInstrument.js';
import {managedHostWorld} from './ManagedHostBindings.js';
import {registerHostResidentDevice} from '../../modules/world/runtime/ProjectCapabilities.js';

const fail=code=>Object.assign(new Error(code),{code});
const verified=job=>job.status==='succeeded'&&job.result?.verification?.status==='verified';
const validMidi=midi=>Number.isInteger(midi)&&midi>=21&&midi<=108;
const validVelocity=velocity=>Number.isFinite(velocity)&&velocity>=0&&velocity<=1;

/** Trusted host wiring. No new asset, renderer, audio clock or permission. */
export function mountScenePiano(scene,{actorId,id,label='三角钢琴',makeTransport}={}) {
  if(typeof actorId!=='string'||!actorId)throw fail('MUSIC_ACTOR_REQUIRED');
  if(typeof id!=='string'||!id)throw fail('PIANO_ID_REQUIRED');
  const world=managedHostWorld(scene);
  const motionOnly=makeTransport==null;
  const physical=scene.inspectPhysics({id});
  if(physical.source!=='solver'||physical.bodyType!=='fixed'||physical.colliderCount<1)throw fail('MUSIC_PIANO_PHYSICS_REQUIRED');
  const target=()=>{
    const record=world.store.has(id)?world.store.get(id):null;
    return record?.active===false?null:record?.object;
  };
  const geometry=()=>getGrandPianoGeometry(target());
  if(!geometry())throw fail('PIANO_GEOMETRY_REQUIRED');

  let piano, audioLease, removeStep, enabling, stopDisposing, stopStore, scoreRevision=0, closed=false,focused=false,pressing=false;
  const current=()=>piano?.object===target()?piano:null;
  const read=()=>{
    const instrument=current();
    const state=instrument?.read()??{revision:0,audioMode:'unavailable',audioLabel:'请启用空间音频',pack:null,lastPress:null,
      keys:[]};
    return {...state,scoreRevision:instrument?scoreRevision:0,
      performance:!motionOnly&&state.audioMode!=='unavailable'?instrument.scorePlayer().read():null};
  };
  const localPosition=new THREE.Vector3();
  const near=(actor,object)=>{
    if(closed||actor!==actorId||!object||object!==target())return false;
    // Query the solver directly, without materializing the whole actor list.
    if(!world.store.has(actor))return false;
    const performer=world.store.get(actor);
    if(performer.active===false||performer.manifest?.type!=='agent')return false;
    const position=world.physics.getPosition(actor);
    if(!position)return false;
    const p=object.worldToLocal(localPosition.fromArray(position));
    return Math.abs(p.x)<=.95&&p.z>=.65&&p.z<=2.05&&Math.abs(p.y)<=.35;
  };
  function releaseInstrument(){
    removeStep?.();removeStep=null;
    piano?.dispose();piano=null;
    audioLease?.release();audioLease=null;
    scoreRevision=0;
  }
  async function executeKey({midi,velocity},{object,signal}){
    pressing=true;
    let unsubscribe;
    try{
      if(motionOnly&&!current()){
        releaseInstrument();
        piano=createRehearsalPiano(THREE,{id,object,motionOnly:true});
      }
      const instrument=current();
      if(!instrument)throw fail('PIANO_GEOMETRY_REQUIRED');
      if(motionOnly)unsubscribe=scene.subscribeSimulationStep(dt=>instrument.update(dt));
      // Check the arm proxy against the current world on every stroke tick.
      const contact=tip=>{
        if(!near(actorId,object)||!tip)return false;
        const shoulder=world.physics.getPosition(actorId);
        shoulder[1]+=1.15;
        const end=tip.toArray();
        // Includes the navigation stop tolerance and forward lean of the standing proxy.
        if(Math.hypot(...end.map((n,i)=>n-shoulder[i]))>1.65)return false;
        return !world.physics.raycast(shoulder,end,{excludeIds:[actorId,id]});
      };
      return await instrument.pressKey(midi,velocity,{signal,contact});
    }finally{unsubscribe?.();pressing=false;}
  }
  const removeEntity=scene.registerEntity({id,label,attachTo:'runtime',read});
  let removeAction,removePlay;
  try{
    const keyAction={
      target:id,name:'press_key',
      description:motionOnly?'靠近钢琴，按 MIDI 21–108 的一枚实体琴键。只验证键程与回弹，不输出声音。':
        '站在琴键前，按 MIDI 21–108 的一枚实体琴键；音频启用后真实键程触发音源。',
      parameters:{type:'object',properties:{midi:{type:'integer',minimum:21,maximum:108},velocity:{type:'number',minimum:0,maximum:1}},required:['midi','velocity'],additionalProperties:false},
      available:({actor,object})=>!pressing&&near(actor,object)&&Boolean(motionOnly?geometry():current()?.audioReady()),
      execute:executeKey,
      verify:({args,before,after,value})=>{
        const proof=after.lastPress;
        const key=after.keys.find(item=>item.midi===args.midi);
        const ok=Boolean(value&&proof&&key&&value.revision===before.revision+1&&after.revision===value.revision&&
          proof.revision===value.revision&&value.source===id&&proof.source===id&&
          value.keyId===id+':key:'+args.midi&&value.midi===args.midi&&value.velocity===args.velocity&&
          value.travel>=.006&&value.released===true&&proof.released===true&&key.travel<1e-6&&
          (motionOnly?value.timbre==='silent'&&value.peak>=value.travel:
            typeof value.startedAt==='number'&&['sample-pack','open-grand'].includes(value.timbre)));
        return {verified:ok,kind:motionOnly?'entity-key-travel':'entity-key-travel-and-spatial-audio',note:value,physicsVerified:false};
      }
    };
    const record=world.store.get(id);
    // Only the native motion-only built-in provider is reviewed for role use.
    // Audio transport, external scores and ordinary project callbacks stay owner-only.
    const actor=world.store.has(actorId)?world.store.get(actorId):null;
    removeAction=motionOnly&&record.assetId==='grand_piano'&&record.manifest?.source?.kind==='builtin'&&
      actor?.manifest?.type==='agent'&&actor.active!==false
      ?registerHostResidentDevice(world.projectCapabilities,'piano-key',keyAction,{actorId}):scene.registerAction(keyAction);
    if(!motionOnly)removePlay=scene.registerAction({
      target:id,name:'play_score',description:'靠近钢琴，自动演奏已导入乐谱。一次操作即可，不需要逐键输入。',
      parameters:{type:'object',properties:{},additionalProperties:false},
      available:({actor,object})=>Boolean(scoreRevision>0&&current()&&near(actor,object)&&!piano.scorePlayer().read().playing),
      execute:()=>{piano.scorePlayer().play();return {scoreRevision};},
      verify:({value,after})=>({verified:after.scoreRevision===value.scoreRevision&&after.performance?.playing===true,
        kind:'score-transport-started',scoreRevision:value.scoreRevision})
    });
    stopStore=world.store.observe((key,record)=>{
      if(key===id&&piano&&record?.object!==piano.object)releaseInstrument();
    });
    stopDisposing=world.events.on('world.disposing',dispose);
  }catch(error){dispose();throw error;}
  async function enableAudio(){
    if(motionOnly)throw fail('PIANO_AUDIO_REQUIRED');
    if(closed)throw fail('MUSIC_CLOSED');
    if(current()){await audioLease.listener.context.resume();return read();}
    if(enabling)return enabling;
    releaseInstrument();
    enabling=(async()=>{
      const lease=await scene.enableSpatialAudio(id,{bus:'music',refDistance:8,rolloffFactor:.5});
      let next;
      try{
        if(closed||lease.object!==target())throw fail('MUSIC_CLOSED');
        next=createRehearsalPiano(THREE,{id,object:lease.object});
        await next.bindAudio(lease.audio,lease.listener,makeTransport);next.scorePlayer().route(focused);
        if(closed||lease.object!==target())throw fail('MUSIC_CLOSED');
        removeStep=scene.subscribeSimulationStep(dt=>next.update(dt));
        audioLease=lease;
        piano=next;
        return read();
      }catch(error){next?.dispose();lease.release();throw error;}
    })();
    try{return await enabling;}finally{enabling=null;}
  }
  async function approach(){
    const object=target();
    if(!near(actorId,object)){
      const position=object.localToWorld(new THREE.Vector3(0,0,1.7)).toArray();
      const reached=await scene.waitJob(scene.interact({actor:actorId,action:'navigate',position}).id);
      if(!verified(reached)||!near(actorId,object))throw fail('MUSIC_APPROACH_FAILED');
    }
  }
  function loadScore(score,onFrame){
    if(!current()||closed||motionOnly)throw fail('PIANO_AUDIO_REQUIRED');
    const player=piano.scorePlayer();player.load(score);piano.onFrame(onFrame??(()=>{}));scoreRevision++;
    return player.read();
  }
  async function playScore(){
    if(!scoreRevision||!current()||closed)throw fail('MUSIC_SCORE_REQUIRED');
    await approach();
    const job=await scene.waitJob(scene.interact({actor:actorId,action:'invoke',target:id,name:'play_score',source:'project',args:{}}).id);
    if(!verified(job))throw fail('MUSIC_PLAY_UNVERIFIED');
    return job;
  }
  function control(action,value){
    if(!current()||closed||motionOnly||!['pause','seek','volume','rate'].includes(action))throw fail('MUSIC_CONTROL_INVALID');
    const player=piano.scorePlayer();player[action](value);return player.read();
  }
  async function pressKey(midi=60,velocity=.7){
    if(!validMidi(midi)||!validVelocity(velocity))throw fail('MUSIC_NOTE_INVALID');
    if(closed||!current()||read().audioMode==='unavailable')throw fail('PIANO_AUDIO_REQUIRED');
    await approach();
    const job=await scene.waitJob(scene.interact({actor:actorId,action:'invoke',target:id,name:'press_key',source:'project',args:{midi,velocity}}).id);
    if(!verified(job))throw fail('MUSIC_PLAY_UNVERIFIED');
    return job;
  }
  async function loadSamplePack(files){
    if(!current()||closed)throw fail('PIANO_AUDIO_REQUIRED');
    return piano.loadSamplePack(files);
  }
  function dispose(){
    if(closed)return;
    closed=true;
    stopDisposing?.();stopStore?.();removePlay?.();removeAction?.();removeEntity();
    releaseInstrument();
  }
  return {setFocused(value){focused=Boolean(value);if(!motionOnly)current()?.scorePlayer().route(focused);},enableAudio,pressKey,loadScore,playScore,control,read,loadSamplePack,dispose};
}

/** Public owner/local key mechanism, with no ambient audio or dependency on Life. */
export function mountScenePianoKeys(scene,{id,actorId,label}){
  const {read,dispose}=mountScenePiano(scene,{id,actorId,label});
  return Object.freeze({read,dispose});
}
