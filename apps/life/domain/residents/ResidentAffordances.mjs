import * as z from 'zod/v4';
import {profileSchema,residentInterestLevel} from './ResidentPlanner.mjs';
import {markResidentGrowthUse} from './ResidentCommitments.mjs';
import {explorationNovelty} from './ResidentUtility.mjs';
import {readSceneSurfaceWetness,observeSceneSurfaceWetness} from '../../../../application/scene/SceneSurfaceAcoustics.js';
import {observeScenePlanterWater} from '../../../../application/scene/ScenePlanters.js';
import {managedHostWorld} from '../../../../application/scene/ManagedHostBindings.js';
import {describePerceivedPurpose,currentPurposeIncarnation} from './ResidentPerception.mjs';
import {RESIDENT_ARTICULATION} from '../../../../modules/world/runtime/interaction/ResidentArticulationAccess.js';
import {compileSkillRecipe,inspectSkillRecipeCriteria,runSkillRecipe} from '../../../../application/skills/SkillRecipe.js';
import {compileResidentEffects,stageResidentEffect} from './ResidentEffects.mjs';

import {isUse,useKey,lastUseEpisode} from './ResidentMemory.mjs';
export {useKey,useEvidence,isUse} from './ResidentMemory.mjs';
export const useResources=action=>isUse(action)?[action.split(':')[1],...action.split(':').slice(3)].map(id=>'object:'+id):[];
export const useResource=action=>useResources(action)[0];
const ref=p=>p.recipe+'@'+p.version;
const denied=reason=>({verified:false,reason});
const defaultProfile=profileSchema.parse({});
const key=z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/);
// Trusted host configuration only, attached to a concrete target/recipe.
// No authored callback, remote reference or cross-object sensor is accepted.
const binding={target:key,recipe:key,version:z.string().regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}$/)};
const availabilitySchema=z.array(z.discriminatedUnion('kind',[
  z.strictObject({...binding,kind:z.literal('surface-wetness'),maxWetness:z.number().finite().min(0).max(1)}),
  z.strictObject({...binding,kind:z.literal('planter-water'),maxWaterL:z.number().finite().min(0).max(10000)})
])).max(128);
const pressure=(state,need,minute,emergence)=>{
  if(need==='energy'||need==='enjoyment')return 100-state[need];
  const profile=state.profile??defaultProfile;
  const interest=Object.hasOwn(profile,need)?profile[need]:emergence?(residentInterestLevel(state,need,minute)??(25+.3*profile.curiosity)):undefined;
  return typeof interest==='number'?interest*(1-state.enjoyment/150):0;
};

