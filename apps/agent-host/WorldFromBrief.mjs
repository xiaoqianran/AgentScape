import {createEvolutionCreator} from './EvolutionCreator.js';
import {approveSkillRecipeTrials,createIsolatedSkillTrialFactory} from '../../application/skills/SkillRecipeTrials.js';
import {assetDigest,canonicalAssetJson} from '../../modules/asset/model/AssetInputContracts.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {openScene} from '../../application/scene/SceneFacade.js';
import {residentAffordances} from '../life/domain/residents/ResidentAffordances.mjs';

const environment='blank-world', actorId='visitor', reports=new WeakSet();
const failure=code=>Object.assign(new Error(code),{code});
const criteria=[{id:'cycled',kind:'interaction-verified',targetId:'device',capability:'CLOSE',source:'physical-articulation'}];
const cases=[{id:'approach_north',actorPosition:[0,0,0]},{id:'approach_offset',offset:[1.5,0,0],actorPosition:[-1,0,.5]}];
// A bounded interaction family, not a theme, object catalogue, or resident script.
// The host fixes the observable task; the model supplies all placed content.
const contract=[
  'Create a themed exhibit from scratch on builtin blank-world (floor and light only).',
  'Choose the world name and 3–6 original spatially separated models; EVERY asset must be a mechanical-draft, no builtin props.',
  'Use model.position in metres (not transform), y=0, centres at least 1m apart, |x|,|z|<=8.',
  'Exactly one interactive model id=device. A visitor at [0,0,0] faces +Z: leave the mechanism visible and approachable from there. No central aisle or fixed placement is required. Choose its single joint, shape, motion, colours and construction.',
  'Add a small stable plinth, a root-level pivot group, and a collision-enabled moving child above (with clearance from) the plinth. Vertical slide or rotation.',
  'Recipe: slots=["device"], two steps source=asset: open then close on the same partName, equal to your motion id. Add purposes=[{need:"curiosity",recipe:<your recipe id>,version:"1.0.0"}] only to device.',
  'Other models have original distinct type/id, at most 8 components each, motions:[], level:"physical", no purposes; place them off the approach aisle. Box uses full sizes; sphere sizes all equal; cylinder x=z.',
  'Write the required schema and schemaVersion keys exactly, also for recipe and for every asset. ASCII identifiers, e.g. version:"1.0.0", limits:[0,0.6], mass:1, stiffness:500, damping:30. JSON only; no metadata or notes.',
  'Coordinates: model.position is WORLD space; ALL component positions are LOCAL (a fixed base is centred at [0,h,0], NOT [model.x,h,model.z]). A moving child uses its offset from its pivot. Never repeat the world offset inside the draft.',
  'Never create static root groups: all static shapes have parent:null. The ONLY group is the moving pivot, parent:null. Moving collider child uses parent:pivotId. Separate motion part id and node id. No nested groups. One fixed collider box at e.g. y=.2, moving pivot well above it, clearance along full travel.',
  'Do not put the visitor in the model list. Within these constraints interpret the supplied problem.'
].join(' ');
function checkExhibit({world,recipe}){
  const fail=()=>{throw failure('WORLD_EXHIBIT_CONTRACT');};
  if(world.environment.id!==environment||world.models.length<3||world.models.length>6||
    recipe.slots.join(',')!=='device'||recipe.steps.map(s=>s.name).join(',')!=='open,close')fail();
  const positions=[];
  for(const m of world.models){
    const p=m.position,a=m.asset,active=m.id==='device';
    if(!p||p[1]!==0||Math.abs(p[0])>8||Math.abs(p[2])>8)throw failure('WORLD_EXHIBIT_OFF_FLOOR');
    if(a?.schema==='agentscape.mechanical-draft'&&a.components.some(c=>c.size.some(v=>v>6)||c.position.some(v=>Math.abs(v)>4)))throw failure('WORLD_EXHIBIT_LOCAL_EXTENTS');
    if(m.id===actorId||m.transform||m.interactionPoints||
      positions.some(q=>Math.hypot(q[0]-p[0],q[2]-p[2])<1)||a?.schema!=='agentscape.mechanical-draft'||
      a.components.length>8||a.motions.length!==(active?1:0)||a.body==='dynamic')fail();
    positions.push(p);
    if(active){
      const purpose=m.purposes?.[0];
      if(m.purposes?.length!==1||purpose.need!=='curiosity'||purpose.recipe!==recipe.id||purpose.version!==recipe.version||
        recipe.steps.some(s=>s.source!=='asset'||s.partName!==a.motions[0].id||Object.keys(s.args).length))fail();
    }else if(m.purposes)fail();
  }
}

