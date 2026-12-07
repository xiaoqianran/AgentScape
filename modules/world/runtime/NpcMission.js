import {z} from 'zod';
import {resourceWaitSchema,resourceFailure,RESOURCE_WAIT_LIMIT} from './NpcResourceWait.js';

export const npcIdSchema=z.string().min(1).max(128);
export const npcPositionSchema=z.tuple([z.number().finite().min(-10000).max(10000),z.number().finite().min(-10000).max(10000),z.number().finite().min(-10000).max(10000)]);
const id=npcIdSchema,position=npcPositionSchema;
const unique=items=>new Set(items).size===items.length;
const dependencies=z.array(id).max(15).refine(unique).default([]);
const sourceSupport=z.object({targetId:id,surfaceId:id}).strict();
const goalSchema=z.discriminatedUnion('kind',[
  z.object({id,kind:z.literal('visit'),dependsOn:dependencies,destinations:z.array(position).min(1).max(8).refine(values=>unique(values.map(v=>JSON.stringify(v)))),
    tolerance:z.number().finite().min(.2).max(1).default(.3),carrying:id.optional()}).strict(),
  z.object({id,kind:z.literal('observe'),dependsOn:dependencies,targetId:id,maxAttempts:z.number().int().min(1).max(8).default(3)}).strict(),
  z.object({id,kind:z.literal('actuate'),dependsOn:dependencies,targetId:id,action:id,partName:id.optional(),maxAttempts:z.number().int().min(1).max(8).default(3)}).strict(),
  z.object({id,kind:z.literal('pickup'),dependsOn:dependencies,targetId:id,fromSupport:sourceSupport.optional(),maxAttempts:z.number().int().min(1).max(8).default(3)}).strict().refine(g=>!g.fromSupport||g.fromSupport.targetId!==g.targetId,'Pickup source and payload must differ'),
  z.object({id,kind:z.literal('place'),dependsOn:dependencies,targetId:id,objectId:id,surfaceId:id.optional(),maxAttempts:z.number().int().min(1).max(8).default(3)}).strict().refine(g=>g.targetId!==g.objectId,'Object and support must differ')
]);
export function acyclic(goals){
  const byId=new Map(goals.map(goal=>[goal.id,goal])),visiting=new Set(),done=new Set();
  if(byId.size!==goals.length)return false;
  const visit=id=>{
    if(done.has(id))return true;
    if(visiting.has(id)||!byId.has(id))return false;
    visiting.add(id);
    if(!byId.get(id).dependsOn.every(visit))return false;
    visiting.delete(id);done.add(id);return true;
  };
  return goals.every(goal=>visit(goal.id));
}
export const missionGoalSchema=z.object({kind:z.literal('mission'),goals:z.array(goalSchema).min(1).max(16).refine(acyclic,'Mission dependencies must form a DAG')}).strict();
const failure=z.enum(['unreachable','blocked','error','not-visible','position-unverified','timeout','target-removed','action-unverified','action-unsupported','carry-unverified','resource-timeout','resource-deadlock']);
const carryEvidence=z.object({objectId:id,position,anchorError:z.number().finite().min(0).max(.12),attachment:z.literal('kinematic-anchor'),graspVerified:z.literal(false)}).strict();
const evidence=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('visit'),destinationIndex:z.number().int().min(0).max(7),position,carry:carryEvidence.optional()}).strict(),
  z.object({kind:z.literal('observe'),targetId:id,position}).strict(),
  z.object({kind:z.literal('actuate'),targetId:id,partName:id,action:id,jointType:z.enum(['prismatic','revolute']),
    coordinate:z.number().finite(),target:z.number().finite(),settled:z.literal(true)}).strict(),
  z.object({kind:z.literal('pickup'),targetId:id,carry:carryEvidence,sourceSupport:sourceSupport.extend({contactVerified:z.literal(true),position}).optional()}).strict(),
  z.object({kind:z.literal('place'),targetId:id,objectId:id,surfaceId:id,position,settled:z.literal(true),contactVerified:z.literal(true)}).strict()
]);
export const missionProgressSchema=z.array(z.object({
  id,failedAttempts:z.number().int().min(0).max(8),triedDestinations:z.array(z.number().int().min(0).max(7)).max(8).refine(unique),
  evidence:evidence.nullable(),lastFailure:failure.nullable(),resourceWait:resourceWaitSchema.optional()
}).strict()).min(1).max(16);

