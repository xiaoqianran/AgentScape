import * as z from 'zod/v4';
import {profileSchema} from './ResidentPlanner.mjs';
import {compileSkillRecipe,runSkillRecipe} from '../../../../application/skills/SkillRecipe.js';

const key='[A-Za-z][A-Za-z0-9_-]{0,63}',version='\\d{1,6}\\.\\d{1,6}\\.\\d{1,6}';
export const useKey=z.string().regex(new RegExp('^use:'+key+':'+key+'@'+version+'$'));
export const isUse=action=>typeof action==='string'&&action.startsWith('use:');
export const useResource=action=>isUse(action)?'object:'+action.split(':')[1]:undefined;
export const useEvidence=z.discriminatedUnion('verified',[
  z.strictObject({verified:z.literal(true),jobs:z.array(z.string().min(1).max(256)).min(1).max(16)}),
  z.strictObject({verified:z.literal(false),reason:z.string().min(1).max(160),stepReason:z.string().regex(/^[A-Z][A-Z0-9_]{0,100}$/).optional()})
]);
const ref=p=>p.recipe+'@'+p.version;
const denied=reason=>({verified:false,reason});
const eligible=c=>c?.available===true||c?.canApproach===true;
const defaultProfile=profileSchema.parse({});
const pressure=(state,need)=>{
  if(need==='energy'||need==='enjoyment')return 100-state[need];
  const profile=state.profile??defaultProfile;
  const interest=Object.hasOwn(profile,need)?profile[need]:undefined;
  return typeof interest==='number'?interest*(1-state.enjoyment/150):0;
};

// The trusted host admits exact recipe versions and grants access per resident.
// Object metadata is just a reference. No registry of furniture types or editor actions.
export function residentAffordances({recipes,authorize,needLevel=pressure}){
  if(typeof authorize!=='function'||typeof needLevel!=='function'||!Array.isArray(recipes)||recipes.length>128)
    throw Error('INVALID_RESIDENT_CATALOG');
  const catalog=new Map();
  for(const {recipe,criteria} of recipes){
    const c=compileSkillRecipe(recipe,criteria),id=c.recipe.id+'@'+c.recipe.version;
    if(catalog.has(id)||c.recipe.slots.length!==1||!c.criteria.some(check=>check.kind==='interaction-verified'))
      throw Error('INVALID_RESIDENT_RECIPE');
    catalog.set(id,c);
  }
  const allowed=(actor,target,request=null)=>authorize({actor,target,request})===true;
  function discover(scene,actor){
    const perception=scene.observeAgents({actorIds:[actor],view:'actor'}).observations?.[0];
    if(perception?.actorId!==actor||perception.view!=='actor'||perception.status!=='observed')return [];
    const out=[];
    for(const {id:target,distance} of perception.observations??[]){
      if(!Number.isFinite(distance)||distance<0)continue;
      if(!allowed(actor,target))continue; // Filter before inspecting any private state.
      let item;
      try{item=scene.inspect(target,{actor});}catch(error){if(error.code==='OBJECT_NOT_FOUND')continue;throw error;}
      for(const p of item?.purposes??[]){
        const compiled=catalog.get(ref(p)); if(!compiled)continue;
        const bindings={[compiled.recipe.slots[0]]:target};
        let available=true,approach=false;
        for(const [i,s] of compiled.recipe.steps.entries()){
          const caps=item.capabilities.filter(c=>c.source===s.source&&c.name===s.name&&
            (s.partName===undefined||s.partName===c.partName)&&c.executor==='interaction');
          const request={action:'invoke',actor,target,source:s.source,name:s.name,
            ...(s.partName||caps[0]?.partName?{partName:s.partName||caps[0].partName}:{}),args:s.args};
          // Later steps can depend on changes made by earlier steps.
          if(caps.length!==1||!allowed(actor,target,request)||(i===0&&!eligible(caps[0]))){available=false;break;}
          if(i===0)approach=caps[0].available!==true;
        }
        if(available)out.push({action:'use:'+target+':'+ref(p),target,need:p.need,approach,distance,compiled,bindings});
      }
    }
    return out;
  }
  function rank(scene,actor,state,minute){
    if(state.energy<=25)return []; // The base planner requires recovery; plugins cannot override it.
    return discover(scene,actor).flatMap(entry=>{
      const value=needLevel(state,entry.need);
      // A blocked retry uses engine re-observation, not a prediction or remembered permission.
      const last=state.history.findLast(e=>e.action===entry.action);
      const cooldown=last&&(last.status==='blocked'?60:180);
      if(!Number.isFinite(value)||value<=0||(last&&minute-last.minute<cooldown))return [];
      return [{action:entry.action,need:entry.need,approach:entry.approach,
        score:Math.min(100,value)-Math.min(10,entry.distance)/10,resource:useResource(entry.action)}];
    }).sort((a,b)=>b.score-a.score||(a.action<b.action?-1:a.action>b.action?1:0));
  }
  async function execute(scene,actor,action,waitJob){
    const selected=discover(scene,actor).find(c=>c.action===action);
    if(!selected)return denied('OBJECT_PURPOSE_UNAVAILABLE');
    const {target,compiled,bindings}=selected;
    const result=await runSkillRecipe(scene,compiled,{actor,bindings,waitJob,requirePhysics:true,
      authorize:req=>req.actor===actor&&req.target===target&&allowed(actor,target,req.request)});
    if(result.status==='succeeded')return {verified:true,jobs:result.value.steps.map(s=>s.jobId)};
    const reason=result.value.steps.at(-1)?.evidence?.reason;
    return {...denied(result.value.reason),...(/^[A-Z][A-Z0-9_]{0,100}$/.test(reason??'')?{stepReason:reason}:{})};
  }
  return {rank,execute,hasRecipe:reference=>catalog.has(ref(reference))};
}

// Both single and paired planners consume the same scored candidates. Existing
// routes remain unchanged when no object satisfies a current need.
export function withResidentOffers(intent,offers){
  if(!offers.length)return intent;
  if(intent.ranked){
    const ranked=[...intent.ranked,...offers].sort((a,b)=>b.score-a.score);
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
    offers:offers.map(({action,need,approach})=>({action,need,approach}))}};
}
