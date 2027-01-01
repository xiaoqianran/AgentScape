// Optional Life content. Owner-admitted goals describe results; world purposes only advertise offers.
// The final direct joint observation completes a verified single-target recipe;
// every preceding operation also needs its own fresh physical job.
import * as z from 'zod/v4';
import {beginSceneGoal} from '../../../../application/scene/SceneGoal.js';
import {managedHostWorld} from '../../../../application/scene/ManagedHostBindings.js';
import {compileSkillRecipe} from '../../../../application/skills/SkillRecipe.js';
import {recipeIdentity,installationDigest} from './ResidentInstallations.mjs';
import {verifiedPhysicalJob} from './ResidentEffects.mjs';
import {purposeKey} from '../../../../modules/world/spec/ObjectPurposes.js';
import {useKey,jobId} from './ResidentMemory.mjs';
import {defaultProfile,residentInterestLevel} from './ResidentPlanner.mjs';

const key=z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),hash=z.string().regex(/^[a-f0-9]{64}$/);
const integer=z.int().nonnegative(),limit=8,dayOf=m=>Math.floor(m/1440);
const term=z.strictObject({id:key,recipeSha256:hash,requiredCheck:key,
  min:z.number().finite(),max:z.number().finite(),days:z.int().min(1).max(30)}).refine(x=>x.min<=x.max);
// A verified operation may still leave its authored objective outside the
// desired range. Keep the measured outcome distinct from goal achievement.
export const goalObservationSchema=z.strictObject({minute:integer,action:useKey,joint:z.enum(['prismatic','revolute']),
  before:z.number().finite(),after:z.number().finite(),min:z.number().finite(),max:z.number().finite(),
  job:z.string().regex(jobId),physicsTicks:integer.optional()}).refine(o=>o.min<=o.max&&Number.isFinite(o.after-o.before));
export const goalGap=o=>o.after<o.min||o.after>o.max;
const row=z.strictObject({id:key,definition:hash,days:integer.max(30),minute:integer,lastDay:integer.optional(),
  status:z.enum(['achieved','already-satisfied','blocked','incomplete','unknown']),job:z.string().regex(/^job_[0-9a-f-]{36}$/).optional(),
  observation:goalObservationSchema.optional()})
  .refine(x=>(x.days===0)===(x.lastDay===undefined)&&(x.days===0)===(x.job===undefined)&&
    (x.lastDay===undefined||x.lastDay<=dayOf(x.minute))&&(!x.observation||x.observation.minute<=x.minute));
export const commitmentsSchema=z.strictObject({worldKey:z.uuid(),actorId:key,entries:z.array(row).max(limit)})
  .refine(x=>new Set(x.entries.map(e=>e.id)).size===x.entries.length);