export const initMission=goal=>goal.goals.map(({id})=>({id,failedAttempts:0,triedDestinations:[],evidence:null,lastFailure:null}));
export const missionGoalTargets=g=>g.kind==='visit'?(g.carrying?[g.carrying]:[]):g.kind==='place'?[g.targetId,g.objectId]:g.kind==='pickup'&&g.fromSupport?[g.targetId,g.fromSupport.targetId]:[g.targetId];
export const missionTargets=goal=>goal.goals.flatMap(missionGoalTargets);
export const atDestination=(own,destination,tolerance)=>position.safeParse(own).success&&
  Math.hypot(own[0]-destination[0],own[2]-destination[2])<=tolerance&&Math.abs(own[1]-destination[1])<=.42;
const exhausted=(goal,entry)=>(entry.lastFailure==='target-removed'||resourceFailure(entry.lastFailure))||entry.failedAttempts>=(goal.kind==='visit'?goal.destinations.length:goal.maxAttempts);

/** A mission records achieved events, not a conjunction of current poses.
 * Status is derived from evidence and immutable goal dependencies. */
export function missionView(goal,progress){
  const indices=new Map(goal.goals.map((item,i)=>[item.id,i])),statuses=new Map();
  const status=id=>{
    if(statuses.has(id))return statuses.get(id);
    const i=indices.get(id),g=goal.goals[i],p=progress[i];
    let value;
    if(p.evidence)value='completed';
    else if(exhausted(g,p))value='failed';
    else{
      const parents=g.dependsOn.map(status);
      value=parents.some(s=>s==='failed'||s==='blocked')?'blocked':parents.every(s=>s==='completed')?'ready':'waiting';
    }
    statuses.set(id,value);return value;
  };
  const goals=progress.map(p=>({...p,status:status(p.id)}));
  return {status:goals.every(g=>g.status==='completed')?'completed':goals.some(g=>g.status==='ready'||g.status==='waiting')?'running':'failed',goals};
}

