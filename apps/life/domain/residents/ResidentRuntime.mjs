import {behavior,profileSchema,bondSchema} from './ResidentPlanner.mjs';
import {useKey,useEvidence,isUse} from './ResidentAffordances.mjs';
import {rankActions} from './ResidentUtility.mjs';
import {skillSchema,lesson} from '../music/Practice.mjs';
import {dailyPlan,memorySchema,stageMemory} from './ResidentMemory.mjs';
import * as z from 'zod/v4';
import {destinations} from '../../district.js';

const count=z.int().nonnegative();
const places=destinations.map(([id])=>id);
export const trades=['work_cafe','buy_lamp','place_lamp'];
const action=z.union([z.enum([...places,...trades,'meet_peer','practice_piano','stroll','wait','rest']),useKey]);
export const residentState=z.strictObject({
  goal:z.strictObject({action:z.enum(['practice_piano','meet_peer']),days:count.max(3),target:z.literal(3),lastDay:count.optional()}).optional(),
  profile:profileSchema.optional(),bond:bondSchema.optional(),
  piano:skillSchema.optional(),
  memory:memorySchema(action).optional(),
  totals:z.strictObject({verified:count,blocked:count}).optional(),
  paused:z.boolean(),energy:count.max(100),enjoyment:count.max(100),next:count,
  calls:count,day:count,history:z.array(z.strictObject({
    minute:count,action,source:z.enum(['rule','model','fallback']),status:z.enum(['verified','blocked']),use:useEvidence.optional()
  }).refine(e=>isUse(e.action)?!!e.use&&e.use.verified===(e.status==='verified'):e.use===undefined)).max(8)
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
  if(!tired&&finance){
    if(finance.canWork&&!finance.canPlace&&!finance.canBuy)actions.unshift('work_cafe');
    if(finance.canBuy)actions.unshift('buy_lamp');
    if(finance.canPlace)actions.unshift('place_lamp');
  }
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
  const view={day,piano:lesson(state.piano),agenda,preferred,carried,avoid,memory,minute,finance,location,energy:state.energy,enjoyment:state.enjoyment,history:state.history,actions:allowed};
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
export async function choose(plan,policy,signal){
  const {choice,view,calls}=plan;
  if(policy==='utility')return {action:rankActions(view,plan.utility)[0].action,source:'rule'};
  if(!policy||view.actions.length===1||calls>=24)return {action:choice,source:'rule'};
  try{
    // Keep the resident's history, memory and approved choices host-owned.
    const value=await policy(structuredClone(view),signal);
    const action=value?.actionId;
    if(value&&Object.keys(value).length===1&&view.actions.includes(action))
      return {action,source:'model'};
  }catch{/* Transport failure never grants a new action. */}
  return {action:choice,source:'fallback'};
}
export function advance(state,minute,decision,ok,agenda=[],delta=0){
  const {action,source}=decision;
  const clamp=n=>Math.max(0,Math.min(100,n));
  const day=Math.floor(minute/1440);
  const bond=ok&&action==='meet_peer'&&state.bond?.lastDay!==day
    ? {affinity:clamp((state.bond?.affinity??0)+10),meetings:(state.bond?.meetings??0)+1,lastDay:day}
    : state.bond;
  const goal=state.goal;
  if(ok&&goal?.action===action&&goal.days<goal.target&&goal.lastDay!==day)
    state={...state,goal:{...goal,days:goal.days+1,lastDay:day}};
  const event={minute,action,source,status:ok?'verified':'blocked',...(decision.use?{use:decision.use}:{})};
  const totals={verified:0,blocked:0,...state.totals};
  totals[event.status]++;
  return residentState.parse({...state,totals,...(bond?{bond}:{}),memory:stageMemory(state,event,agenda,delta),next:minute+(ok?60:10),
    energy:clamp(state.energy-(ok&&!['wait','rest'].includes(action)?(action==='work_cafe'?24:12):0)),
    enjoyment:isUse(action)?state.enjoyment:clamp(state.enjoyment+(ok&&['music_hall','practice_piano','meet_peer','stroll'].includes(action)?15:-3)),
    history:[...state.history.slice(-7),event]});
}