export function checkCommitmentScope(state,scope){
  const c=state?.commitments;
  if(c&&(c.worldKey!==scope.worldKey||c.actorId!==scope.actorId||c.entries.some(e=>e.minute>scope.gameMinute)))
    throw Error('LIFE_COMMITMENT_SCOPE_MISMATCH');
}
export function residentCommitments(definitions,recipes){
  if(definitions===undefined)return null;
  const admitted=new Map(recipes.map(({recipe,criteria})=>{const c=compileSkillRecipe(recipe,criteria);return [recipeIdentity(c).sha256,c];}));
  const entries=new Map(),ids=new Set();
  for(const d of z.array(term).max(limit).parse(definitions)){
    const c=admitted.get(d.recipeSha256),s=c?.recipe.steps.at(-1),check=c?.criteria.find(v=>v.id===d.requiredCheck);
    if(c?.recipe.slots.length!==1||c.recipe.steps.some(step=>step.source!=='asset'||!step.partName)||
      check?.kind!=='interaction-verified'||check.source!=='physical-articulation'||check.targetId!==s.slot||
      check.partName!==s.partName||check.capability!==s.name.toUpperCase()||ids.has(d.id))throw Error('INVALID_RESIDENT_COMMITMENT');
    const ref=c.recipe.id+'@'+c.recipe.version;
    if(entries.has(ref))throw Error('AMBIGUOUS_RESIDENT_COMMITMENT');
    ids.add(d.id);entries.set(ref,{...d,definition:installationDigest(d),step:s,steps:c.recipe.steps,description:c.recipe.description});
  }
  const permits=(authorize,actor,target,d)=>authorize({actor,target,request:null})===true&&d.steps.every(step=>
    authorize({actor,target,request:{action:'invoke',actor,target,source:'asset',name:step.name,partName:step.partName,args:step.args}})===true);
  function lookup(action){const [prefix,target,ref,...extra]=action.split(':');return prefix==='use'&&!extra.length&&target?entries.get(ref):null;}
  const prior=(state,d)=>state.commitments?.entries.find(e=>e.id===d.id&&e.definition===d.definition);
  function prefer(offers,state,minute,{describe=false}={}){
    return offers.map(o=>{
      const d=lookup(o.action);
      if(!d)return o;
      const e=prior(state,d),offer=describe?{...o,goalRange:{id:d.id,description:d.description,metric:'joint-position',min:d.min,max:d.max,
        daysRequired:d.days,daysAchieved:e?.days??0}}:o;
      if(e&&(e.days>=d.days||e.lastDay===dayOf(minute)||e.status==='already-satisfied'&&dayOf(e.minute)===dayOf(minute)))return offer;
      const bonus=30;
      return {...offer,score:o.score+bonus,...(o.pairScore!==undefined?{pairScore:o.pairScore+bonus}:{})};
    }).sort((a,b)=>b.score-a.score||a.action.localeCompare(b.action));
  }
  // At model delivery, project only the authored goals of current visible,
  // authorized offers. Reading a coordinate does not settle the objective.
  function observeOffers(scene,actor,offers,visible,authorize){
    const ids=new Set(visible.map(o=>o.id));
    return offers.flatMap(({action,goalRange})=>{
      const d=lookup(action),target=action.split(':')[1],part=d?.step.partName;
      if(!d||!goalRange||!ids.has(target))return [];
      try{
        if(!permits(authorize,actor,target,d))return [];
        const coordinate=scene.inspect(target,{actor}).actions?.find(op=>op.action===d.step.name&&op.partName===part)?.state?.coordinate;
        const joint=managedHostWorld(scene).store.get(target)?.manifest.parts?.[part]?.joint?.type;
        return [{action,...goalRange,...(Number.isFinite(coordinate)&&['prismatic','revolute'].includes(joint)?
          {observed:{coordinate,joint,rangeMet:coordinate>=d.min&&coordinate<=d.max}}:{})}];
      }catch{return [];}
    });
  }
  const pending=new WeakMap();
  function begin(scene,actor,action,authorize,scope){
    const d=lookup(action);if(!d)return null;
    const target=action.split(':')[1],part=d.step.partName;
    const allowed=()=>permits(authorize,actor,target,d);
    let direct=null;
    const read=()=>{
      if(!allowed())return null;
      // Once the actor turns to operate, the exploration camera need not face the object.
      // Only that actor’s fresh joint motor receipt can supply its own endpoint; never query hidden world state.
      if(direct)return {position:direct.coordinate};
      const view=scene.observeAgents({actorIds:[actor],view:'actor'}).observations?.[0];
      if(view?.actorId!==actor||view.view!=='actor'||view.status!=='observed'||
        !view.observations.some(v=>v.id===target&&v.visibility==='visible'&&Number.isFinite(v.distance)&&v.distance>=0))return null;
      return {position:managedHostWorld(scene).physics.getArticulationState(target,part)?.coordinate};
    };
    let validate=()=>false,finished=false;
    const ticket=(status,job,observation)=>{
      if(finished)return null;
      finished=true;
      const result={};pending.set(result,{d,status,job,observation,scope,validate});return result;
    };
    if(!read())return {dispose(){},finish:()=>ticket('unknown')};
    const revision=scene.getRevision(),world=managedHostWorld(scene),incarnation=world.store.get(target);
    validate=()=>allowed()&&managedHostWorld(scene)===world&&world.store.has(target)&&world.store.get(target)===incarnation&&incarnation.active!==false;
    const monitor=beginSceneGoal({scene,targets:[target],checks:[{id:d.requiredCheck,metric:'position',min:d.min,max:d.max}],sample:read});
    return {dispose:monitor.dispose,finish(use){
      const jobs=use?.verified&&use.jobs?.length===d.steps.length?use.jobs.map(id=>scene.getJob(id)):[];
      const job=jobs.length&&jobs.every((j,i)=>verifiedPhysicalJob(j,actor,target,d.steps[i].name.toUpperCase(),d.steps[i].partName)&&
        j.result.revision>revision&&(!i||j.result.revision>jobs[i-1].result.revision))?jobs.at(-1):null;
      const ev=job?.result?.verification?.evidence;
      if(job&&allowed()&&job.result.revision>revision&&job.result.revision===scene.getRevision()&&verifiedPhysicalJob(job,actor,target,d.step.name.toUpperCase(),part)&&
        ev.evidenceKind==='joint-motor'&&ev.settled===true&&ev.reach?.visible===true&&ev.reach?.inRange===true&&Number.isFinite(ev.coordinate))direct=ev;
      const report=monitor.verify(),proved=!!direct&&report.verified;
      if(report.final){
        const bound=validate,{revision,tick}=report.final;
        validate=()=>bound()&&scene.getRevision()===revision&&world.simulation.tick===tick;
      }
      const joint=incarnation?.manifest.parts?.[part]?.joint?.type;
      const sample=direct&&report.baseline&&report.final&&['prismatic','revolute'].includes(joint)?
        {minute:scope.gameMinute,action,joint,before:report.baseline.values.position,after:report.final.values.position,min:d.min,max:d.max,job:job.id,physicsTicks:report.final.tick-report.baseline.tick}:undefined;
      return ticket(!allowed()?'unknown':use?.verified===false?'blocked':report.status==='unavailable'?'unknown':proved?'achieved':
        report.status==='already-satisfied'?'already-satisfied':'incomplete',proved?job.id:undefined,sample);
    }};
  }
  function settle(state,result,scope,{observeResearch=false}={}){
    const ticket=pending.get(result);
    if(!ticket)return;
    pending.delete(result);
    if(ticket.scope.worldKey!==scope.worldKey||ticket.scope.actorId!==scope.actorId||ticket.scope.gameMinute!==scope.gameMinute)return;
    checkCommitmentScope(state,scope);
    const {d,job}=ticket,minute=scope.gameMinute,day=dayOf(minute),old=prior(state,d);
    let status=ticket.status;
    if(status==='achieved'||status==='already-satisfied'){
      try{if(!ticket.validate())status='unknown';}catch{status='unknown';}
    }
    const progress=status==='achieved'&&job!==old?.job&&old?.lastDay!==day&&(old?.days??0)<d.days;
    let observation=observeResearch?old?.observation:undefined;
    if(observeResearch&&ticket.observation){
      try{if(ticket.validate()&&goalObservationSchema.safeParse(ticket.observation).success)observation=ticket.observation;}catch{/* No new observation. */}
    }
    const next={id:d.id,definition:d.definition,...(observation?{observation}:{}),days:(old?.days??0)+Number(progress),status,minute,
      ...(progress?{job,lastDay:day}:old?.job?{job:old.job,lastDay:old.lastDay}:{})};
    const keep=(state.commitments?.entries??[]).filter(e=>e.id!==d.id&&ids.has(e.id));
    return {worldKey:scope.worldKey,actorId:scope.actorId,entries:[...keep,next]};
  }
  return {prefer,observeOffers,begin,settle};
}

