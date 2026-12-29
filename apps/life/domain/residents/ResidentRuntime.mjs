import {commitmentsSchema,residentGrowthSchema,residentGrowthChoice,advanceResidentGrowth} from './ResidentCommitments.mjs';
export {withResidentGrowth,assertResidentGrowthScope} from './ResidentCommitments.mjs';
import {behavior,profileSchema,bondSchema} from './ResidentPlanner.mjs';
import {rankActions} from './ResidentUtility.mjs';
import {residentPolicyHistory} from './ResidentPerception.mjs';
import {skillSchema,lesson} from '../music/Practice.mjs';
import {dailyPlan,memorySchema,stageMemory,useKey,useEvidence,isUse} from './ResidentMemory.mjs';
import * as z from 'zod/v4';
import {destinations} from '../../district.js';
import {trades,tradeOpportunities,actionEffects} from '../../districtActivities.js';
import {settleResidentEffect} from './ResidentEffects.mjs';

const count=z.int().nonnegative();
const restPoint=z.strictObject({bone:z.string().max(32),point:z.tuple([z.number().finite(),z.number().finite(),z.number().finite()]),
  supportHit:z.tuple([z.number().finite(),z.number().finite(),z.number().finite()]),supportId:z.string().min(1).max(256).nullable()});
const restEvidence=z.strictObject({targetId:z.string().min(1).max(128),mode:z.enum(['sit','lie']),
  jobs:z.array(z.string().regex(/^job_[0-9a-f-]+$/)).length(3),entry:z.enum(['seated','lying']),exit:z.literal('standing'),
  kind:z.literal('kinematic-supported-posture'),physicsVerified:z.literal(false),loadBearingVerified:z.literal(false),points:z.array(restPoint).min(3).max(6)
}).refine(r=>r.entry===(r.mode==='sit'?'seated':'lying')&&new Set(r.jobs).size===3&&r.points.some(p=>p.bone==='hips'&&p.supportId===r.targetId)&&
  (r.mode!=='lie'||r.points.length===6&&r.points.every(p=>p.supportId===r.targetId)));
const places=destinations.map(([id])=>id);
export {trades};
const action=z.union([z.enum([...places,...trades,'meet_peer','practice_piano','stroll','wait','rest']),useKey]);
export const residentState=z.strictObject({
  goal:z.strictObject({action:z.enum(['practice_piano','meet_peer']),days:count.max(3),target:z.literal(3),lastDay:count.optional()}).optional(),
  commitments:commitmentsSchema.optional(),growth:residentGrowthSchema.optional(),profile:profileSchema.optional(),bond:bondSchema.optional(),
  piano:skillSchema.optional(),
  memory:memorySchema(action).optional(),
  totals:z.strictObject({verified:count,blocked:count}).optional(),
  paused:z.boolean(),energy:count.max(100),enjoyment:count.max(100),next:count,
  calls:count,day:count,history:z.array(z.strictObject({
    minute:count,action,source:z.enum(['rule','model','fallback']),status:z.enum(['verified','blocked']),use:useEvidence.optional(),rest:restEvidence.optional()
  }).refine(e=>isUse(e.action)?!!e.use&&e.use.verified===(e.status==='verified'):e.use===undefined).refine(e=>e.rest===undefined||e.action==='rest'&&e.status==='verified')).max(8)
});
export const initial=()=>({paused:false,energy:85,enjoyment:45,next:0,calls:0,day:0,history:[]});
export function opportunities(state,minute,location,finance,profile){
  const day=Math.floor(minute/1440),calls=day===state.day?state.calls:0;
  const tired=state.energy<=25;
  const actions=tired?[location==='home'?'rest':'home']:
    [...places.filter(p=>p!==location),'stroll','wait',...(location==='home'&&state.energy<90?['rest']:[])];
  const lastDay=state.memory?.days.at(-1);
  const visited=location==='music_hall'||(lastDay?.day===day&&lastDay.done.music_hall);
  if(!tired&&visited&&state.piano?.history.at(-1)?.day!==day)actions.unshift('practice_piano');
  if(!tired)actions.unshift(...tradeOpportunities(finance));
  if(profile && !tired && profile.sociability>0 && state.bond?.lastDay!==day)actions.push('meet_peer');
  const recent=state.history.slice(-3).map(h=>h.action);
  // Break repeated idle behaviour without suppressing required rest or a sole action.
  const last=recent.at(-1);
  if(actions.length>1&&last===recent.at(-2)&&['stroll','wait'].includes(last)){
    const index=actions.indexOf(last);
    if(index>=0)actions.splice(index,1);
  }
  return {day,calls,actions,recent};
}

export function plan(state,minute,location,finance,profile){
  const {day,calls,actions,recent}=opportunities(state,minute,location,finance,profile);
  const {allowed,preferred,agenda,carried,avoid,memory}=dailyPlan(state,minute,finance,actions);
  // Free time: prefer neglected destinations over cycling through the first few IDs.
  const view={day,piano:lesson(state.piano),agenda,preferred,carried,avoid,memory,minute,finance,location,energy:state.energy,enjoyment:state.enjoyment,history:residentPolicyHistory(state.history),actions:allowed};
  if(profile){
    const route=behavior(view,profile,state.bond,state.goal);
    return {day,calls,choice:route[0],agenda:route,view:{...view,agenda:route,preferred:route[0]}};
  }
  let choice=preferred;
  if(choice===undefined){
    const free=allowed.filter(a=>!recent.includes(a)&&a!=='wait'&&a!=='rest');
    const visits=a=>memory.today?.done[a]??0;
    const lastVisit=a=>memory.lastSuccess[a]??-1;
    free.sort((a,b)=>visits(a)-visits(b)||lastVisit(a)-lastVisit(b));
    choice=free[0]??allowed.find(a=>!recent.includes(a))??allowed[0];
  }
  return {day,calls,choice,agenda,view};
}
export const defaultPolicyTimeoutMs=25000;
export const validPolicyTimeout=ms=>Number.isSafeInteger(ms)&&ms>=1&&ms<=60000;

