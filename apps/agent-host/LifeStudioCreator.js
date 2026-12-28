import {createEvolutionCreator} from './EvolutionCreator.js';
import {approveSkillRecipeTrials,createIsolatedSkillTrialFactory} from '../../application/skills/SkillRecipeTrials.js';
import {installationApproval,installationDigest,installationLimit,installationPurpose,recipeIdentity} from '../life/domain/residents/ResidentInstallations.mjs';
import {bindInstallationEffect} from '../life/domain/residents/ResidentEffects.mjs';

// Only a trusted Node caller supplies the brief and independent acceptance plan.
// A visit grants one attempt sequence across host restarts, never publication rights.


const visits=new WeakMap();
export function createLifeStudioCreator(options, {allowedEnvironments, capabilities, criteria, cases}) {
  const create = createEvolutionCreator(options);
  const openTrial = createIsolatedSkillTrialFactory({allowedEnvironments});
  const plan = structuredClone({capabilities, criteria, cases});
  return async function propose({host, principal, id, summary, signal}) {
    signal?.throwIfAborted();
    const visitMinute = await host.claimStudioVisit(principal);
    const result = await create({...plan, openTrial, signal, trigger:{kind:'user-request', id, summary}});
    if(result.report)visits.set(result.report,{visitMinute,worldKey:host.observe(principal).worldKey});
    return {...result, visitMinute};
  };
}

// Trusted host adapter. Approval and runtime access are separate decisions.
// The target world supplies placement and recipient policy, never the proposal.
export const approveLifeObject=(report,options)=>approveObject(report,options,false);
// Compatibility for pre-purpose instrument proposals; new callers must declare
// the intended use inside the candidate that underwent independent trials.
export const approveLifeInstrument=(report,options)=>approveObject(report,options,true);
async function approveObject(report,{expectedDigest,authorize,allowUse,id,position,effect},legacy){
  const visit=visits.get(report);
  if(!visit||typeof allowUse!=='function'||typeof id!=='string'||!(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/).test(id)||
    !Array.isArray(position)||position.length!==3||!position.every(Number.isFinite))
    throw Error(legacy?'LIFE_INSTRUMENT_INVALID':'LIFE_CREATION_INVALID');
  const placement=[...position];
  const {recipe,criteria}=structuredClone(await approveSkillRecipeTrials(report,{expectedDigest,authorize}));
  const models=report.candidate.world.models;
  if(recipe.slots.length!==1||models.length!==1||models[0].id!==recipe.slots[0]||
      models[0].asset?.schema!=='agentscape.mechanical-draft')throw Error(legacy?'LIFE_INSTRUMENT_UNSUPPORTED':'LIFE_CREATION_UNSUPPORTED');
  const asset=structuredClone(models[0].asset);
  const purposes=models[0].purposes;
  if((!purposes&&!legacy)||(purposes&&(purposes.length!==1||purposes[0].recipe!==recipe.id||purposes[0].version!==recipe.version)))
    throw Error('LIFE_CREATION_PURPOSE_MISMATCH');
  const need=purposes?.[0].need;
  const approval=installationApproval.parse({schemaVersion:2,...visit,digest:report.digest,id,
    draftSha256:installationDigest(asset),recipe:recipeIdentity({recipe,criteria}),position:placement,...(need?{need}:{})});
  const object={id,asset,position:placement,purposes:[installationPurpose(approval)]};
  const effectPolicy=effect===undefined?undefined:bindInstallationEffect(approval,effect,{recipe,criteria});
  return makeCatalogue([freeze({approval,object,recipe:{recipe,criteria},allowUse,effectPolicy})],true);
}

// Trusted host composition only. Each input is an actual, original approved
// adapter (or a previously composed catalogue), not its serializable fields.
// A recipe implementation is shared only at the same exact content/version.
export const composeLifeInstrumentCatalog=composeLifeObjectCatalog;
export function composeLifeObjectCatalog(adapters){
  if(!Array.isArray(adapters)||!adapters.length||adapters.length>installationLimit)
    throw Error('LIFE_INSTALLATION_LIMIT');
  return makeCatalogue(adapters.flatMap(readApprovedLifeCatalogue));
}
export function readApprovedLifeCatalogue(catalogue){
  const entries=approved.get(catalogue);
  if(!entries)throw Error('LIFE_INSTALLATION_PROOF_REQUIRED');
  return entries;
}

const approved=new WeakMap();
function freeze(value){
  if(value&&typeof value==='object'){
    for(const child of Object.values(value))freeze(child);
    Object.freeze(value);
  }
  return value;
}
function makeCatalogue(entries,single=false){
  if(!entries.length||entries.length>installationLimit)throw Error('LIFE_INSTALLATION_LIMIT');
  const recipients=new Map(),versions=new Map(),recipes=[],visitsSeen=new Set();
  const worldKey=entries[0].approval.worldKey;
  for(const entry of entries){
    const {approval:a}=entry,key=a.recipe.id+'@'+a.recipe.version,prior=versions.get(key);
    if(a.worldKey!==worldKey||recipients.has(a.id)||visitsSeen.has(a.visitMinute)||prior&&prior!==a.recipe.sha256)
      throw Error('LIFE_INSTALLATION_CONFLICT');
    recipients.set(a.id,entry);visitsSeen.add(a.visitMinute);
    if(!prior){versions.set(key,a.recipe.sha256);recipes.push(entry.recipe);}
  }
  const catalogue=freeze({
    ...(single?{installation:entries[0].approval}:{installations:entries.map(e=>e.approval)}),
    objects:entries.map(e=>e.object),recipes,
    effectPolicies:entries.flatMap(e=>e.effectPolicy?[e.effectPolicy]:[]),
    authorize:query=>recipients.get(query.target)?.allowUse(query)===true
  });
  approved.set(catalogue,Object.freeze([...entries]));
  return catalogue;
}
