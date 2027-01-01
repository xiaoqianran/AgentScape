import * as z from 'zod/v4';
import {compileSkillRecipe,runSkillRecipe} from '../../../../application/skills/SkillRecipe.js';
import {managedHostWorld} from '../../../../application/scene/ManagedHostBindings.js';
import {RESIDENT_ARTICULATION,residentArticulationHint} from '../../../../modules/world/runtime/interaction/ResidentArticulationAccess.js';
import {currentPurposeIncarnation} from './ResidentPerception.mjs';
import {jobId} from './ResidentMemory.mjs';

const label=z.string().trim().min(1).max(48).regex(/^[^\u0000-\u001f\u007f]+$/u);
const target=z.string().min(1).max(256);
const operation={name:residentArticulationHint.shape.name,partName:residentArticulationHint.shape.partName};
const step=z.strictObject({target,...operation});
const instruction=z.strictObject({slot:z.int().min(0).max(7),...operation});
export const sequence=z.array(instruction).min(1).max(16).refine(steps=>{
  const slots=[...new Set(steps.map(s=>s.slot))];
  return slots.every((slot,i)=>slot===i);
});
const procedure=z.strictObject({name:label,minute:z.int().nonnegative(),steps:sequence});
const limit=8;
export const proceduresSchema=z.array(procedure).max(limit).refine(xs=>new Set(xs.map(s=>s.name)).size===xs.length);
export const tryProcedure={trySteps:z.array(step).min(1).max(16),learnAs:label.optional()};
export const reuseProcedure={repeat:label,targets:z.array(target).min(1).max(8)};
// A failed attempt recalls the proposed moves, never partial jobs or rights.
const sample=z.strictObject({step:z.int().min(0).max(15),target,joint:z.enum(['prismatic','revolute']),
  before:z.number().finite(),after:z.number().finite()}).refine(s=>Number.isFinite(s.after-s.before));
export const procedureReceipt=z.strictObject({steps:sequence,jobs:z.array(z.string().regex(jobId)).min(1).max(16).optional(),
  samples:z.array(sample).min(1).max(16).optional(),physicsTicks:z.int().nonnegative().optional(),reason:z.string().regex(/^[A-Z][A-Z0-9_]{0,79}$/).optional()})
  .refine(r=>!r.jobs||r.jobs.length===r.steps.length&&new Set(r.jobs).size===r.jobs.length)
  .refine(r=>!r.reason||!r.jobs)
  .refine(r=>!r.samples||!!r.jobs&&r.samples.every(s=>s.step<r.steps.length)&&
    new Set(r.samples.map(s=>s.step)).size===r.samples.length&&
    r.samples.every(s=>r.samples.every(t=>(r.steps[s.step].slot===r.steps[t.step].slot)===(s.target===t.target))));

export function rememberProcedure(previous=[],procedure,minute){
  return [...previous.filter(p=>p.name!==procedure.name),{...procedure,minute}].slice(-limit);
}

// Only keep the shape of the sequence. A future attempt must bind the slots
// to a new set of live, visible, authorized objects (possibly the same ones).
function bind(input,learned){
  if('trySteps' in input){
    const targets=[...new Set(input.trySteps.map(s=>s.target))];
    if(targets.length>8)return;
    const steps=input.trySteps.map(({target,...op})=>({slot:targets.indexOf(target),...op}));
    return {targets,steps,learn:input.learnAs?{name:input.learnAs,steps}:undefined};
  }
  const {targets,repeat}=input;
  const saved=learned?.find(p=>p.name===repeat);
  if(!saved||new Set(targets).size!==targets.length||Math.max(...saved.steps.map(s=>s.slot))+1!==targets.length)return;
  return {targets,steps:saved.steps};
}

function compile({targets,steps}){
  const slots=targets.map((_,i)=>'object_'+i);
  const recipe={schema:'agentscape.skill-recipe',schemaVersion:1,id:'resident_trial',version:'1.0.0',
    description:'Private experiment with visible articulated parts',slots,
    steps:steps.map(s=>({...s,slot:slots[s.slot],source:'asset',args:{}}))};
  // Every step needs a new physical job. Check the last operation per joint
  // independently, since it may supersede an earlier step on that joint.
  const criteria=new Map();
  for(const [i,{slot,name,partName}] of recipe.steps.entries())
    criteria.set(slot+':'+partName,{id:'joint_'+i,kind:'interaction-verified',targetId:slot,
      capability:name.toUpperCase(),partName,source:'physical-articulation'});
  return {compiled:compileSkillRecipe(recipe,[...criteria.values()]),
    bindings:Object.fromEntries(slots.map((slot,i)=>[slot,targets[i]]))};
}