// A stopped wait is not proof that the callback's actual transport stopped.
// Reserve one flight per configured callback (including same-process reopen),
// and retain it until the underlying promise settles, even after cancellation.
const policyFlights=new WeakMap();
export function reservePolicyTransport(policy){
  if(typeof policy!=='function'||policyFlights.has(policy))return null;
  let started=false,finished=false;
  const finish=()=>{
    if(finished)return;finished=true;
    if(policyFlights.get(policy)===lease)policyFlights.delete(policy);
  };
  const lease=Object.freeze({
    start(view,signal,screenObservations){
      if(started||finished)throw Error('LIFE_POLICY_LEASE_INVALID');
      started=true;
      const task=Promise.resolve().then(()=>{
        signal.throwIfAborted();
        // Project once, synchronously in the last delivery turn. A revoke
        // after the local proof read must not leak a detached caption.
        if(screenObservations)view.screenObservations=screenObservations();
        return policy(view,signal);
      });
      task.then(finish,finish); // Consume late rejection; never release on timeout alone.
      return task;
    },
    release(){if(!started)finish();}
  });
  policyFlights.set(policy,lease);
  return lease;
}
export async function choose(plan,policy,signal,{timeoutMs=defaultPolicyTimeoutMs,reservation,screenObservations}={}){
  const {choice,view,calls}=plan;
  if(!validPolicyTimeout(timeoutMs))throw Error('LIFE_POLICY_TIMEOUT_INVALID');
  if(signal?.aborted)return null;
  if(policy==='utility')return {action:rankActions(view,plan.utility)[0].action,source:'rule'};
  if(!policy||view.actions.length===1||calls>=24)return {action:choice,source:'rule'};
  const lease=reservation===undefined?reservePolicyTransport(policy):reservation;
  const fallback={action:choice,source:'fallback'};
  if(!lease)return fallback; // A previous noncooperative flight still owns the slot.
  const request=new AbortController();
  let interrupt;
  const stopped=new Promise(resolve=>{interrupt=resolve;});
  const stop=()=>{interrupt();request.abort();};
  signal?.addEventListener('abort',stop,{once:true});
  const timer=setTimeout(stop,timeoutMs);
  try{
    if(signal?.aborted){stop();return null;}
    // Keep history and approved choices host-owned. Race the actual transport
    // even when the callback never observes its abort signal.
    const value=await Promise.race([lease.start(structuredClone(view),request.signal,screenObservations),stopped]);
    if(signal?.aborted)return null;
    const action=value?.actionId;
    if(!request.signal.aborted&&value&&Object.keys(value).length===1&&view.actions.includes(action))
      return {action,source:'model'};
    if(!request.signal.aborted&&value&&Object.keys(value).length===2&&view.actions.includes(action)){
      const goal=residentGrowthChoice(plan.growth,value.goal);
      if(goal)return {action,source:'model',goal};
    }
  }catch{/* Transport failure never grants a new action. */}
  finally{
    clearTimeout(timer);signal?.removeEventListener('abort',stop);lease.release();
  }
  return signal?.aborted?null:fallback;
}
export function advance(state,minute,decision,ok,agenda=[],delta=0,scope){
  const {action,source}=decision;
  const clamp=n=>Math.max(0,Math.min(100,n));
  const day=Math.floor(minute/1440);
  const bond=ok&&action==='meet_peer'&&state.bond?.lastDay!==day
    ? {affinity:clamp((state.bond?.affinity??0)+10),meetings:(state.bond?.meetings??0)+1,lastDay:day}
    : state.bond;
  const goal=state.goal;
  if(ok&&goal?.action===action&&goal.days<goal.target&&goal.lastDay!==day)
    state={...state,goal:{...goal,days:goal.days+1,lastDay:day}};
  // A saved/plain use receipt is historical data, not a reusable benefit.
  const use=decision.use?{...decision.use}:undefined;
  if(use)delete use.effect;
  const effect=ok&&isUse(action)&&use?.verified===true?settleResidentEffect(decision.use,{
    action,scope,minute,before:state.enjoyment}):undefined;
  if(effect)use.effect=effect;
  const event={minute,action,source,status:ok?'verified':'blocked',...(use?{use}:{}),...(ok&&decision.rest?{rest:decision.rest}:{})};
  const totals={verified:0,blocked:0,...state.totals};
  totals[event.status]++;
  const growth=advanceResidentGrowth(state,decision,ok,scope);
  return residentState.parse({...state,totals,...(growth?{growth}:{}),...(bond?{bond}:{}),memory:stageMemory(state,event,agenda,delta,scope),next:minute+(ok?60:10),
    energy:clamp(state.energy-(ok?(actionEffects[action]?.energy??12):0)+(event.rest?actionEffects.rest.recovery:0)),
    enjoyment:isUse(action)?(effect?.after??state.enjoyment):clamp(state.enjoyment+(ok?(actionEffects[action]?.enjoyment??-3):-3)),
    history:[...state.history.slice(-7),event]});
}