export function validMissionProgress(goal,progress){
  if(!progress||progress.length!==goal.goals.length)return false;
  const byId=new Map(progress.map(p=>[p.id,p]));
  return goal.goals.every((g,i)=>{
    const p=progress[i];
    if(p.id!==g.id||p.failedAttempts>(g.kind==='visit'?g.destinations.length:g.maxAttempts))return false;
    if((p.failedAttempts===0)!==(p.lastFailure===null)&&p.lastFailure!=='target-removed'&&!resourceFailure(p.lastFailure))return false;
    if(p.lastFailure==='target-removed'&&(!missionGoalTargets(g).length||p.evidence))return false;
    if(p.resourceWait&&p.evidence)return false;
    if(resourceFailure(p.lastFailure)&&(!p.resourceWait||p.evidence||
      (p.lastFailure==='resource-timeout'&&p.resourceWait.ticks!==RESOURCE_WAIT_LIMIT)||
      (p.lastFailure==='resource-deadlock'&&!p.resourceWait.cycle)))return false;
    if(p.resourceWait?.cycle&&(p.lastFailure!=='resource-deadlock'||p.resourceWait.reason!=='payload-held'||!p.resourceWait.cycle.includes(p.resourceWait.ownerId)))return false;
    if(p.resourceWait&&!resourceFailure(p.lastFailure)&&(p.resourceWait.ticks>=RESOURCE_WAIT_LIMIT||!g.dependsOn.every(id=>Boolean(byId.get(id)?.evidence))))return false;
    if(g.kind==='visit'){
      if(p.failedAttempts!==p.triedDestinations.length||p.triedDestinations.some(i=>i>=g.destinations.length))return false;
      if(p.evidence&&(p.evidence.kind!=='visit'||!g.destinations[p.evidence.destinationIndex]||
        !atDestination(p.evidence.position,g.destinations[p.evidence.destinationIndex],g.tolerance)||
        (g.carrying?p.evidence.carry?.objectId!==g.carrying:p.evidence.carry!==undefined)))return false;
    }else{
      if(p.triedDestinations.length)return false;
      const e=p.evidence;
      if(e&&(e.kind!==g.kind||e.targetId!==g.targetId))return false;
      if(e?.kind==='actuate'&&(e.action!==g.action||(g.partName!=null&&e.partName!==g.partName)||!jointAtTarget(e)))return false;
      if(e?.kind==='pickup'&&(e.carry.objectId!==g.targetId||
        (g.fromSupport?(e.sourceSupport?.targetId!==g.fromSupport.targetId||e.sourceSupport?.surfaceId!==g.fromSupport.surfaceId):e.sourceSupport!==undefined)))return false;
      if(e?.kind==='place'&&(e.objectId!==g.objectId||(g.surfaceId&&e.surfaceId!==g.surfaceId)))return false;
    }
    if(p.evidence&&exhausted(g,p))return false;
    return (!p.evidence&&!p.failedAttempts)||g.dependsOn.every(id=>Boolean(byId.get(id)?.evidence));
  });
}

export function readyMissionGoals(goal,progress){
  const view=missionView(goal,progress);
  return goal.goals.map((g,i)=>({goal:g,entry:progress[i],status:view.goals[i].status}))
    .filter(s=>s.status==='ready').sort((a,b)=>a.entry.failedAttempts-b.entry.failedAttempts);
}
export function nextMissionGoal(goal,progress,{allowVisit=true}={}){
  const selected=readyMissionGoals(goal,progress).find(s=>allowVisit||s.goal.kind==='observe');
  return selected?{goal:selected.goal,entry:selected.entry}:null;
}
export function chooseDestination(goal,entry,own){
  if(!position.safeParse(own).success)return null;
  let selected=null,distance=Infinity;
  for(let i=0;i<goal.destinations.length;i++){
    const target=goal.destinations[i];
    if(atDestination(own,target,goal.tolerance))return {index:i,target,arrived:true};
    if(entry.triedDestinations.includes(i))continue;
    const d=Math.hypot(own[0]-target[0],own[1]-target[1],own[2]-target[2]);
    if(d<distance){distance=d;selected={index:i,target,arrived:false};}
  }
  return selected;
}
export function jointAtTarget({coordinate,target,jointType}){
  if(!Number.isFinite(coordinate)||!Number.isFinite(target))return false;
  const difference=coordinate-target;
  return jointType==='prismatic'?Math.abs(difference)<=.03:
    jointType==='revolute'?Math.abs(Math.atan2(Math.sin(difference),Math.cos(difference)))<=.08:false;
}
export function completeVisit(goal,entry,index,own,carry=null){
  if(!goal.destinations[index]||!atDestination(own,goal.destinations[index],goal.tolerance))return false;
  if(goal.carrying&&carry?.objectId!==goal.carrying)return false;
  entry.evidence={kind:'visit',destinationIndex:index,position:[...own],...(carry?{carry}:{})};return true;
}
export function failMissionAttempt(goal,entry,reason,index){
  if(entry.evidence||exhausted(goal,entry))return;
  if(goal.kind==='visit'){
    if(!goal.destinations[index]||entry.triedDestinations.includes(index))return;
    entry.triedDestinations.push(index);
  }
  entry.failedAttempts++;entry.lastFailure=reason;
}