// The trusted host admits exact recipe versions and grants access per resident.
// Object metadata is just a reference. No registry of furniture types or editor actions.
export function residentAffordances({recipes,authorize,needLevel=pressure,availability=[],effectPolicies=[],experiment,share}){
  if(typeof authorize!=='function'||typeof needLevel!=='function'||!Array.isArray(recipes)||recipes.length>128)
    throw Error('INVALID_RESIDENT_CATALOG');
  if([experiment,share].some(fn=>fn!==undefined&&typeof fn!=='function'))throw Error('INVALID_RESIDENT_CATALOG');
  const catalog=new Map();
  for(const {recipe,criteria} of recipes){
    const c=compileSkillRecipe(recipe,criteria),id=c.recipe.id+'@'+c.recipe.version;
    if(catalog.has(id)||!c.criteria.some(check=>check.kind==='interaction-verified'))
      throw Error('INVALID_RESIDENT_RECIPE');
    catalog.set(id,c);
  }
  const effects=compileResidentEffects(catalog,effectPolicies);
  const conditions=new Map(),parsed=availabilitySchema.safeParse(availability);
  if(!parsed.success)throw Error('INVALID_RESIDENT_AVAILABILITY');
  for(const condition of parsed.data){
    const action='use:'+condition.target+':'+ref(condition);
    if(!catalog.has(ref(condition))||conditions.has(action))throw Error('INVALID_RESIDENT_AVAILABILITY');
    conditions.set(action,condition);
  }
  const baseAction=(target,compiled)=>'use:'+target+':'+compiled.recipe.id+'@'+compiled.recipe.version;
  const conditionAvailable=(scene,actor,action,target)=>{
    const condition=conditions.get(action);
    if(!condition)return true;
    if(condition.kind==='planter-water')return sampleCondition(scene,actor,condition).value==='low';
    const wetness=readSceneSurfaceWetness(scene,target);
    return wetness!==null&&wetness<=condition.maxWetness;
  };
  const allowed=(actor,target,request=null)=>authorize({actor,target,request})===true;
  function perceived(scene,actor){
    const perception=scene.observeAgents({actorIds:[actor],view:'actor'}).observations?.[0];
    if(perception?.actorId!==actor||perception.view!=='actor'||perception.status!=='observed')return [];
    return perception.observations??[];
  }
  // Group hints select candidate bindings, not grants. Use only the current
  // actor-visible, already-authorized descriptions; never enumerate owner state.
  const offers=new WeakMap(),demonstrations=new WeakMap();
  // An observation can inspire a fresh trial, never a grant or a copied success.
  // Keep at most one live demonstration per author/recipe in this scene.
  const visible=(obs,id)=>obs.some(o=>o.id===id&&o.visibility==='visible'&&Number.isFinite(o.distance)&&o.distance>=0);
  function evidenceMode(scene,actor,targets,c,observations,demonstratedBy=null){
    if(share)for(const demo of demonstrations.get(scene)?.values()??[]){
      if(demo.compiled!==c||demo.actor===actor||demo.members.some(m=>targets.includes(m.target))||
        (demonstratedBy?demo.actor!==demonstratedBy:!visible(observations,demo.actor))||
        !currentPurposeIncarnation(scene,demo.actor,demo.author)||!demo.members.every((m,i)=>
          currentPurposeIncarnation(scene,m.target,m.object)&&allowed(demo.actor,m.target)&&
          share({teacher:demo.actor,learner:actor,source:m.target,target:targets[i],recipe:c.recipe.id,version:c.recipe.version})===true)||
        !demo.requests.every(request=>allowed(demo.actor,request.target,request)))continue;
      return {kind:'reproduction',teacher:demo.actor,need:c.recipe.id};
    }
    if(targets.length===1&&experiment?.({actor,target:targets[0],recipe:c.recipe.id,version:c.recipe.version})===true)
      return {kind:'experiment',need:c.recipe.id};
    return null;
  }
  function discover(scene,actor){
    const out=[], groups=new Map();
    const supports=(entry,compiled,slot,multi)=>compiled.recipe.steps.filter(s=>s.slot===slot).every(s=>{
      const caps=(multi?entry.item.roleHints:entry.item.capabilities).filter(c=>c.source===s.source&&c.name===s.name&&
        (s.partName===undefined||s.partName===c.partName));
      if(caps.length!==1)return false;
      const request={action:'invoke',actor,target:entry.target,source:s.source,name:s.name,
        ...(s.partName||caps[0].partName?{partName:s.partName||caps[0].partName}:{}),args:s.args};
      return (!multi||Object.keys(s.args).length===0)&&allowed(actor,entry.target,request);
    });
    const offer=(compiled,members,trial)=>{
      const slots=compiled.recipe.slots,primary=members[0],targets=members.map(m=>m.target);
      if(new Set(targets).size!==targets.length)return;
      const bindings=Object.fromEntries(slots.map((slot,i)=>[slot,targets[i]]));
      const distance=Math.max(...members.map(m=>m.distance));
      const action=baseAction(primary.target,compiled)+(targets.length>1?':'+targets.slice(1).join(':'):'');
      if(!useKey.safeParse(action).success)return;
      out.push({action,target:primary.target,need:primary.p.need,approach:distance>1.5,distance,compiled,bindings,members,trial});
    };
    const observations=perceived(scene,actor);
    for(const observation of observations){
      const {id:target,distance}=observation;
      if(observation.visibility!=='visible'||!Number.isFinite(distance)||distance<0)continue;
      if(!allowed(actor,target))continue; // Permission before reading any description.
      const item=describePerceivedPurpose(scene,observation,Boolean(experiment||share));
      if(!item)continue;
      // No guessed multi-object bindings. A single visible matching mechanism
      // is enough for a hypothesis, not enough for an executable public purpose.
      if(experiment||share)for(const c of catalog.values()){
        if(c.recipe.slots.length!==1||item.purposes.some(p=>p.recipe===c.recipe.id&&p.version===c.recipe.version))continue;
        const entry={target,distance,item,p:{need:c.recipe.id}};
        if(!supports(entry,c,c.recipe.slots[0],false))continue;
        const trial=evidenceMode(scene,actor,[target],c,observations);
        if(trial)offer(c,[entry],trial);
      }
      for(const p of item?.purposes??[]){
        const compiled=catalog.get(ref(p));if(!compiled)continue;
        const slots=compiled.recipe.slots,multi=slots.length>1,slot=p.slot??(!multi?slots[0]:null);
        if(!slots.includes(slot)||(multi&&!p.group))continue;
        const entry={target,distance,item,p};
        if(!supports(entry,compiled,slot,multi))continue;
        if(!multi){offer(compiled,[entry]);continue;}
        const groupKey=ref(p)+':'+p.group;
        if(!groups.has(groupKey))groups.set(groupKey,{compiled,slots:new Map()});
        const group=groups.get(groupKey).slots;
        if(!group.has(slot))group.set(slot,[]);
        group.get(slot).push(entry);
      }
    }
    for(const {compiled,slots} of groups.values()){
      const ordered=compiled.recipe.slots.map(slot=>slots.get(slot));
      if(ordered.every(list=>list?.length===1)){
        const members=ordered.map(list=>list[0]);
        offer(compiled,members,share?evidenceMode(scene,actor,members.map(m=>m.target),compiled,observations):null);
      }
    }
    return out;
  }
  const conditionsFor=entry=>entry.members.map(m=>conditions.get(baseAction(m.target,entry.compiled))).filter(Boolean);
  const sampleCondition=(scene,actor,condition)=>{
    if(condition.kind==='planter-water'){
      const sample=observeScenePlanterWater(scene,actor,condition.target);
      return sample?{status:'observed',value:sample.waterL<=condition.maxWaterL?'low':'above-limit',tick:sample.tick}:{status:'unknown'};
    }
    const sample=observeSceneSurfaceWetness(scene,actor,condition.target);
    return sample?{status:'observed',value:sample.wetness>condition.maxWetness?'wet':'dry',tick:sample.tick}:{status:'unknown'};
  };
  // Explicit, bounded observation; never executed during discovery or ranking.
  function observeCondition(scene,actor,action){
    const entry=discover(scene,actor).find(e=>e.action===action);
    const list=entry?conditionsFor(entry):[];
    return list.length===1?sampleCondition(scene,actor,list[0]):{status:'unknown'};
  }
  function rank(scene,actor,state,minute,clock,{emergence=false}={}){
    return rankedEntries(scene,actor,state,minute,clock,undefined,emergence);
  }
  function rankedEntries(scene,actor,state,minute,clock,entries,emergence=false){
    const scope=clock?{...clock,actorId:actor}:undefined;
    let byActor=offers.get(scene);
    if(!byActor)offers.set(scene,byActor=new Map());
    const leases=new Map();byActor.set(actor,leases);
    if(state.energy<=25)return []; // The base planner requires recovery; plugins cannot override it.
    return (entries??discover(scene,actor)).flatMap(entry=>{
      const value=needLevel(state,entry.need,minute,emergence);
      // A blocked retry cools down on the resident's own committed experience.
      const last=lastUseEpisode(state,entry.action,minute,scope);
      const cooldown=last&&(last.status==='blocked'?60:180);
      if(!Number.isFinite(value)||value<=0||(last&&minute-last.minute<cooldown))return [];
      const pressureScore=Math.min(100,value),distanceCost=Math.min(10,entry.distance)/10;
      // The paired resident ranks district interests with an exploration bonus.
      // An unseen, visible object for the same interest uses that same scale;
      // an in-reach object costs no separate approach. A receipt ends novelty.
      const novelInterest=needLevel===pressure&&!last&&state.profile&&(Object.hasOwn(state.profile,entry.need)||emergence);
      const scopedConditions=conditionsFor(entry);
      if(emergence||entry.members.length>1||entry.trial)leases.set(entry.action,{members:entry.members.map(m=>m.item.incarnation),
        actor:(entry.trial||emergence)?managedHostWorld(scene).store.get(actor):null,mode:entry.trial,emergence});
      return [{action:entry.action,need:entry.need,approach:entry.approach,
        ...(entry.trial?{hypothesis:entry.trial}:{}),score:pressureScore-distanceCost,resource:useResource(entry.action),
        ...(novelInterest?{pairScore:pressureScore+explorationNovelty(state.profile.curiosity,0)-(entry.approach?distanceCost:0)}:{}),
        ...(scopedConditions.length?{knowledge:last?.use?.reason==='OBJECT_PURPOSE_OBSERVED_WET'
          &&scopedConditions.some(c=>c.kind==='surface-wetness')?{status:'historical',value:'wet',minute:last.minute}:{status:'unknown'}}:{}),
        ...(last?{experience:{minute:last.minute,status:last.status}}:{})}];
    }).sort((a,b)=>b.score-a.score||(a.action<b.action?-1:a.action>b.action?1:0));
  }
  async function execute(scene,actor,action,waitJob,scope){
    const selected=discover(scene,actor).find(c=>c.action===action);
    if(!selected)return denied('OBJECT_PURPOSE_UNAVAILABLE');
    const {target,compiled,bindings,members}=selected,multi=members.length>1;
    const memberById=new Map(members.map(m=>[m.target,m]));
    const {trial}=selected;
    const prior=offers.get(scene)?.get(actor)?.get(action);
    if(multi||trial||prior?.mode||prior?.emergence){
      const available=offers.get(scene)?.get(actor),lease=available?.get(action);
      available?.delete(action);
      if(!lease||!members.every((m,i)=>m.item.incarnation===lease.members[i])||lease.mode?.kind!==trial?.kind||lease.mode?.teacher!==trial?.teacher||
        ((trial||prior?.emergence)&&!currentPurposeIncarnation(scene,actor,lease.actor)))return denied('OBJECT_PURPOSE_UNAVAILABLE');
    }
    const conditionsList=conditionsFor(selected);
    const guarded=conditionsList.length>0||Boolean(trial||share||prior?.emergence);
    const actorRecord=guarded?managedHostWorld(scene).store.get(actor):null;
    const permitted=req=>{
      if(req.actor!==actor||!memberById.has(req.target)||!allowed(actor,req.target)||!allowed(actor,req.target,req.request))return false;
      if(trial){
        const observed=perceived(scene,actor);
        if(!visible(observed,req.target))return false;
        const live=evidenceMode(scene,actor,members.map(m=>m.target),compiled,observed,trial.teacher);
        if(live?.kind!==trial.kind||live.teacher!==trial.teacher)return false;
      }
      if(!multi&&!guarded)return true;
      try{return (!guarded||currentPurposeIncarnation(scene,actor,actorRecord))&&
        currentPurposeIncarnation(scene,req.target,memberById.get(req.target).item.incarnation);}catch{return false;}
    };
    for(const condition of conditionsList)if(!conditionAvailable(scene,actor,baseAction(condition.target,compiled),condition.target)){
      // Only a proximal sample distinguishes a wet object from unavailable sensor.
      const observation=sampleCondition(scene,actor,condition);
      return denied(observation.status==='observed'&&observation.value==='wet'
        ?'OBJECT_PURPOSE_OBSERVED_WET':'OBJECT_PURPOSE_CONDITION_UNAVAILABLE');
    }
    if(trial&&(!permitted({actor,target,request:null})||
      !inspectSkillRecipeCriteria(scene,compiled,bindings).value?.checks?.some(c=>!c.verified&&c.kind==='interaction-verified')))
      return denied('OBJECT_EXPERIMENT_NO_BASELINE');
    const roleArticulation=multi||Boolean(trial&&compiled.recipe.steps.every(s=>s.source==='asset'&&!Object.keys(s.args).length&&
      members.find(m=>m.target===bindings[s.slot]).item.roleHints.some(h=>h.name===s.name&&(!s.partName||h.partName===s.partName))));
    const result=await runSkillRecipe(scene,compiled,{actor,bindings,waitJob,requirePhysics:true,
      authorize:permitted,
      ...(roleArticulation?{actorCapabilities:req=>{
        if(!permitted(req))return [];
        const observation=perceived(scene,actor).find(o=>o.id===req.target&&o.visibility==='visible'&&Number.isFinite(o.distance)&&o.distance>=0);
        const item=observation&&describePerceivedPurpose(scene,observation,Boolean(trial));
        if(!item||item.incarnation!==memberById.get(req.target)?.item.incarnation)return [];
        // Host grants the exact authorized request through the existing narrow
        // articulation family. No arbitrary callback or owner executor.
        return item.roleHints.map(h=>({...h,admission:{capabilities:[RESIDENT_ARTICULATION],expectedAssetId:h.assetId}}));
      }}:{}),
      ...(conditionsList.length?{checkAvailability:req=>req.actor===actor&&memberById.has(req.target)&&allowed(actor,req.target)&&
        perceived(scene,actor).some(item=>item.id===req.target&&Number.isFinite(item.distance)&&item.distance>=0)&&
        conditionAvailable(scene,actor,baseAction(req.target,compiled),req.target)}:{})});
    if(result.status==='succeeded'){
      const use={verified:true,jobs:result.value.steps.map(s=>s.jobId)};
      const key=compiled.recipe.id+'@'+compiled.recipe.version;
      const authorized=()=>members.every(member=>permitted({actor,target:member.target,request:null}))&&result.value.steps.every((step,i)=>permitted({actor,target:step.target,request:{
        action:'invoke',actor,target:step.target,source:step.source,name:step.name,...(step.partName?{partName:step.partName}:{}),args:compiled.recipe.steps[i].args
      }}));
      if((multi||guarded)&&!authorized())return denied('OBJECT_PURPOSE_UNAVAILABLE');
      if(trial)use.discovery=trial;
      if(share&&authorized()){
        let demos=demonstrations.get(scene);if(!demos)demonstrations.set(scene,demos=new Map());
        const id=actor+':'+key;
        demos.delete(id);if(demos.size>=128)demos.delete(demos.keys().next().value);
        demos.set(id,{actor,compiled,author:managedHostWorld(scene).store.get(actor),members:members.map(m=>({target:m.target,object:m.item.incarnation})),
          requests:result.value.steps.map((step,i)=>({action:'invoke',actor,target:step.target,source:step.source,name:step.name,
            ...(step.partName?{partName:step.partName}:{}),args:compiled.recipe.steps[i].args}))});
      }
      if(scope)markResidentGrowthUse(use,{scene,actor,action,scope,authorized});
      stageResidentEffect(use,{policy:effects.get(target+':'+key)??effects.get(key),result,scene,actor,target,action,scope,authorized});
      return use;
    }
    const reason=result.value.steps.at(-1)?.evidence?.reason;
    return {...denied(result.value.reason),...(/^[A-Z][A-Z0-9_]{0,100}$/.test(reason??'')?{stepReason:reason}:{})};
  }
  // A local opt-in policy, not a sensor pass in rank() or a model transport.
  // Re-discover the candidate bindings and read only authorized targets now.
  // A missing reading is not a zero and a stored hint cannot enable execution.
  async function actOnObservation(scene,actor,state,minute,waitJob,scope){
    const entries=state.energy<=25?[]:discover(scene,actor),visible=new Map(entries.map(e=>[e.action,e]));
    const ranked=rankedEntries(scene,actor,state,minute,scope,entries);
    for(const {action} of ranked){
      const entry=visible.get(action),list=entry?conditionsFor(entry):[];
      if(!list.length||!list.every(c=>{
        const obs=sampleCondition(scene,actor,c);
        return obs.status==='observed'&&(obs.value==='dry'||obs.value==='low');
      }))continue;
      return {action,use:await execute(scene,actor,action,waitJob,scope)};
    }
    return null;
  }
  return {rank,execute,observeCondition,actOnObservation,hasRecipe:reference=>catalog.has(ref(reference))};
}

