// Bounded, declarative authoring language. Geometry is compiled into normal editable
// mechanical drafts. No new engine object, custom code, simulation or recipe executor.
import {z} from 'zod/v4';
import {purposeKey} from '../../modules/world/spec/ObjectPurposes.js';
import {assetDigest,canonicalAssetJson} from '../../modules/asset/model/AssetInputContracts.js';
import {evaluateSkillRecipeTrials,createIsolatedSkillTrialFactory,approveSkillRecipeTrials} from '../../application/skills/SkillRecipeTrials.js';
import {runProposalRounds} from './EvolutionCreator.js';

const id=purposeKey.refine(s=>s.length<=42&&s!=='visitor');
// The interchange references are human symbols, not engine identities.
const symbol=z.string().min(1).max(76).refine(s=>Boolean(s.trim())&&!/[\p{Cc}\p{Cf}]/u.test(s));
const colour=z.string().regex(/^#[\da-f]{6}$/i);
const size=z.number().min(.09).max(1.3),height=z.number().min(.12).max(1.6);
const coord=z.number().min(-8).max(8);
const object=z.strictObject({id:symbol,label:z.string().trim().min(2).max(76),at:z.tuple([coord,coord]),shape:z.enum(['box','cylinder']),
  width:size,height,color:colour,accent:colour});
const link=z.strictObject({kind:z.enum(['heat','irrigate']),control:symbol,bed:symbol,reservoir:symbol.optional(),
  skill:symbol,description:z.string().trim().min(2).max(160)});
const schema=z.strictObject({name:z.string().trim().min(2).max(90),objects:z.array(object).min(4).max(8),links:z.array(link).length(2)});
const fail=(code,issues=[])=>{throw Object.assign(Error(code),{issues});};
const receipts=new WeakSet(),env={type:'builtin',id:'blank-world'},version='1.0.0';
const digest=x=>assetDigest(new TextEncoder().encode(canonicalAssetJson(x)));
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
export const PROCESS_PROMPT=[
  'Invent an original small resource-processing world on an empty floor. Return only JSON {name,objects,links}. Not a program or success test.',
  'objects: 4 to 8 {id,label,at:[x,z],shape:"box"|"cylinder",width,height,color,accent}. Colors #rrggbb. Dimensions in metres: .09<=width<=1.3 and .12<=height<=1.6. width and height are the base dimensions. Controls have a small moving handle above the base. id and skill can be human names (including Chinese). Object references must match an existing id EXACTLY. Unique nonempty names.',
  'Exactly two links: {kind:"heat",control,bed,skill,description} and {kind:"irrigate",control,bed,reservoir,skill,description}. id references to DISTINCT two physical controls, ONE shared receiving bed, ONE different reservoir; different skill names. Each skill opens its own control. Other objects are optional original scenery. No permissions or criteria.',
  'Before responding, verify: heat link has ONLY kind, control, bed, skill, description (no reservoir on heat); irrigate link adds reservoir. Use the identical single bed id in both links, never use skill as an object id. Ensure all four referenced object ids exist. Example reference graph only: controls dial_a and valve_b on bed tray_c; reservoir jar_d belongs only to valve_b. Use your own names.',
  'Actor starts at [0,0] facing +z. Leave the controls reachable and visible. Objects have their actual authored widths, heights and physical colliders; leave adequate clearance for the resident, and a clear access route around blocking geometry. There is no fixed minimum centre distance. |x|,|z|<=8. Invent the design, names, dimensions, topology references and colour palette appropriate for this brief.'
].join(' ');

const thermal={schema:'agentscape.simulation-profile',schemaVersion:1,model:'lumped-thermal-v1',
  material:{name:'calibrated substrate',densityKgM3:1000,specificHeatJkgK:1000,conductivityWmK:1,provenance:'authored'},
  thermal:{mass:{mode:'explicit',massKg:1},initialTemperatureK:293.15,heatPowerW:0,ambientTemperatureK:293.15,ambientConductanceWPerK:2,contactConductanceWPerK:0}};
const needs={heat:'warmth',irrigate:'moisture'};
const part=(id,shape,position,size,color,parent=null,collision=true)=>({id,shape,position,size,color,parent,collision});
function mapSymbols(values,prefix){
  const occupied=new Set(values.filter(v=>id.safeParse(v).success)),result=new Map();
  let n=0;
  for(const value of values){
    if(id.safeParse(value).success){result.set(value,value);continue;}
    let next;do{next=prefix+'_'+(++n);}while(occupied.has(next));
    occupied.add(next);result.set(value,next);
  }
  return result;
}
export function compileProcessBlueprint(input){
  const original=schema.parse(input),{objects,links}=original;
  const heat=links.find(l=>l.kind==='heat'),water=links.find(l=>l.kind==='irrigate');
  const keys=new Set(objects.map(o=>o.id));
  const issue=(entry,key,expected)=>({path:['links',links.indexOf(entry),key],value:entry[key]??null,expected});
  if(!heat||!water)fail('PROCESS_BOTH_PORTS_REQUIRED',links.map((l,i)=>({path:['links',i,'kind'],value:l.kind,expected:'one heat and one irrigate'})));
  if(heat.reservoir||!water.reservoir)fail('PROCESS_RESERVOIR_LINK_INVALID',
    heat.reservoir?[issue(heat,'reservoir','absent for heat')]:[issue(water,'reservoir','existing reservoir object id')]);
  if(heat.bed!==water.bed)fail('PROCESS_SHARED_BED_REQUIRED',[issue(heat,'bed','same bed as irrigate'),issue(water,'bed',heat.bed)]);
  if(heat.skill===water.skill)fail('PROCESS_DUPLICATE_ID',[issue(water,'skill','unique skill name')]);
  if(keys.size!==objects.length)fail('PROCESS_DUPLICATE_ID',objects.flatMap((o,i)=>objects.findIndex(p=>p.id===o.id)!==i?
    [{path:['objects',i,'id'],value:o.id,expected:'unique object id'}]:[]));
  const roles=[[heat,'control'],[water,'control'],[heat,'bed'],[water,'reservoir']];
  const required=roles.map(([l,k])=>l[k]),invalid=roles.flatMap(([l,k],i)=>!keys.has(l[k])?
    [issue(l,k,'existing object id')]:required.indexOf(l[k])!==i?[issue(l,k,'distinct from the other physical roles')]:[]);
  if(invalid.length)fail('PROCESS_TOPOLOGY_INVALID',invalid);
  const objectIds=mapSymbols([...keys],'object'),skills=mapSymbols(links.map(l=>l.skill),'skill');
  const symbols={objects:[...objectIds],skills:[...skills]};
  const spec={...original,objects:objects.map(o=>({...o,id:objectIds.get(o.id)})),links:links.map(l=>({...l,
    control:objectIds.get(l.control),bed:objectIds.get(l.bed),skill:skills.get(l.skill),
    ...(l.reservoir?{reservoir:objectIds.get(l.reservoir)}:{})}))};
  const recipes=[],models=spec.objects.map(o=>{
    const port=spec.links.find(l=>l.control===o.id),height=o.height,w=o.width;
    const components=[part('Base',o.shape,[0,height/2,0],[w,height,w],o.color)];
    const asset={schema:'agentscape.mechanical-draft',schemaVersion:1,name:o.label,type:o.id,body:'fixed',components,motions:[]};
    const model={id:o.id,position:[o.at[0],0,o.at[1]],asset,level:port?'interactive':'physical'};
    if(port){
      const pivot=height+.20;
      components.push(part('Carriage','group',[0,pivot,0],[1,1,1],o.accent,null,false),
        part('Handle',o.shape,[0,0,0],[Math.max(.15,w*.65),.10,Math.max(.15,w*.65)],o.accent,'Carriage'));
      asset.motions.push({id:'stroke',node:'Carriage',type:'prismatic',axis:[0,1,0],limits:[0,.56],open:.46,mass:1,stiffness:600,damping:30});
      model.purposes=[{need:needs[port.kind],recipe:port.skill,version}];
      recipes.push({schema:'agentscape.skill-recipe',schemaVersion:1,id:port.skill,version,description:port.description,slots:[o.id],
        steps:[{slot:o.id,source:'asset',name:'open',partName:'stroke',args:{}}]});
    }else{
      components.push(part('Rim',o.shape,[0,height+.025,0],[w*.91,.05,w*.91],o.accent,null,false));
      if(o.id===objectIds.get(heat.bed))asset.simulation=thermal;
    }
    return model;
  });
  return freeze({spec,symbols,world:{name:spec.name,environment:env,models},recipes});
}

const rejected=(reason,issues=[],extra={})=>({status:'rejected',reason,issues,spec:null,trials:[],...extra});
function schemaIssues(error,input){
  return error.issues.slice(0,8).map(item=>{
    let value=input;for(const key of item.path){value=value&&Object.hasOwn(value,key)?value[key]:null;}
    if(typeof value==='string')value=value.slice(0,100);
    else if(typeof value!=='number'&&typeof value!=='boolean'&&value!==null)
      value=Array.isArray(value)?{type:'array',length:value.length}:{type:'object'};
    return {code:item.code,path:item.path,value,expected:item.expected??item.format??item.values??
      (item.minimum!==undefined?{min:item.minimum}:item.maximum!==undefined?{max:item.maximum}:
        item.keys?{unknownFields:item.keys.slice(0,8)}:undefined)};
  });
}
function processFeedback(report){
  const names=new Map((report.symbols?.objects??[]).map(([external,internal])=>[internal,external]));
  const external=id=>names.get(id)??id;
  const failures=(report.trials??[]).flatMap(t=>t.trials.filter(x=>!x.passed).flatMap(x=>{
    if(x.layout?.length)return x.layout.map(hit=>({reason:x.reason,...hit,object:external(hit.object),other:external(hit.other)}));
    return [{reason:x.reason??'SKILL_TRIAL_FAILED',object:external(t.candidate.recipe.slots[0])}];
  })).slice(0,8);
  return {status:report.status,reasons:[...new Set([report.reason,...failures.map(x=>x.reason)].filter(Boolean))],
    issues:[...(report.issues??[]),...failures].slice(0,8)};
}

async function evaluateProcess(data,signal){
  let compiled;
  try{compiled=compileProcessBlueprint(data);}
  catch(error){return rejected(error instanceof z.ZodError?'PROCESS_SCHEMA_INVALID':error.message,
    error instanceof z.ZodError?schemaIssues(error,data):error.issues??[]);}
  const trials=[];
  for(const recipe of compiled.recipes){
    if(signal?.aborted)return {status:'cancelled',reason:'PROCESS_CANCELLED',trials};
    const targetId=recipe.slots[0];
    const trial=await evaluateSkillRecipeTrials({candidate:{schema:'agentscape.skill-candidate',schemaVersion:1,world:compiled.world,recipe},
      criteria:[{id:'moved',kind:'interaction-verified',targetId,partName:'stroke',capability:'OPEN',source:'physical-articulation'}],
      cases:[{id:'normal'},{id:'translated',offset:[.8,0,-.35],actorPosition:[-.5,0,-.5]}],signal,
      openTrial:createIsolatedSkillTrialFactory({allowedEnvironments:[env.id],verifyLayout:true,actorQuaternion:[0,1,0,0]})});
    trials.push(trial);if(trial.status!=='awaiting-approval')break;
  }
  if(signal?.aborted)return {status:'cancelled',reason:'PROCESS_CANCELLED',trials};
  const physical=freeze({spec:compiled.spec,symbols:compiled.symbols,trials,
    digest:await digest({spec:compiled.spec,symbols:compiled.symbols,trials:trials.map(t=>t.digest)})});
  if(trials.length!==compiled.recipes.length||trials.some(t=>t.status!=='awaiting-approval'))
    return rejected('PROCESS_RECIPE_TRIAL_FAILED',[],physical);
  // Temporary trusted test admission only, with no published bundle or durable
  // grant. Validate discovery and the integrated resource goal independently.
  receipts.add(physical);
  let session,integrated;
  try{
    const {openProcessWorld}=await import('./ProcessWorld.mjs');
    session=await openProcessWorld(physical,{expectedDigest:physical.digest,authorize:r=>r===physical,allowUse:()=>true,signal});
    const result=await session.solve();
    integrated={...result,jobs:result.trace.flatMap(step=>(step.jobs??[]).map(id=>session.scene.getJob(id)))};
  }catch(error){
    if(signal?.aborted)return {status:'cancelled',reason:'PROCESS_CANCELLED',trials};
    return rejected('PROCESS_RESIDENT_TRIAL_FAILED',[],physical);
  }finally{session?.close();receipts.delete(physical);}
  const {goal,trace}=integrated;
  const status=goal.verified?'awaiting-approval':'rejected';
  const issues=[];
  if(status==='rejected'){
    for(const [kind,need] of Object.entries(needs)){
      const used=trace.find(t=>t.need===need);
      if(!used?.verified){
        const link=compiled.spec.links.find(l=>l.kind===kind);
        const name=compiled.symbols.objects.find(([,v])=>v===link.control)?.[0];
        issues.push({object:name,reason:used?.stepReason??used?.reason??'RESIDENT_CONTROL_NOT_DISCOVERED'});
      }
    }
  }
  return freeze({...physical,status,integrated,digest:await digest({physical:physical.digest,integrated}),
    ...(status==='rejected'?{reason:'PROCESS_RESIDENT_GOAL_INCOMPLETE',issues}:{})});
}

export async function proposeProcessWorld(brief,{proposal,configuration,request,signal,onCandidate,onRound,maxAttempts=3,maxElapsedMs=175000}={}){
  if(typeof brief!=='string'||!brief.trim()||brief.length>600||(proposal===undefined)===(!configuration))fail('PROCESS_SOURCE_INVALID');
  const origin=configuration?'llm':'local-proposal';
  const result=await runProposalRounds({input:{brief},systemPrompt:PROCESS_PROMPT,configuration,request,signal,onRound,onCandidate,
    provider:configuration?undefined:{propose:()=>structuredClone(proposal)},maxAttempts:configuration?maxAttempts:1,
    maxTokens:2200,timeoutMs:55000,maxElapsedMs,describeFeedback:processFeedback,
    evaluate:async({propose,signal})=>{
      let data;
      try{data=await propose(signal);}
      catch(error){return {status:'provider-failed',reason:/^TASK_COMPILER_[A-Z_]+$/.test(error.message)?error.message:'PROCESS_MODEL_FAILED',spec:null,trials:[]};}
      try{return await evaluateProcess(data,signal);}
      catch{return rejected('PROCESS_TRIAL_EXECUTION_FAILED');}
    }});
  const report=freeze({...result.report,status:result.status,attempts:result.attempts,
    usage:{...result.usage,origin,calls:configuration?result.usage.calls:0}});
  if(report.status==='awaiting-approval')receipts.add(report);
  return report;
}
export async function admitProcessWorld(report,{expectedDigest,authorize}={}){
  if(!receipts.has(report)||expectedDigest!==report.digest||typeof authorize!=='function'||await authorize(report)!==true)fail('PROCESS_APPROVAL_REQUIRED');
  return {world:report.trials[0].candidate.world,spec:report.spec,recipes:await Promise.all(report.trials.map(t=>
    approveSkillRecipeTrials(t,{expectedDigest:t.digest,authorize:r=>r===t})))};
}