const growthLimit=24,goalChoicesLimit=8,goalDays=z.int().min(2).max(7);
const interest=z.strictObject({need:purposeKey,level:z.int().min(1).max(100),minute:integer});
const objective=z.strictObject({action:useKey,need:purposeKey,target:goalDays,days:integer.max(7),
  since:integer,minute:integer,lastDay:integer.optional(),lastJob:z.string().regex(/^job_[0-9a-f-]{36}$/).optional(),blocks:integer.max(2),
  source:z.enum(['reflection','model']),status:z.enum(['active','completed','abandoned'])})
  .refine(g=>g.since<=g.minute&&g.days<=g.target&&(g.days===0)===(g.lastDay===undefined)&&
    (g.days===0)===(g.lastJob===undefined)&&(g.lastDay===undefined||g.lastDay>=dayOf(g.since)&&g.lastDay<=dayOf(g.minute))&&(g.status==='completed')===(g.days===g.target));
export const residentGrowthSchema=z.strictObject({worldKey:z.uuid(),actorId:key,
  interests:z.array(interest).max(growthLimit),probeDay:integer.optional(),goal:objective.optional()})
  .refine(g=>new Set(g.interests.map(i=>i.need)).size===g.interests.length);

export function assertResidentGrowthScope(state,scope){
  const g=state?.growth;
  if(!g)return;
  if(!scope||!Number.isSafeInteger(scope.gameMinute)||scope.gameMinute<0||g.worldKey!==scope.worldKey||g.actorId!==scope.actorId||
    (g.probeDay??0)>dayOf(scope.gameMinute)||g.interests.some(i=>i.minute>scope.gameMinute)||
    g.goal&&g.goal.minute>scope.gameMinute)throw Error('LIFE_GROWTH_SCOPE_MISMATCH');
}

