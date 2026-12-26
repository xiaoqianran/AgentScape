import {skillSchema,lesson} from '../music/Practice.mjs';
import {dailyPlan,memorySchema,stageMemory} from './ResidentMemory.mjs';
import * as z from 'zod/v4';
import {destinations} from '../../district.js';

const count=z.int().nonnegative();
const places=destinations.map(([id])=>id);
export const trades=['work_cafe','buy_lamp','place_lamp'];
const action=z.enum([...places,...trades,'practice_piano','stroll','wait','rest']);
export const residentState=z.strictObject({
  piano:skillSchema.optional(),
  memory:memorySchema(action).optional(),
  paused:z.boolean(),energy:count.max(100),enjoyment:count.max(100),next:count,
  calls:count,day:count,history:z.array(z.strictObject({
    minute:count,action,source:z.enum(['rule','model','fallback']),status:z.enum(['verified','blocked'])
  })).max(8)
});
export const initial=()=>({paused:false,energy:85,enjoyment:45,next:0,calls:0,day:0,history:[]});
export function plan(state,minute,location,finance){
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
  const recent=state.history.slice(-3).map(h=>h.action);
  const {allowed,preferred,agenda,carried,avoid,memory}=dailyPlan(state,minute,finance,actions);
  // Free time: prefer neglected destinations over cycling through the first few IDs.
  let choice=preferred;
  if(choice===undefined){
    const free=allowed.filter(a=>!recent.includes(a)&&a!=='wait'&&a!=='rest');
    const visits=a=>memory.today?.done[a]??0;
    const last=a=>memory.lastSuccess[a]??-1;
    free.sort((a,b)=>visits(a)-visits(b)||last(a)-last(b));
    choice=free[0]??allowed.find(a=>!recent.includes(a))??allowed[0];
  }
  return {day,calls,choice,agenda,view:{day,piano:lesson(state.piano),agenda,preferred,carried,avoid,memory,minute,finance,location,energy:state.energy,enjoyment:state.enjoyment,history:state.history,actions:allowed}};
}
export async function choose(plan,policy,signal){
  const {choice,view,calls}=plan;
  if(!policy||view.actions.length===1||calls>=24)return {action:choice,source:'rule'};
  try{
    const value=await policy(view,signal);
    if(value&&Object.keys(value).length===1&&view.actions.includes(value.actionId))
      return {action:value.actionId,source:'model'};
  }catch{/* Transport failure never grants a new action. */}
  return {action:choice,source:'fallback'};
}
export function advance(state,minute,decision,ok,agenda=[],delta=0){
  const {action,source}=decision;
  const clamp=n=>Math.max(0,Math.min(100,n));
  const event={minute,action,source,status:ok?'verified':'blocked'};
  return residentState.parse({...state,memory:stageMemory(state,event,agenda,delta),next:minute+(ok?60:10),
    energy:clamp(state.energy-(ok&&!['wait','rest'].includes(action)?(action==='work_cafe'?24:12):0)),
    enjoyment:clamp(state.enjoyment+(ok&&['music_hall','practice_piano','stroll'].includes(action)?15:-3)),
    history:[...state.history.slice(-7),event]});
}
