import {stable,fnv1a} from '../../../foundation/TraceRecorder.js';
import {missionGoalSchema,missionProgressSchema,validMissionProgress} from './NpcMission.js';
import {teamGoalSchema,teamProgressSchema,validTeamProgress} from './NpcTeamCoordinator.js';
import {npcRepairHistorySchema,validRepairHistory} from './NpcRepair.js';

export const REPLAY_MAX_EVENTS=256;
export const REPLAY_MAX_CHARS=2_000_000;
const MAX_CHECKPOINT_CHARS=500_000;
const digest=value=>fnv1a(stable(value));
const clone=value=>JSON.parse(JSON.stringify(value));
const size=value=>JSON.stringify(value).length;
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const fail=reason=>Object.assign(new Error(reason),{code:reason});
const actorMap=actors=>new Map(actors.map(a=>[a.actorId,a]));
const sorted=map=>[...map.values()].sort((a,b)=>a.actorId.localeCompare(b.actorId));
const validActors=actors=>Array.isArray(actors)&&actors.length<=64&&actors.every(a=>
  a&&typeof a.actorId==='string'&&a.actorId.length>0&&a.actorId.length<=128&&a.state&&
  ['mission','team'].includes(a.state.config?.goal?.kind))&&new Set(actors.map(a=>a.actorId)).size===actors.length;
function validProjection(actor){
  const s=actor.state,goal=s.config.goal;
  if(typeof actor.active!=='boolean'||typeof s.config.enabled!=='boolean'||typeof s.outcome!=='string')return false;
  if(s.repairHistory!==undefined&&(!npcRepairHistorySchema.safeParse(s.repairHistory).success||!validRepairHistory(s)))return false;
  if(goal.kind==='mission')return s.teamProgress===undefined&&missionGoalSchema.safeParse(goal).success&&
    missionProgressSchema.safeParse(s.missionProgress).success&&validMissionProgress(goal,s.missionProgress);
  return s.missionProgress===undefined&&teamGoalSchema.safeParse(goal).success&&
    teamProgressSchema.safeParse(s.teamProgress).success&&validTeamProgress(goal,s.teamProgress);
}
const checkpoint=(seq,tick,hash,actors)=>{
  const base={seq,tick,hash,actors};
  return {...base,digest:digest(base)};
};
function applyChanges(map,event){
  if(!Array.isArray(event.changes)||!event.changes.length||event.changes.length>64||
    new Set(event.changes.map(c=>c.actorId)).size!==event.changes.length)throw fail('REPLAY_INVALID_CHANGES');
  for(const change of event.changes){
    const old=map.get(change.actorId)??null;
    if(digest(old)!==change.before||change.after?.actorId!==change.actorId&&change.after!==null)
      throw fail('REPLAY_PRECONDITION_MISMATCH');
    if(change.after!==null&&!validActors([change.after]))throw fail('REPLAY_INVALID_ACTORS');
    if(change.after===null){if(!old)throw fail('REPLAY_INVALID_REMOVAL');map.delete(change.actorId);}
    else map.set(change.actorId,change.after);
  }
  if(!validActors(sorted(map)))throw fail('REPLAY_INVALID_ACTORS');
}
function reconstruct(archive,at){
  if(archive?.schema!=='agentscape.npc-replay'||archive.schemaVersion!==1||
    !['recording','stopped','world-boundary','capacity','capture-error'].includes(archive.status)||
    !Array.isArray(archive.events)||archive.events.length>REPLAY_MAX_EVENTS||size(archive)>REPLAY_MAX_CHARS)
    throw fail('REPLAY_INVALID_ARCHIVE');
  const {digest:expected,...base}=archive.checkpoint??{};
  if(!integer(base.seq)||!integer(base.tick)||!validActors(base.actors)||!base.actors.every(validProjection)||digest(base)!==expected||
    (base.seq===0?base.hash!==null:typeof base.hash!=='string')||archive.dropped!==base.seq)
    throw fail('REPLAY_INVALID_CHECKPOINT');
  const map=actorMap(base.actors);
  let previous=base.hash,seq=base.seq,tick=base.tick;
  let requested=at===seq?clone(sorted(map)):null,requestedTick=at===seq?tick:null;
  for(const event of archive.events){
    const {hash,...body}=event;
    if(body.seq!==seq+1||!integer(body.tick)||body.tick<tick||body.previousHash!==previous||digest(body)!==hash)
      throw fail('REPLAY_EVENT_INTEGRITY');
    applyChanges(map,event);
    if(event.changes.some(c=>c.after&&!validProjection(c.after)))throw fail('REPLAY_INVALID_PROJECTION');
    seq=event.seq;tick=event.tick;previous=hash;
    if(seq===at){requested=clone(sorted(map));requestedTick=tick;}
  }
  if(archive.lastSeq!==seq||archive.lastHash!==previous)throw fail('REPLAY_TAIL_MISMATCH');
  if(at!==undefined&&!requested)throw fail('REPLAY_SEQUENCE_NOT_RETAINED');
  return {seq:at??seq,tick:at===undefined?tick:requestedTick,actors:requested??clone(sorted(map))};
}
export function verifyNpcReplay(archive){
  try{const state=reconstruct(archive);return {ok:true,lastSeq:state.seq,lastTick:state.tick,dropped:archive.dropped};}
  catch(error){return {ok:false,reason:error.code??'REPLAY_INVALID_ARCHIVE'};}
}
export const replayNpcAt=(archive,seq)=>reconstruct(archive,seq);
export function diffNpcReplay(archive,from,to){
  const a=replayNpcAt(archive,from),b=replayNpcAt(archive,to),before=actorMap(a.actors),after=actorMap(b.actors);
  return [...new Set([...before.keys(),...after.keys()])].sort().flatMap(actorId=>{
    const old=before.get(actorId)??null,next=after.get(actorId)??null;
    return stable(old)===stable(next)?[]:[{actorId,kind:!old?'added':!next?'removed':'changed',before:old,after:next}];
  });
}

