// Bounded, declarative authoring language. Geometry is compiled into normal editable
// mechanical drafts. No new engine object, custom code, simulation or recipe executor.
import {z} from 'zod/v4';
import {purposeKey} from '../../modules/world/spec/ObjectPurposes.js';
import {assetDigest,canonicalAssetJson} from '../../modules/asset/model/AssetInputContracts.js';
import {evaluateSkillRecipeTrials,createIsolatedSkillTrialFactory,approveSkillRecipeTrials} from '../../application/skills/SkillRecipeTrials.js';
import {requestJsonProposal} from './TaskModelClient.js';

const id=purposeKey.refine(s=>s.length<=42&&s!=='visitor');
const colour=z.string().regex(/^#[\da-f]{6}$/i);
const size=z.number().min(.09).max(1.3),height=z.number().min(.12).max(1.6);
const coord=z.number().min(-8).max(8);
const object=z.strictObject({id,label:z.string().trim().min(2).max(76),at:z.tuple([coord,coord]),shape:z.enum(['box','cylinder']),
  width:size,height,color:colour,accent:colour});
const link=z.strictObject({kind:z.enum(['heat','irrigate']),control:id,bed:id,reservoir:id.optional(),
  skill:id,description:z.string().trim().min(2).max(160)});
const schema=z.strictObject({name:z.string().trim().min(2).max(90),objects:z.array(object).min(4).max(8),links:z.array(link).length(2)});
const fail=code=>{throw Error(code);};
const receipts=new WeakSet(),env={type:'builtin',id:'blank-world'},version='1.0.0';
const digest=x=>assetDigest(new TextEncoder().encode(canonicalAssetJson(x)));
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
export const PROCESS_PROMPT=[
  'Invent an original small resource-processing world on an empty floor. Return only JSON {name,objects,links}. Not a program or success test.',
  'objects: 4 to 8 {id,label,at:[x,z],shape:"box"|"cylinder",width,height,color,accent}. Colors #rrggbb. Dimensions metres: .09<=width<=1.3 and .12<=height<=1.6. ALL ids including link.skill (also human-readable skill description is separate) match ^[A-Za-z][A-Za-z0-9_-]{0,41}$ exactly. No spaces, punctuation or Chinese characters in skill, id, or link references; name and labels can be natural language.',
  'Exactly two links: {kind:"heat",control,bed,skill,description} and {kind:"irrigate",control,bed,reservoir,skill,description}. id references to DISTINCT two physical controls, ONE shared receiving bed, ONE different reservoir; different skill names. Each skill opens its own control. Other objects are optional original scenery. No permissions or criteria.',
  'Before responding, verify: heat link has ONLY kind, control, bed, skill, description (no reservoir on heat); irrigate link adds reservoir. Use the identical single bed id in both links, never use skill as an object id. Ensure all four referenced object ids exist. Example reference graph only: controls dial_a and valve_b on bed tray_c; reservoir jar_d belongs only to valve_b. Use your own names.',
  'Actor starts at [0,0] facing +z. Place the two compact hand controls accessible and both visible in front, staggered along the same approach e.g. [-0.4,2.7],[1,4.6]; do not repeat these coordinates by default. Use at least 2.2m centre-to-centre and also 2.2m from the visitor at [0,0] for every object. Place the bed, reservoir and any scenery well away from the corridor between the visitor and each control. Stagger front/back by >2m too if in doubt. |x|,|z|<=8. Invent the design, names, dimensions, topology references and colour palette appropriate for this brief.'
].join(' ');

const thermal={schema:'agentscape.simulation-profile',schemaVersion:1,model:'lumped-thermal-v1',
  material:{name:'calibrated substrate',densityKgM3:1000,specificHeatJkgK:1000,conductivityWmK:1,provenance:'authored'},
  thermal:{mass:{mode:'explicit',massKg:1},initialTemperatureK:293.15,heatPowerW:0,ambientTemperatureK:293.15,ambientConductanceWPerK:2,contactConductanceWPerK:0}};
const needs={heat:'warmth',irrigate:'moisture'};
const part=(id,shape,position,size,color,parent=null,collision=true)=>({id,shape,position,size,color,parent,collision});
export function compileProcessBlueprint(input){
  const spec=schema.parse(input),{objects,links}=spec;
  const heat=links.find(l=>l.kind==='heat'),water=links.find(l=>l.kind==='irrigate');
  const keys=new Set(objects.map(o=>o.id));
  if(!heat||!water)fail('PROCESS_BOTH_PORTS_REQUIRED');
  if(heat.reservoir||!water.reservoir)fail('PROCESS_RESERVOIR_LINK_INVALID');
  if(heat.bed!==water.bed)fail('PROCESS_SHARED_BED_REQUIRED');
  if(heat.skill===water.skill||keys.size!==objects.length)fail('PROCESS_DUPLICATE_ID');
  const required=[heat.control,water.control,heat.bed,water.reservoir];
  if(new Set(required).size!==required.length||!required.every(k=>keys.has(k)))fail('PROCESS_TOPOLOGY_INVALID');
  const recipes=[],models=objects.map((o,i)=>{
    if(Math.hypot(...o.at)<1.2||objects.slice(0,i).some(p=>Math.hypot(o.at[0]-p.at[0],o.at[1]-p.at[1])<Math.max(1.2,.71*(o.width+p.width)+.1)))fail('PROCESS_FLOOR_CLEARANCE');
    const port=links.find(l=>l.control===o.id),height=port?Math.max(.35,Math.min(.85,o.height)):o.height,w=o.width;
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
      if(o.id===heat.bed)asset.simulation=thermal;
    }
    return model;
  });
  return freeze({spec,world:{name:spec.name,environment:env,models},recipes});
}