const growthPlans=new WeakMap(),growthUses=new WeakMap();
const sameScope=(a,b)=>a&&b&&a.worldKey===b.worldKey&&a.actorId===b.actorId&&a.gameMinute===b.gameMinute;
const innate=(state,need)=>Object.hasOwn(state.profile??defaultProfile,need)||['energy','enjoyment'].includes(need);

// Only a current, authorized offer can inform an objective or learning; it
// must still pass the existing action admission when actually executed.
export function withResidentGrowth(intent,state,scope){
  assertResidentGrowthScope(state,scope);
  const source=intent.view?.offers??intent.ranked??[],candidate=new Map(),blocked=new Set();
  const allowed=intent.view&&new Set(intent.view.actions);
  for(const x of source){
    if(candidate.size>=128)break;
    if(allowed&&!allowed.has(x.action)||candidate.has(x.action)||!useKey.safeParse(x.action).success||!purposeKey.safeParse(x.need).success)continue;
    candidate.set(x.action,x.need);
    if(x.experience?.status==='blocked')blocked.add(x.action);
  }
  const {gameMinute}=scope,day=dayOf(gameMinute),prior=state.growth?.goal;
  const goal=prior?.status==='active'&&day-dayOf(prior.minute)<3?prior:undefined;
  const grows=state.growth?.interests??[],canProbe=state.growth?.probeDay!==day;
  const explore=canProbe&&[...candidate].find(([action,need])=>!innate(state,need)&&!residentInterestLevel(state,need,gameMinute)
    &&!blocked.has(action));
  // Self-chosen objectives follow the need. Explicit model choices stay pinned.
  const original=goal&&candidate.get(goal.action)===goal.need?goal.action:undefined;
  const alternative=goal?.source==='reflection'&&(!original||blocked.has(original))
    ?[...candidate].find(([id,need])=>need===goal.need&&!blocked.has(id))?.[0]:undefined;
  const current=alternative??original;
  const preferred=goal?(goal.lastDay!==day?current:undefined):explore?.[0];
  const growth={},selected=[...(current?[current]:[]),...candidate.keys()];
  const choices=[...new Set(selected)].slice(0,goalChoicesLimit);
  growthPlans.set(growth,{scope:{...scope},candidate,alternative,choices:new Set(choices),canAbandon:!!goal});
  const view=intent.view?{...intent.view,growth:{interests:grows
    .map(x=>({need:x.need,level:residentInterestLevel(state,x.need,gameMinute)})).filter(x=>x.level),
    goalChoices:choices.map(actionId=>({actionId,need:candidate.get(actionId)})),
    ...(goal?{goal:{days:goal.days,target:goal.target,available:!!current,
      ...(current?{actionId:current}:{})}}:{})}}:undefined;
  if(!preferred||view?.exploration)return {...intent,growth,...(view?{view}:{})};
  const agenda=[...new Set([preferred,...intent.agenda])].slice(0,5);
  const ranked=intent.ranked&&[...intent.ranked].sort((a,b)=>Number(b.action===preferred)-Number(a.action===preferred));
  return {...intent,growth,choice:preferred,agenda,...(ranked?{ranked}:{}),
    ...(intent.utility?{utility:{...intent.utility,preferred,agenda}}:{}),
    ...(view?{view:{...view,preferred,agenda}}:{})};
}

