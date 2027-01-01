import * as z from 'zod/v4';
import {districtAgenda,districtPreferred} from '../../districtActivities.js';
import {canonicalJson} from '../../../../foundation/canonicalJson.js';
import {purposeKey} from '../../../../modules/world/spec/ObjectPurposes.js';

const count=z.int().nonnegative();
const dayOf=minute=>Math.floor(minute/1440),maxUses=64;
const dynamic=key=>key.startsWith('use:');
const key='[A-Za-z][A-Za-z0-9_-]{0,63}',version='\\d{1,6}\\.\\d{1,6}\\.\\d{1,6}';
// Multi-slot offers add the remaining concrete entity IDs in recipe slot order.
export const useKey=z.string().regex(new RegExp('^use:'+key+':'+key+'@'+version+'(?::'+key+'){0,7}$'))
  .refine(action=>{const parts=action.split(':'),targets=[parts[1],...parts.slice(3)];return new Set(targets).size===targets.length;});
export const isUse=action=>typeof action==='string'&&dynamic(action);
export const jobId=/^job_[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const effect=z.strictObject({kind:z.literal('resident-game-rule'),policyId:z.string().regex(new RegExp('^'+key+'$')),
  policySha256:z.string().regex(/^[a-f0-9]{64}$/),recipeSha256:z.string().regex(/^[a-f0-9]{64}$/),
  requiredCheck:z.string().min(1).max(80),jobId:z.string().regex(jobId),worldRevision:count,worldTick:count,
  requested:z.int().min(1).max(20),before:count.max(100),after:count.max(100),actual:count.max(20)
}).refine(e=>e.after===Math.min(100,e.before+e.requested)&&e.actual===e.after-e.before);
export const useEvidence=z.discriminatedUnion('verified',[
  z.strictObject({verified:z.literal(true),jobs:z.array(z.string().min(1).max(256)).min(1).max(16),effect:effect.optional(),discovery:z.discriminatedUnion('kind',[
      z.strictObject({kind:z.literal('experiment'),need:purposeKey}),
      z.strictObject({kind:z.literal('reproduction'),need:purposeKey,teacher:purposeKey})
    ]).optional()})
    .refine(use=>!use.effect||use.jobs.includes(use.effect.jobId)),
  z.strictObject({verified:z.literal(false),reason:z.string().min(1).max(160),stepReason:z.string().regex(/^[A-Z][A-Z0-9_]{0,100}$/).optional()})
]);

// A compact, optional historical index for committed dynamic uses. The full
// typed evidence is small (actual SceneJobController IDs are fixed-length
// UUIDs), not an authorization, live observation or a replayable command.
const episodeLimit=64,episodeMinutes=30*1440;
const actualJobIds=use=>!use.verified||use.jobs.every(id=>jobId.test(id))&&new Set(use.jobs).size===use.jobs.length;
const episode=z.strictObject({minute:count,action:useKey,source:z.enum(['rule','model','fallback']),
  status:z.enum(['verified','blocked']),use:useEvidence,physicsTicks:count.optional()}).refine(e=>
  e.use.verified===(e.status==='verified')&&actualJobIds(e.use));
const episodeIndex=z.strictObject({version:z.literal(1),worldKey:z.uuid(),actorId:z.string().regex(new RegExp('^'+key+'$')),
  events:z.array(episode).min(1).max(episodeLimit)}).refine(({events})=>{
  const jobs=events.flatMap(e=>e.use.verified?e.use.jobs:[]);
  return events.length>0&&events.every((e,i)=>!i||e.minute>events[i-1].minute)&&
    events.at(-1).minute-events[0].minute<=episodeMinutes&&new Set(jobs).size===jobs.length;
});
const matchesScope=(index,scope)=>scope&&index.worldKey===scope.worldKey&&index.actorId===scope.actorId;
const validMinute=n=>Number.isSafeInteger(n)&&n>=0;
const fail=code=>Object.assign(new Error(code),{code});

function sameOutcome(a,b){
  if(a.action!==b.action||a.source!==b.source||a.status!==b.status||a.physicsTicks!==b.physicsTicks||a.use?.verified!==b.use.verified)return false;
  return b.use.verified?a.use.jobs?.length===b.use.jobs.length&&a.use.jobs.every((id,i)=>id===b.use.jobs[i])&&
    canonicalJson(a.use.effect??null)===canonicalJson(b.use.effect??null)&&canonicalJson(a.use.discovery??null)===canonicalJson(b.use.discovery??null):
    a.use.reason===b.use.reason&&a.use.stepReason===b.use.stepReason;
}

// Called in the trusted host before opening a checkpoint, and before a write.
// Existing legacy summaries/history aren't retroactively made into evidence.
export function assertUseEpisodeScope(state,scope){
  if(!state)return;
  if(!validMinute(scope?.gameMinute))throw fail('LIFE_MEMORY_SCOPE_MISMATCH');
  const day=dayOf(scope.gameMinute),index=state.memory?.useEpisodes;
  if(state.lastProposalRejection?.minute>scope.gameMinute||state.history.some(e=>e.minute>scope.gameMinute)||state.memory?.days.some(row=>row.day>day)||
    Object.values(state.memory?.milestones??{}).some(seen=>seen>day))throw fail('LIFE_MEMORY_FUTURE');
  if(!index)return;
  if(!matchesScope(index,scope))throw fail('LIFE_MEMORY_SCOPE_MISMATCH');
  const latest=index.events.at(-1).minute;
  if(latest>scope.gameMinute)throw fail('LIFE_MEMORY_FUTURE');
  if(!state.history.length||latest>Math.max(...state.history.map(e=>e.minute)))
    throw fail('LIFE_MEMORY_HISTORY_MISMATCH');
  for(const event of state.history){
    const indexed=index.events.find(e=>e.minute===event.minute);
    if(indexed?!sameOutcome(event,indexed):isUse(event.action)&&event.minute>=index.events[0].minute)
      throw fail('LIFE_MEMORY_HISTORY_MISMATCH');
  }
}

const windowStart=now=>Math.max(0,now-episodeMinutes);
const windowEvents=(index,now)=>index.events.filter(e=>e.minute>=windowStart(now)&&e.minute<=now);

// The committed index ages on every actual resident outcome, including a
// normal wait or rest. Merely advancing the wall clock does not write a save.
function appendEpisode(memory,event,scope){
  const previous=memory.useEpisodes,using=isUse(event.action);
  if(!scope||!previous&&!using)return;
  if(!validMinute(scope.gameMinute)||event.minute!==scope.gameMinute)
    throw fail('LIFE_MEMORY_FUTURE');
  if(previous&&!matchesScope(previous,scope))throw fail('LIFE_MEMORY_SCOPE_MISMATCH');
  if(previous&&event.minute<=previous.events.at(-1).minute)throw fail('LIFE_MEMORY_ORDER');
  const retained=previous?windowEvents(previous,scope.gameMinute):[];
  if(using)memory.useEpisodes={version:1,worldKey:scope.worldKey,actorId:scope.actorId,
    events:[...retained.slice(-(episodeLimit-1)),event]};
  else if(!retained.length)delete memory.useEpisodes;
  else if(retained.length!==previous.events.length)memory.useEpisodes={...previous,events:retained};
}

// Owner/own-resident views use the same clock window, even between writes.
// The enclosing host detaches its returned state; never mutate the checkpoint.
export function residentMemoryView(memory,scope){
  const index=memory?.useEpisodes;
  if(!index)return memory;
  const retained=matchesScope(index,scope)&&validMinute(scope.gameMinute)?windowEvents(index,scope.gameMinute):[];
  if(retained.length===index.events.length)return memory;
  const {useEpisodes,...view}=memory;
  return retained.length?{...view,useEpisodes:{...index,events:retained}}:view;
}

// Read as of game time; a newer observation cannot be used to answer an
// earlier decision. Only the host supplies the authoritative upper bound and
// resident/world identity. A scoped index must never be read in another scope.
export function lastUseEpisode(state,action,minute,scope){
  if(!validMinute(minute)||scope&&(!validMinute(scope.gameMinute)||minute>scope.gameMinute))return null;
  const floor=windowStart(scope?.gameMinute??minute);
  if(minute<floor)return null;
  const index=state.memory?.useEpisodes;
  if(index&&!matchesScope(index,scope))return null;
  let latest=null;
  for(const event of [...(index?.events??[]),...state.history]){
    if(event.action!==action||!validMinute(event.minute)||event.minute>minute||event.minute<floor||
      !['verified','blocked'].includes(event.status)||!useEvidence.safeParse(event.use).success||
      event.use.verified!==(event.status==='verified')||!actualJobIds(event.use))continue;
    if(!latest||event.minute>latest.minute)latest=event;
  }
  return latest?structuredClone(latest):null;
}
const bounded=values=>{const keys=Object.keys(values);return keys.length<=maxUses||keys.filter(dynamic).length<=maxUses;};
// Fixed actions retain their original lifetime semantics. Only the newest 64
// distinct dynamic keys per bucket are retained, regardless of world size.
function write(bucket,key,value){
  if(dynamic(key)){
    delete bucket[key];
    if(Object.keys(bucket).length>=maxUses){
      const uses=Object.keys(bucket).filter(dynamic);
      if(uses.length>=maxUses)delete bucket[uses[0]];
    }
  }
  bucket[key]=value;
}
export function memorySchema(action){
  const counts=z.partialRecord(action,count).refine(bounded);
  const daily=z.strictObject({day:count,done:counts,blocked:counts,partial:z.boolean(),
    earned:count,spent:count,unfinished:z.array(action).max(5)});
  return z.strictObject({days:z.array(daily).max(30),pending:z.array(action).max(5),
    milestones:counts,useEpisodes:episodeIndex.optional()});
}

// Only committed, typed outcomes enter memory. Legacy saves have at most eight
// recent events and no historical balance deltas, so mark their summaries partial.
function append(memory,event,delta,partial){
  const day=dayOf(event.minute);
  let row=memory.days.at(-1);
  if(row?.day!==day){
    row={day,done:{},blocked:{},earned:0,spent:0,partial,unfinished:[]};
    memory.days.push(row);
    if(memory.days.length>30)memory.days.shift();
  }
  const ok=event.status==='verified',bucket=ok?row.done:row.blocked;
  write(bucket,event.action,(bucket[event.action]??0)+1);
  if(ok){
    write(memory.milestones,event.action,day);
    row.earned+=Math.max(0,delta);
    row.spent+=Math.max(0,-delta);
  }
  return row;
}

function recall(state){
  if(state.memory)return state.memory;
  const memory={days:[],pending:[],milestones:{}};
  for(const event of state.history)append(memory,event,0,true);
  return memory;
}

function recentDays(memory,day){
  const today=memory.days.find(r=>r.day===day);
  const yesterday=memory.days.find(r=>r.day===day-1);
  return {today,yesterday,lastSuccess:memory.milestones};
}

export function recentMemory(state,day){
  return recentDays(recall(state),day);
}

export function dailyPlan(state,minute,finance,actions){
  const memory=recall(state),day=dayOf(minute);
  const recent=recentDays(memory,day),{today,yesterday}=recent;
  const agenda=districtAgenda(state,day,finance,actions,today);
  const carried=memory.pending.filter(a=>agenda.includes(a));
  const recentBlocks=new Set();
  for(const event of state.history){
    if(event.status==='blocked'&&minute-event.minute<60)recentBlocks.add(event.action);
  }
  const avoid=[],remaining=[];
  for(const action of actions){
    const blocked=action!=='rest'&&(recentBlocks.has(action)||
      (!today&&yesterday?.blocked[action]&&!yesterday.done[action]));
    (blocked?avoid:remaining).push(action);
  }
  const allowed=remaining.length?remaining:actions;
  const priorities=agenda.filter(a=>allowed.includes(a));
  const preferred=districtPreferred(priorities,yesterday,finance);
  const relevant=[];
  for(let i=memory.days.length-1;i>=0&&relevant.length<2;i--){
    const row=memory.days[i];
    if(agenda.some(a=>row.blocked[a]||row.done[a]))relevant.unshift(row);
  }
  return {agenda,carried,preferred,allowed,avoid,
    memory:{...recent,relevant}};
}

function recordOutcome(memory,event,agenda,delta,scope){
  appendEpisode(memory,event,scope);
  const row=append(memory,event,delta,false);
  const pending=agenda.filter(a=>event.status!=='verified'||a!==event.action);
  if(event.status==='blocked')pending.unshift(event.action);
  memory.pending=[...new Set(pending)].slice(0,5);
  row.unfinished=[...memory.pending];
  return memory;
}

export function remember(state,event,agenda,delta){
  return recordOutcome(structuredClone(recall(state)),event,agenda,delta);
}

// Internal to ResidentRuntime: the subsequent schema parse validates and detaches
// this snapshot. Copy only fields recordOutcome can write before that parse.
export function stageMemory(state,event,agenda,delta,scope){
  if(scope)assertUseEpisodeScope(state,scope);
  const previous=recall(state),days=previous.days.slice(),last=days.at(-1);
  if(last?.day===dayOf(event.minute)){
    days[days.length-1]={...last,done:{...last.done},blocked:{...last.blocked}};
  }
  return recordOutcome({...previous,days,milestones:{...previous.milestones}},event,agenda,delta,scope);
}
