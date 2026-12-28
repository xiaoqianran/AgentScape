// Optional Life content. Owner-admitted goals describe results; world purposes only advertise offers.
// V1 deliberately verifies only direct, single-operation joint motion (no inferred external causality).
import * as z from 'zod/v4';
import {beginSceneGoal} from '../../../../application/scene/SceneGoal.js';
import {managedHostWorld} from '../../../../application/scene/ManagedHostBindings.js';
import {compileSkillRecipe} from '../../../../application/skills/SkillRecipe.js';
import {recipeIdentity,installationDigest} from './ResidentInstallations.mjs';
import {verifiedPhysicalJob} from './ResidentEffects.mjs';

const key=z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),hash=z.string().regex(/^[a-f0-9]{64}$/);
const integer=z.int().nonnegative(),limit=8,dayOf=m=>Math.floor(m/1440);
const term=z.strictObject({id:key,recipeSha256:hash,requiredCheck:key,
  min:z.number().finite(),max:z.number().finite(),days:z.int().min(1).max(30)}).refine(x=>x.min<=x.max);
const row=z.strictObject({id:key,definition:hash,days:integer.max(30),minute:integer,lastDay:integer.optional(),
  status:z.enum(['achieved','already-satisfied','blocked','incomplete','unknown']),job:z.string().regex(/^job_[0-9a-f-]{36}$/).optional()})
  .refine(x=>(x.days===0)===(x.lastDay===undefined)&&(x.days===0)===(x.job===undefined)&&
    (x.lastDay===undefined||x.lastDay<=dayOf(x.minute)));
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
    const c=admitted.get(d.recipeSha256),s=c?.recipe.steps[0],check=c?.criteria.find(v=>v.id===d.requiredCheck);
    if(c?.recipe.slots.length!==1||c.recipe.steps.length!==1||s.source!=='asset'||!s.partName||
      check?.kind!=='interaction-verified'||check.source!=='physical-articulation'||check.targetId!==s.slot||
      check.partName!==s.partName||check.capability!==s.name.toUpperCase()||ids.has(d.id))throw Error('INVALID_RESIDENT_COMMITMENT');
    const ref=c.recipe.id+'@'+c.recipe.version;
    if(entries.has(ref))throw Error('AMBIGUOUS_RESIDENT_COMMITMENT');
    ids.add(d.id);entries.set(ref,{...d,definition:installationDigest(d),step:s});
  }
  function lookup(action){const [prefix,target,ref,...extra]=action.split(':');return prefix==='use'&&!extra.length&&target?entries.get(ref):null;}
  const prior=(state,d)=>state.commitments?.entries.find(e=>e.id===d.id&&e.definition===d.definition);
  function prefer(offers,state,minute){
    return offers.map(o=>{
      const d=lookup(o.action);
      if(!d)return o;
      const e=prior(state,d);
      if(e&&(e.days>=d.days||e.lastDay===dayOf(minute)||e.status==='already-satisfied'&&dayOf(e.minute)===dayOf(minute)))return o;
      const bonus=30;
      return {...o,score:o.score+bonus,...(o.pairScore!==undefined?{pairScore:o.pairScore+bonus}:{})};
    }).sort((a,b)=>b.score-a.score||a.action.localeCompare(b.action));
  }
  const pending=new WeakMap();
  function begin(scene,actor,action,authorize,scope){
    const d=lookup(action);if(!d)return null;
    const target=action.split(':')[1],part=d.step.partName;
    const allowed=()=>authorize({actor,target,request:null})===true&&authorize({actor,target,request:{
      action:'invoke',actor,target,source:'asset',name:d.step.name,partName:part,args:d.step.args}})===true;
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
    const ticket=(status,job)=>{
      if(finished)return null;
      finished=true;
      const result={};pending.set(result,{d,status,job,scope,validate});return result;
    };
    if(!read())return {dispose(){},finish:()=>ticket('unknown')};
    const revision=scene.getRevision(),world=managedHostWorld(scene),incarnation=world.store.get(target);
    validate=()=>allowed()&&managedHostWorld(scene)===world&&world.store.has(target)&&world.store.get(target)===incarnation&&incarnation.active!==false;
    const monitor=beginSceneGoal({scene,targets:[target],checks:[{id:d.requiredCheck,metric:'position',min:d.min,max:d.max}],sample:read});
    return {dispose:monitor.dispose,finish(use){
      const job=use?.verified&&use.jobs?.length===1?scene.getJob(use.jobs[0]):null;
      const ev=job?.result?.verification?.evidence;
      if(job&&allowed()&&job.result.revision>revision&&job.result.revision===scene.getRevision()&&verifiedPhysicalJob(job,actor,target,d.step.name.toUpperCase(),part)&&
        ev.evidenceKind==='joint-motor'&&ev.settled===true&&ev.reach?.visible===true&&ev.reach?.inRange===true&&Number.isFinite(ev.coordinate))direct=ev;
      const report=monitor.verify(),proved=!!direct&&report.verified;
      if(report.final){
        const bound=validate,{revision,tick}=report.final;
        validate=()=>bound()&&scene.getRevision()===revision&&world.simulation.tick===tick;
      }
      return ticket(!allowed()?'unknown':use?.verified===false?'blocked':report.status==='unavailable'?'unknown':proved?'achieved':
        report.status==='already-satisfied'?'already-satisfied':'incomplete',proved?job.id:undefined);
    }};
  }
  function settle(state,result,scope){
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
    const next={id:d.id,definition:d.definition,days:(old?.days??0)+Number(progress),status,minute,
      ...(progress?{job,lastDay:day}:old?.job?{job:old.job,lastDay:old.lastDay}:{})};
    const keep=(state.commitments?.entries??[]).filter(e=>e.id!==d.id&&ids.has(e.id));
    return {worldKey:scope.worldKey,actorId:scope.actorId,entries:[...keep,next]};
  }
  return {prefer,begin,settle};
}
