import * as THREE from 'three';
import {createRehearsalPiano} from '../../../../modules/world/content/PianoInstrument.js';

export const pianoId='music_hall_piano';
const fail=code=>Object.assign(new Error(code),{code});
const verified=job=>job.status==='succeeded'&&job.result?.verification?.status==='verified';
const validMidi=midi=>Number.isInteger(midi)&&midi>=59&&midi<=67;
const validVelocity=velocity=>Number.isFinite(velocity)&&velocity>=0&&velocity<=1;

/**
 * Mount the actual managed grand-piano instance in the Life world. The project
 * action is owner/local, evaluated against the actual actor solver pose. The
 * note controller advances on the same simulation clock as locomotion.
 */
export function mountLifeMusicHall(scene,{actorId,id=pianoId,motionOnly=false}={}) {
  if(typeof actorId!=='string'||!actorId)throw fail('MUSIC_ACTOR_REQUIRED');
  const physical=scene.inspectPhysics({id});
  if(physical.source!=='solver'||physical.bodyType!=='fixed'||physical.colliderCount<1)throw fail('MUSIC_PIANO_PHYSICS_REQUIRED');
  let piano, audioLease, removeStep, enabling, closed=false;
  const read=()=>piano?.read()??{revision:0,audioMode:'unavailable',audioLabel:'请启用空间音频',pack:null,lastPress:null,keys:[]};
  const near=actor=>{
    if(closed||actor!==actorId||!piano)return false;
    const position=scene.actors().agents.find(item=>item.id===actor)?.position;
    if(!position)return false;
    const p=piano.object.worldToLocal(new THREE.Vector3(...position));
    return Math.abs(p.x)<=.95&&p.z>=.65&&p.z<=2.05&&Math.abs(p.y)<=.35;
  };
  const removeEntity=scene.registerEntity({id,label:'音乐厅三角钢琴',attachTo:'runtime',read});
  let removeAction;
  try{
    removeAction=scene.registerAction({
      target:id,name:'press_key',description:'站在琴键前，按 MIDI 59–67 的一枚实体琴键；音频启用后真实键程触发音源。',
      parameters:{type:'object',properties:{midi:{type:'integer',minimum:59,maximum:67},velocity:{type:'number',minimum:0,maximum:1}},required:['midi','velocity'],additionalProperties:false},
      available:({actor,object})=>{
        if(motionOnly&&!piano&&actor===actorId&&object){
          piano=createRehearsalPiano(THREE,{id,object,motionOnly:true});
          removeStep=scene.subscribeSimulationStep(dt=>piano.update(dt));
        }
        return Boolean(piano&&object===piano.object&&near(actor)&&(motionOnly||read().audioMode!=='unavailable'));
      },
      execute:({midi,velocity},{signal})=>piano.pressKey(midi,velocity,{signal}),
      verify:({args,before,after,value})=>{
        const proof=after.lastPress;
        const key=after.keys.find(item=>item.midi===args.midi);
        const ok=Boolean(value&&proof&&key&&value.revision===before.revision+1&&after.revision===value.revision&&
          proof.revision===value.revision&&value.source===id&&proof.source===id&&
          value.keyId===id+':key:'+args.midi&&value.midi===args.midi&&value.velocity===args.velocity&&
          value.travel>=.006&&value.released===true&&proof.released===true&&key.travel<1e-6&&
          (motionOnly?value.timbre==='silent'&&value.peak>=value.travel:
            typeof value.startedAt==='number'&&['sample-pack','synthetic'].includes(value.timbre)));
        return {verified:ok,kind:motionOnly?'entity-key-travel':'entity-key-travel-and-spatial-audio',note:value,physicsVerified:false};
      }
    });
  }catch(error){removeEntity();throw error;}
  async function enableAudio(){
    if(motionOnly)throw fail('PIANO_AUDIO_REQUIRED');
    if(closed)throw fail('MUSIC_CLOSED');
    if(piano){await audioLease.listener.context.resume();return read();}
    if(enabling)return enabling;
    enabling=(async()=>{
      const lease=await scene.enableSpatialAudio(id,{bus:'music',refDistance:8,rolloffFactor:.5});
      let next;
      try{
        if(closed)throw fail('MUSIC_CLOSED');
        next=createRehearsalPiano(THREE,{id,object:lease.object});
        next.bindAudio(lease.audio,lease.listener);
        removeStep=scene.subscribeSimulationStep(dt=>next.update(dt));
        audioLease=lease;
        piano=next;
        return read();
      }catch(error){next?.dispose();lease.release();throw error;}
    })();
    try{return await enabling;}finally{enabling=null;}
  }
  async function pressKey(midi=60,velocity=.7){
    if(!validMidi(midi)||!validVelocity(velocity))throw fail('MUSIC_NOTE_INVALID');
    if(closed||!piano||read().audioMode==='unavailable')throw fail('PIANO_AUDIO_REQUIRED');
    if(!near(actorId)){
      const position=piano.object.localToWorld(new THREE.Vector3(0,0,1.7)).toArray();
      const reached=await scene.waitJob(scene.interact({actor:actorId,action:'navigate',position}).id);
      if(!verified(reached)||!near(actorId))throw fail('MUSIC_APPROACH_FAILED');
    }
    const job=await scene.waitJob(scene.interact({actor:actorId,action:'invoke',target:id,name:'press_key',source:'project',args:{midi,velocity}}).id);
    if(!verified(job))throw fail('MUSIC_PLAY_UNVERIFIED');
    return job;
  }
  async function loadSamplePack(files){
    if(!piano||closed)throw fail('PIANO_AUDIO_REQUIRED');
    return piano.loadSamplePack(files);
  }
  function dispose(){
    if(closed)return;
    closed=true;
    removeAction?.();removeEntity();
    removeStep?.();
    piano?.dispose();audioLease?.release();
  }
  return {enableAudio,pressKey,read,loadSamplePack,dispose};
}
