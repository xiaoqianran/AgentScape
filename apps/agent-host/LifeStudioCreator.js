import {createEvolutionCreator} from './EvolutionCreator.js';
import {approveSkillRecipeTrials,createIsolatedSkillTrialFactory} from '../../application/skills/SkillRecipeTrials.js';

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
export async function approveLifeInstrument(report,{expectedDigest,authorize,allowUse,id,position}){
  const visit=visits.get(report);
  if(!visit||typeof allowUse!=='function'||typeof id!=='string'||!(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/).test(id)||
    !Array.isArray(position)||position.length!==3||!position.every(Number.isFinite))
    throw Error('LIFE_INSTRUMENT_INVALID');
  const placement=[...position];
  const {recipe,criteria}=await approveSkillRecipeTrials(report,{expectedDigest,authorize});
  const models=report.candidate.world.models;
  if(recipe.slots.length!==1||models.length!==1||models[0].id!==recipe.slots[0]||
      models[0].asset?.schema!=='agentscape.mechanical-draft')throw Error('LIFE_INSTRUMENT_UNSUPPORTED');
  const object={id,asset:models[0].asset,position:placement,
    purposes:[{need:'enjoyment',recipe:recipe.id,version:recipe.version}]};
  return {
    installation:{...visit,digest:report.digest,id},
    objects:[object],recipes:[{recipe,criteria}],
    authorize:query=>query.target===id&&allowUse(query)===true
  };
}
