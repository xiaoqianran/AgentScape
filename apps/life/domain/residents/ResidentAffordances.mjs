import * as z from 'zod/v4';
import {profileSchema} from './ResidentPlanner.mjs';
import {explorationNovelty} from './ResidentUtility.mjs';
import {readSceneSurfaceWetness,observeSceneSurfaceWetness} from '../../../../application/scene/SceneSurfaceAcoustics.js';
import {describePerceivedPurpose} from './ResidentPerception.mjs';
import {compileSkillRecipe,runSkillRecipe} from '../../../../application/skills/SkillRecipe.js';
import {compileResidentEffects,stageResidentEffect} from './ResidentEffects.mjs';

import {isUse,lastUseEpisode} from './ResidentMemory.mjs';
export {useKey,useEvidence,isUse} from './ResidentMemory.mjs';
export const useResource=action=>isUse(action)?'object:'+action.split(':')[1]:undefined;
const ref=p=>p.recipe+'@'+p.version;
const denied=reason=>({verified:false,reason});
const defaultProfile=profileSchema.parse({});
const key=z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/);
// Trusted host configuration only, attached to a concrete target/recipe.
// No authored callback, remote reference or cross-object sensor is accepted.
const availabilitySchema=z.array(z.strictObject({target:key,recipe:key,
  version:z.string().regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}$/),kind:z.literal('surface-wetness'),maxWetness:z.number().finite().min(0).max(1)})).max(128);
const pressure=(state,need)=>{
  if(need==='energy'||need==='enjoyment')return 100-state[need];
  const profile=state.profile??defaultProfile;
  const interest=Object.hasOwn(profile,need)?profile[need]:undefined;
  return typeof interest==='number'?interest*(1-state.enjoyment/150):0;
};