export async function proposeProcessWorld(brief,{proposal,configuration,signal,onCandidate}={}){
  if(typeof brief!=='string'||!brief.trim()||brief.length>600||(proposal===undefined)===(!configuration))fail('PROCESS_SOURCE_INVALID');
  const usage={origin:configuration?'llm':'local-proposal',calls:configuration?1:0,totalTokens:null};
  let data;
  try{data=proposal===undefined?await requestJsonProposal({brief},{configuration,systemPrompt:PROCESS_PROMPT,signal,timeoutMs:55000,maxTokens:2200,onUsage:n=>{usage.totalTokens=n;}}):proposal;}
  catch(error){return {status:'provider-failed',reason:/^TASK_COMPILER_[A-Z_]+$/.test(error.message)?error.message:'PROCESS_MODEL_FAILED',spec:null,trials:[],usage};}
  // Audit the bounded, parsed data before admission; an archive or model response is never executable.
  if(onCandidate)await onCandidate(structuredClone(data));
  let compiled;
  try{compiled=compileProcessBlueprint(data);}catch(error){return {status:'rejected',reason:error instanceof z.ZodError?'PROCESS_SCHEMA_INVALID':error.message,
    issues:error instanceof z.ZodError?error.issues.map(i=>({code:i.code,path:i.path})).slice(0,6):[],spec:schema.safeParse(data).data??null,trials:[],usage};}
  const trials=[];
  for(const recipe of compiled.recipes){
    const targetId=recipe.slots[0];
    const trial=await evaluateSkillRecipeTrials({candidate:{schema:'agentscape.skill-candidate',schemaVersion:1,world:compiled.world,recipe},
      criteria:[{id:'moved',kind:'interaction-verified',targetId,partName:'stroke',capability:'OPEN',source:'physical-articulation'}],
      cases:[{id:'normal'},{id:'translated',offset:[.8,0,-.35],actorPosition:[-.5,0,-.5]}],signal,
      openTrial:createIsolatedSkillTrialFactory({allowedEnvironments:[env.id]})});
    trials.push(trial);if(trial.status!=='awaiting-approval')break;
  }
  const status=trials.length===compiled.recipes.length&&trials.every(t=>t.status==='awaiting-approval')?'awaiting-approval':'rejected';
  const report=freeze({spec:compiled.spec,status,trials,digest:await digest({spec:compiled.spec,trials:trials.map(t=>t.digest)}),
    usage});
  if(status==='awaiting-approval')receipts.add(report);
  return report;
}
export async function admitProcessWorld(report,{expectedDigest,authorize}={}){
  if(!receipts.has(report)||expectedDigest!==report.digest||typeof authorize!=='function'||await authorize(report)!==true)fail('PROCESS_APPROVAL_REQUIRED');
  return {world:report.trials[0].candidate.world,spec:report.spec,recipes:await Promise.all(report.trials.map(t=>
    approveSkillRecipeTrials(t,{expectedDigest:t.digest,authorize:r=>r===t})))};
}