const growthResponse=z.union([
  z.strictObject({actionId:useKey,days:goalDays}),
  z.strictObject({abandon:z.literal(true)})
]);
export function residentGrowthChoice(ticket,input){
  const plan=growthPlans.get(ticket),r=growthResponse.safeParse(input);
  if(!plan||!r.success)return null;
  const proposal=r.data;
  return 'abandon' in proposal?plan.canAbandon?proposal:null:plan.choices.has(proposal.actionId)?proposal:null;
}

// Called by ResidentAffordances only after the trusted executor's live,
// physics-required recipe succeeded. A report, model response or reloaded
// historical receipt cannot be replayed as a learning event.
export function markResidentGrowthUse(use,{scene,actor,action,scope,authorized}){
  if(!use?.verified||!scope||scope.actorId!==actor||typeof authorized!=='function')return;
  growthUses.set(use,{scene,action,scope:{...scope},revision:scene.getRevision(),authorized});
}

export function advanceResidentGrowth(state,decision,ok,scope){
  const plan=growthPlans.get(scope?.growthIntent);
  if(!plan||!sameScope(plan.scope,scope))return;
  assertResidentGrowthScope(state,scope);
  const minute=scope.gameMinute,day=dayOf(minute),{action,use}=decision;
  const previous=state.growth,interests=(previous?.interests??[]).filter(i=>residentInterestLevel(state,i.need,minute));
  let goal=previous?.goal,probeDay=previous?.probeDay;
  if(goal?.status==='active'&&day-dayOf(goal.minute)>=3)goal={...goal,status:'abandoned',minute};
  const proposal=decision.source==='model'?residentGrowthChoice(scope.growthIntent,decision.goal):null;
  growthPlans.delete(scope.growthIntent);
  const start=(action,target,source)=>({action,need:plan.candidate.get(action),target,days:0,since:minute,minute,blocks:0,status:'active',source});
  if(proposal){
    if('abandon' in proposal){if(goal?.status==='active')goal={...goal,status:'abandoned',minute};}
    else if(goal?.status!=='active'||goal.action!==proposal.actionId)goal=start(proposal.actionId,proposal.days,'model');
    else if(proposal.days!==goal.target&&proposal.days>goal.days)goal={...goal,target:proposal.days,minute};
  }
  const need=plan.candidate.get(action),proof=growthUses.get(use);
  if(proof)growthUses.delete(use);
  let learned=false;
  if(ok&&need&&proof&&proof.scene===scope.scene&&proof.action===action&&sameScope(proof.scope,scope)){
    try{learned=proof.revision===scope.scene.getRevision()&&proof.authorized()===true;}catch{/* No current authorization. */}
  }
  if(need&&!innate(state,need)&&!residentInterestLevel(state,need,minute))probeDay=day;
  if(learned&&!innate(state,need)){
    const level=Math.min(100,(residentInterestLevel(state,need,minute)??20)+12);
    const i=interests.findIndex(x=>x.need===need);
    if(i>=0)interests.splice(i,1);
    interests.push({need,level,minute});
  }
  // Without a model, a successful novel experience can become a resident's
  // own multi-day revisit objective. Host-configured commitments stay separate.
  if(learned&&!proposal&&!innate(state,need)&&goal?.action!==action&&goal?.status!=='active')goal=start(action,2,'reflection');
  // Rebind only on a fresh authorized receipt, never on a proposed route.
  const substitute=!proposal&&goal?.source==='reflection'&&plan.alternative===action;
  if(goal?.status==='active'&&goal.need===need&&(goal.action===action||substitute)){
    if(learned&&goal.lastDay!==day&&goal.lastJob!==use.jobs.at(-1)){
      const days=goal.days+1;
      goal={...goal,action,days,lastDay:day,lastJob:use.jobs.at(-1),minute,blocks:0,status:days===goal.target?'completed':'active'};
    }else if(!ok&&!substitute){
      const blocks=Math.min(2,goal.blocks+1);
      goal={...goal,blocks,minute,status:blocks===2?'abandoned':'active'};
    }
  }
  if(!previous&&!interests.length&&probeDay===undefined&&!goal)return;
  return {worldKey:scope.worldKey,actorId:scope.actorId,interests:interests.slice(-growthLimit),
    ...(probeDay!==undefined?{probeDay}:{}),...(goal?{goal}:{})};
}