// Both single and paired planners consume the same scored candidates. Existing
// routes remain unchanged when no object satisfies a current need.
export function withResidentOffers(intent,offers){
  if(!offers.length)return intent;
  if(intent.ranked){
    const ranked=[...intent.ranked,...offers.map(o=>({...o,score:o.pairScore??o.score}))].sort((a,b)=>
      b.score-a.score||Number(b.pairScore!==undefined&&b.approach===false)-Number(a.pairScore!==undefined&&a.approach===false));
    return {...intent,ranked,choice:ranked[0].action,agenda:[ranked[0].action]};
  }
  const {view}=intent;
  const prefer=offers[0].score>60;
  const choice=prefer?offers[0].action:intent.choice;
  const agenda=prefer?[choice,...intent.agenda].slice(0,5):intent.agenda;
  // Utility compares live need and approach cost with the original goals.
  // Keep the fallback agenda for rule/model policies out of that comparison.
  const utility={preferred:view.preferred,agenda:view.agenda,scores:new Map(offers.map(o=>[o.action,o.score]))};
  return {...intent,choice,agenda,utility,view:{...view,agenda,preferred:prefer?choice:view.preferred,
    actions:[...view.actions,...offers.map(o=>o.action)],
    offers:offers.map(({action,need,approach,experience,knowledge,hypothesis})=>({action,need,approach,...(hypothesis?{hypothesis}:{}),...(experience?{experience}:{}),...(knowledge?{knowledge}:{})}))}};
}