/** Explicit session-local journal. Only canonical task projections; no
 * renderer, full-world snapshots, or replayed physics commands. */
export class NpcReplayJournal{
  constructor({maxEvents=REPLAY_MAX_EVENTS,maxChars=REPLAY_MAX_CHARS}={}){
    this.maxEvents=Math.min(REPLAY_MAX_EVENTS,Math.max(1,maxEvents));
    this.maxChars=Math.min(REPLAY_MAX_CHARS,Math.max(1000,maxChars));
    this.archive=null;this.current=new Map();this.eventChars=0;
  }
  get recording(){return this.archive?.status==='recording';}
  start(tick,actors){
    if(this.recording)throw fail('REPLAY_ALREADY_RECORDING');
    if(!integer(tick)||!validActors(actors))throw fail('REPLAY_INVALID_ACTORS');
    const initial=clone(sorted(actorMap(actors))),base=checkpoint(0,tick,null,initial);
    if(size(base)>Math.min(MAX_CHECKPOINT_CHARS,this.maxChars-512))throw fail('REPLAY_CHECKPOINT_TOO_LARGE');
    this.archive={schema:'agentscape.npc-replay',schemaVersion:1,status:'recording',checkpoint:base,
      events:[],dropped:0,lastSeq:0,lastHash:null};
    this.current=actorMap(initial);this.eventChars=0;
    return this.read();
  }
  stop(reason='stopped'){if(this.recording)this.archive.status=reason;}
  read(){return this.archive?clone(this.archive):null;}
  capture(tick,actors){
    if(!this.recording)return;
    try{
      if(!integer(tick)||tick<(this.archive.events.at(-1)?.tick??this.archive.checkpoint.tick)||!validActors(actors))
        throw fail('REPLAY_INVALID_CAPTURE');
      const next=actorMap(actors);
      if(size(sorted(next))>Math.min(MAX_CHECKPOINT_CHARS,this.maxChars-512)){this.stop('capacity');return;}
      const changes=[];
      for(const actorId of [...new Set([...this.current.keys(),...next.keys()])].sort()){
        const before=this.current.get(actorId)??null,after=next.get(actorId)??null;
        if(JSON.stringify(before)!==JSON.stringify(after))changes.push({actorId,before:digest(before),after:after===null?null:clone(after)});
      }
      if(!changes.length)return;
      const body={seq:this.archive.lastSeq+1,tick,previousHash:this.archive.lastHash,changes};
      const event={...body,hash:digest(body)},chars=size(event)+1;
      // A single oversized transition becomes a new checkpoint rather than
      // leaving a partial event. Its omission is explicit in dropped.
      this.archive.events.push(event);this.eventChars+=chars;
      for(const change of changes){if(change.after===null)this.current.delete(change.actorId);else this.current.set(change.actorId,change.after);}
      this.archive.lastSeq=event.seq;this.archive.lastHash=event.hash;
      while(this.archive.events.length>this.maxEvents||
        (this.archive.events.length&&size(this.archive.checkpoint)+this.eventChars+512>this.maxChars)){
        const removed=this.archive.events.shift(),map=actorMap(this.archive.checkpoint.actors);
        applyChanges(map,removed);this.eventChars-=size(removed)+1;
        this.archive.checkpoint=checkpoint(removed.seq,removed.tick,removed.hash,sorted(map));
        this.archive.dropped=removed.seq;
      }
    }catch{this.stop('capture-error');}
  }
}