// The trusted host admits exact recipe versions and grants access per resident.
// Object metadata is just a reference. No registry of furniture types or editor actions.
export function residentAffordances({recipes,authorize,needLevel=pressure,availability=[],effectPolicies=[]}){
  if(typeof authorize!=='function'||typeof needLevel!=='function'||!Array.isArray(recipes)||recipes.length>128)
    throw Error('INVALID_RESIDENT_CATALOG');
  const catalog=new Map();
  for(const {recipe,criteria} of recipes){
    const c=compileSkillRecipe(recipe,criteria),id=c.recipe.id+'@'+c.recipe.version;
    if(catalog.has(id)||c.recipe.slots.length!==1||!c.criteria.some(check=>check.kind==='interaction-verified'))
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
  const conditionAvailable=(scene,action,target)=>{
    const condition=conditions.get(action);
    if(!condition)return true;
    const wetness=readSceneSurfaceWetness(scene,target);
    return wetness!==null&&wetness<=condition.maxWetness;
  };
  const allowed=(actor,target,request=null)=>authorize({actor,target,request})===true;
  function perceived(scene,actor){
    const perception=scene.observeAgents({actorIds:[actor],view:'actor'}).observations?.[0];
    if(perception?.actorId!==actor||perception.view!=='actor'||perception.status!=='observed')return [];
    return perception.observations??[];
  }
  function discover(scene,actor){
    const out=[];
    for(const observation of perceived(scene,actor)){
      const {id:target,distance}=observation;
      if(observation.visibility!=='visible'||!Number.isFinite(distance)||distance<0)continue;
      if(!allowed(actor,target))continue; // Permission before reading any description.
      const item=describePerceivedPurpose(scene,observation);
      for(const p of item?.purposes??[]){
        const compiled=catalog.get(ref(p));if(!compiled)continue;
        const bindings={[compiled.recipe.slots[0]]:target};
        const admitted=compiled.recipe.steps.every(s=>{
          const caps=item.capabilities.filter(c=>c.source===s.source&&c.name===s.name&&
            (s.partName===undefined||s.partName===c.partName));
          if(caps.length!==1)return false;
          const request={action:'invoke',actor,target,source:s.source,name:s.name,
            ...(s.partName||caps[0].partName?{partName:s.partName||caps[0].partName}:{}),args:s.args};
          return allowed(actor,target,request);
        });
        if(admitted)out.push({action:'use:'+target+':'+ref(p),target,need:p.need,
          // Distance is observed; reachability is not a planning-time oracle.
          approach:distance>1.5,distance,compiled,bindings});
      }
    }
    return out;
  }
  // Explicit, bounded observation; never executed during discovery or ranking.
  function observeCondition(scene,actor,action){
    const condition=conditions.get(action);
    if(!condition||!discover(scene,actor).some(entry=>entry.action===action))return {status:'unknown'};
    const sample=observeSceneSurfaceWetness(scene,actor,condition.target);
    return sample?{status:'observed',value:sample.wetness>condition.maxWetness?'wet':'dry',tick:sample.tick}:{status:'unknown'};
  }
  function rank(scene,actor,state,minute,clock){
    const scope=clock?{...clock,actorId:actor}:undefined;
    if(state.energy<=25)return []; // The base planner requires recovery; plugins cannot override it.
    return discover(scene,actor).flatMap(entry=>{
      const value=needLevel(state,entry.need);
      // A blocked retry cools down on the resident's own committed experience.
      const last=lastUseEpisode(state,entry.action,minute,scope);
      const cooldown=last&&(last.status==='blocked'?60:180);
      if(!Number.isFinite(value)||value<=0||(last&&minute-last.minute<cooldown))return [];
      const pressureScore=Math.min(100,value),distanceCost=Math.min(10,entry.distance)/10;
      // The paired resident ranks district interests with an exploration bonus.
      // An unseen, visible object for the same interest uses that same scale;
      // an in-reach object costs no separate approach. A receipt ends novelty.
      const novelInterest=needLevel===pressure&&!last&&state.profile&&Object.hasOwn(state.profile,entry.need);
      return [{action:entry.action,need:entry.need,approach:entry.approach,
        score:pressureScore-distanceCost,resource:useResource(entry.action),
        ...(novelInterest?{pairScore:pressureScore+explorationNovelty(state.profile.curiosity,0)-(entry.approach?distanceCost:0)}:{}),
        ...(conditions.has(entry.action)?{knowledge:last?.use?.reason==='OBJECT_PURPOSE_OBSERVED_WET'
          ?{status:'historical',value:'wet',minute:last.minute}:{status:'unknown'}}:{}),
        ...(last?{experience:{minute:last.minute,status:last.status}}:{})}];
    }).sort((a,b)=>b.score-a.score||(a.action<b.action?-1:a.action>b.action?1:0));
  }
  async function execute(scene,actor,action,waitJob,scope){
    const selected=discover(scene,actor).find(c=>c.action===action);
    if(!selected)return denied('OBJECT_PURPOSE_UNAVAILABLE');
    const {target,compiled,bindings}=selected,conditioned=conditions.has(action);
    if(conditioned&&!conditionAvailable(scene,action,target)){
      // A failed remote attempt cannot expose the numeric condition or distinguish
      // a disabled sensor from a wet object. Only a proximal sample can.
      const observation=observeCondition(scene,actor,action);
      return denied(observation.status==='observed'&&observation.value==='wet'
        ?'OBJECT_PURPOSE_OBSERVED_WET':'OBJECT_PURPOSE_CONDITION_UNAVAILABLE');
    }
    const result=await runSkillRecipe(scene,compiled,{actor,bindings,waitJob,requirePhysics:true,
      authorize:req=>req.actor===actor&&req.target===target&&
        allowed(actor,target)&&allowed(actor,target,req.request),
      // A previous observation or coarse grant cannot reveal a now-hidden
      // surface's state between steps. Require fresh actor-view membership
      // and broad permission before touching the actual mounted sensor.
      ...(conditioned?{checkAvailability:req=>req.actor===actor&&req.target===target&&allowed(actor,target)&&
        perceived(scene,actor).some(item=>item.id===target&&Number.isFinite(item.distance)&&item.distance>=0)&&conditionAvailable(scene,action,target)}:{})});
    if(result.status==='succeeded'){
      const use={verified:true,jobs:result.value.steps.map(s=>s.jobId)};
      const key=compiled.recipe.id+'@'+compiled.recipe.version;
      stageResidentEffect(use,{policy:effects.get(target+':'+key)??effects.get(key),result,scene,actor,target,action,scope,
        authorized:()=>allowed(actor,target)&&result.value.steps.every((step,i)=>allowed(actor,target,{
          action:'invoke',actor,target,source:step.source,name:step.name,...(step.partName?{partName:step.partName}:{}),
          args:compiled.recipe.steps[i].args
        }))});
      return use;
    }
    const reason=result.value.steps.at(-1)?.evidence?.reason;
    return {...denied(result.value.reason),...(/^[A-Z][A-Z0-9_]{0,100}$/.test(reason??'')?{stepReason:reason}:{})};
  }
  return {rank,execute,observeCondition,hasRecipe:reference=>catalog.has(ref(reference))};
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
    offers:offers.map(({action,need,approach,experience,knowledge})=>({action,need,approach,...(experience?{experience}:{}),...(knowledge?{knowledge}:{})}))}};
}
