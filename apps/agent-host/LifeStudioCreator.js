import {createEvolutionCreator} from './EvolutionCreator.js';
import {createIsolatedSkillTrialFactory} from '../../application/skills/SkillRecipeTrials.js';

// Only a trusted Node caller supplies the brief and independent acceptance plan.
// A visit grants one attempt sequence per host session, never publication rights.


export function createLifeStudioCreator(options, {allowedEnvironments, capabilities, criteria, cases}) {
  const create = createEvolutionCreator(options);
  const openTrial = createIsolatedSkillTrialFactory({allowedEnvironments});
  const plan = structuredClone({capabilities, criteria, cases});
  return async function propose({host, principal, id, summary, signal}) {
    signal?.throwIfAborted();
    const visitMinute = host.claimStudioVisit(principal);
    const result = await create({...plan, openTrial, signal, trigger:{kind:'user-request', id, summary}});
    return {...result, visitMinute};
  };
}
