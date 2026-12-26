import { createEvolutionCreator } from '../../apps/agent-host/EvolutionCreator.js';
import { createIsolatedSkillTrialFactory } from '../../application/skills/SkillRecipeTrials.js';
import { installHeadlessAssetIO } from '../../apps/mcp-server/HeadlessAssetIO.js';
import { observatoryCandidate,observatoryCriteria,observatoryCases } from './observatoryInstrument.mjs';

const args=process.argv.slice(2);
if (args.some(arg=>arg!=='--llm') || args.length>1) throw Error('Usage: node examples/evolution/create-observatory.mjs [--llm]');
const useModel=args.includes('--llm');
const configuration=useModel?{
  baseUrl:process.env.AGENTSCAPE_EVOLUTION_BASE_URL,
  apiKey:process.env.AGENTSCAPE_EVOLUTION_API_KEY,
  modelId:process.env.AGENTSCAPE_EVOLUTION_MODEL
}:null;
if (useModel && (!configuration.baseUrl || !configuration.apiKey || !configuration.modelId))
  throw Error('Set AGENTSCAPE_EVOLUTION_BASE_URL, AGENTSCAPE_EVOLUTION_API_KEY, AGENTSCAPE_EVOLUTION_MODEL explicitly.');
installHeadlessAssetIO();
const create=createEvolutionCreator(useModel?{configuration,maxAttempts:2}:{
  maxAttempts:1,provider:{kind:'synthetic',id:'observatory-offline-fixture',propose:()=>observatoryCandidate}
});
const result=await create({
  trigger:{kind:'user-request',id:'azimuth-observatory',
    summary:'Create a visually detailed, stable azimuth measurement station in builtin monument-hall. Use logical slot instrument, a calibrated vertical-axis needle joint azimuth_pointer, sweep open to about 1.35 radians, then close/reset to zero. Keep the access and sweep clear.'},
  capabilities:[{source:'asset',name:'open'},{source:'asset',name:'close'}],
  criteria:observatoryCriteria,cases:observatoryCases,
  openTrial:createIsolatedSkillTrialFactory({allowedEnvironments:['monument-hall']})
});
console.log(JSON.stringify(result,null,2)); // Audit evidence, not a transferable approval.
if(result.status!=='awaiting-approval')process.exitCode=1;