// One policy flight, one private set of bindings. The callback receives
// only names. It never gets an asset identity, executor or admission token.
export function prepareProcedures(scene,actor,authorize,allowPart,{research=false}={}){
  const {store}=managedHostWorld(scene);
  const self=store.get(actor),offered=new Map();
  const matches=(a,b)=>a.name===b.name&&a.partName===b.partName;
  function permitted(id,record,hint){
    const {name,partName}=hint;
    const request={action:'invoke',actor,target:id,source:'asset',name,partName,args:{}};
    if(!currentPurposeIncarnation(scene,actor,self)||!currentPurposeIncarnation(scene,id,record)||
      record.purposes?.length||record.assetId!==hint.assetId)return false;
    try{
      return authorize({actor,target:id,request:null})===true&&authorize({actor,target:id,request})===true&&
        allowPart({actor,target:id,name,partName})===true;
    }catch{return false;}
  }
  const jointOf=(record,h)=>record.manifest.parts?.[h.partName]?.joint?.type;
  const coordinateOf=(actions,h)=>actions?.find(a=>a.action===h.name&&a.partName===h.partName)?.state?.coordinate;
  function capture({id,actionHints=[]}){
    if(!store.has(id))return;
    const record=store.get(id);
    const candidates=actionHints.filter(h=>residentArticulationHint.safeParse(h).success&&permitted(id,record,h)).slice(0,16);
    if(!candidates.length)return;
    return ()=>{
      const live=candidates.filter(h=>permitted(id,record,h));
      offered.set(id,{record,live});
      const actions=research&&live.length?scene.inspect(id,{actor}).actions:null;
      return live.map(h=>{
        const op={name:h.name,partName:h.partName};
        if(!research)return op;
        const coordinate=coordinateOf(actions,h);
        return Number.isFinite(coordinate)?{...op,joint:jointOf(record,h),coordinate}:op;
      });
    };
  }
  function prepare(input,learned,prediction){
    const bound=bind(input,learned);
    if(!bound)return;
    const {targets,steps,learn}=bound;
    const operations=steps.map(s=>{
      const id=targets[s.slot],entry=offered.get(id);
      const hint=entry?.live.find(h=>matches(h,s));
      if(hint)return {id,hint,record:entry.record};
    });
    if(operations.some(op=>!op))return;
    const {compiled,bindings}=compile(bound);
    const allowed=op=>permitted(op.id,op.record,op.hint);
    const lookup=({target,request})=>operations.find(op=>op.id===target&&matches(op.hint,request));
    // Observe the actual endpoints of each touched joint, including ordinary
    // experiments. A prediction selects one sample for its existing witness
    // contract; it does not enable otherwise unavailable sensing.
    const measured=prediction&&operations[prediction.step];
    const unit=measured&&jointOf(measured.record,measured.hint);
    if(prediction&&(!measured||unit!==prediction.joint))return;
    const sameJoint=(a,b)=>a.id===b.id&&a.hint.partName===b.hint.partName;
    const indexed=operations.map((op,step)=>({op,step,joint:jointOf(op.record,op.hint)}));
    const selected=indexed.filter(({op,step,joint})=>
      ['prismatic','revolute'].includes(joint)&&(research?operations.findIndex(a=>sameJoint(a,op))===step:prediction?.step===step));
    function coordinates(){
      const observed=new Map(),result=new Map();
      for(const {op,step} of selected){
        if(!allowed(op))continue;
        try{
          if(!observed.has(op.id))observed.set(op.id,scene.inspect(op.id,{actor}).actions);
          const coordinate=coordinateOf(observed.get(op.id),op.hint);
          if(Number.isFinite(coordinate))result.set(step,coordinate);
        }catch{/* A missing sample cannot manufacture evidence or block an otherwise valid operation. */}
      }
      return result;
    }
    let measurement;
    async function execute(waitJob){
      const before=coordinates(),world=managedHostWorld(scene),tick=world.simulation.tick;
      const result=await runSkillRecipe(scene,compiled,{actor,bindings,waitJob,requirePhysics:true,
        authorize:req=>{
          if(req.actor!==actor)return false;
          if(!req.request)return operations.every(allowed);
          const op=lookup(req);
          return !!op&&allowed(op);
        },
        actorCapabilities:req=>{
          const op=lookup(req);
          if(!op||!allowed(op))return [];
          return [{...op.hint,admission:{capabilities:[RESIDENT_ARTICULATION],expectedAssetId:op.hint.assetId}}];
        }});
      const elapsed=world.simulation.tick-tick;
      const cost=research&&Number.isSafeInteger(elapsed)&&elapsed>=0?{physicsTicks:elapsed}:{};
      if(result.status==='succeeded'&&operations.every(allowed)){
        const after=coordinates(),samples=selected.flatMap(({op,step,joint})=>
          before.has(step)&&after.has(step)?[{step,target:op.id,joint,before:before.get(step),after:after.get(step)}]:[]);
        const predicted=prediction&&samples.find(s=>sameJoint(operations[s.step],measured));
        if(predicted)measurement={before:predicted.before,after:predicted.after,targets:[...targets]};
        return {steps,jobs:result.value.steps.map(s=>s.jobId),...(research&&samples.length?{samples}:{}),...cost};
      }
      const last=result.value?.steps?.at(-1);
      const reason=[last?.evidence?.reason,last?.diagnostics?.[0]?.code,result.value?.reason,result.diagnostics?.[0]?.code]
        .find(value=>typeof value==='string'&&/^[A-Z][A-Z0-9_]{0,79}$/.test(value));
      return {steps,...(research&&reason?{reason}:{}),...cost};
    }
    return {execute,learn,measurement:()=>measurement};
  }
  return {capture,prepare};
}