// Lossless interchange: some exporters wrap all nodes in an identity, non-rendering group.
// Never fix numerical values, collisions, nonidentity frames, references, or failed trials.
export async function canonicalizeExhibit(json,audit){
  const digest=value=>assetDigest(new TextEncoder().encode(canonicalAssetJson(value)));
  const before=await digest(json),removed=[];
  if(!Array.isArray(json?.world?.models)||json.world.models.length>12)return json;
  for(const m of json.world.models){
    const a=m?.asset;if(a?.schema!=='agentscape.mechanical-draft'||!Array.isArray(a.components)||a.components.length>64||!Array.isArray(a.motions)||a.motions.length>12)continue;
    const wrappers=a.components.filter(c=>c&&typeof c.id==='string'&&/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(c.id)&&
      a.components.filter(n=>n?.id===c.id).length===1&&c.shape==='group'&&c.parent===null&&c.collision===false&&
      Array.isArray(c.position)&&c.position.length===3&&c.position.every(x=>x===0)&&Array.isArray(c.size)&&c.size.length===3&&c.size.every(x=>Number.isFinite(x)&&x>0&&x<=100)&&
      /^#[a-fA-F0-9]{6}$/.test(c.color)&&Object.keys(c).every(k=>['id','shape','position','size','parent','color','collision'].includes(k))&&
      a.components.some(n=>n?.parent===c.id)&&!a.motions.some(j=>j?.node===c.id));
    if(!wrappers.length)continue;
    const ids=new Set(wrappers.map(c=>c.id));
    a.components=a.components.filter(c=>!ids.has(c?.id)).map(c=>ids.has(c?.parent)?{...c,parent:null}:c);
    removed.push({model:m.id,identityRootGroups:[...ids]});
  }
  audit.push({rule:'remove-identity-root-v1',before,after:removed.length?await digest(json):before,removed});
  return json;
}

export async function proposeWorldFromBrief(brief,options,{signal}={}){
  if(typeof brief!=='string'||!brief.trim()||brief.length>600)throw failure('WORLD_BRIEF_INVALID');
  const normalization=[];
  const create=createEvolutionCreator({...options,authoringInstructions:contract,adaptProposal:data=>canonicalizeExhibit(data,normalization)}),isolated=createIsolatedSkillTrialFactory({allowedEnvironments:[environment]});
  const result=await create({trigger:{kind:'user-request',id:'world_exhibit',summary:brief},
    capabilities:[{source:'asset',name:'open'},{source:'asset',name:'close'}],criteria,cases,signal,
    openTrial:args=>{checkExhibit(args.candidate);return isolated(args);}});
  if(result.status==='awaiting-approval')reports.add(result.report);
  return {...result,normalization};
}

// No live authority in a JSON file. A different host must issue its own grant.
// The caller owns scene disposal and decides when to export, not the author.
export async function openApprovedWorld(report,{expectedDigest,authorize,allowUse}={}){
  if(!reports.has(report)||typeof allowUse!=='function')throw failure('WORLD_CREATOR_PROOF_REQUIRED');
  const compiled=await approveSkillRecipeTrials(report,{expectedDigest,authorize});
  const {world}=report.candidate;
  const scene=await openScene({project:{schema:'agentscape.scene-project',schemaVersion:1,name:world.name,
    environment:world.environment,objects:[{id:actorId,asset:'builtin://agent',level:'physical',transform:{position:[0,0,0],quaternion:[0,1,0,0]}}]}});
  // Trial role "device" is intentionally not the live world's object ID.
  const members=new Set();
  try{
    for(const [index,model] of world.models.entries()){
      const id='piece_'+(index+1);
      const result=await scene.addModel({...model,id});
      if(result.status!=='succeeded'||result.admission?.status!=='ready')throw failure('WORLD_CREATOR_ADMISSION_FAILED');
      members.add(id);
    }
    const bundle=(await scene.save()).value,contentLock=bundle.lock.content;
    const grant=(ownedScene,policy)=>{
      const catalog=residentAffordances({recipes:[compiled],authorize:req=>req.actor===actorId&&members.has(req.target)&&policy(req)===true});
      return {
        scene:ownedScene,actorId,
        rank:(state,minute)=>catalog.rank(ownedScene,actorId,state,minute),
        execute:(action,waitJob)=>catalog.execute(ownedScene,actorId,action,waitJob)
      };
    };
    return {...grant(scene,allowUse),bundle,
      // A package is not a grant. Only this particular admitted initial bundle can be rebound.
      async reopen(input,newGrant){
        if(input?.lock?.content!==contentLock||typeof newGrant!=='function')throw failure('WORLD_CREATOR_REBIND_DENIED');
        return grant(await openScenePackage(input),newGrant);
      }};
  }catch(error){scene.close();throw error;}
}
