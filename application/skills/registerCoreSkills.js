import { WorldQueries } from '../../modules/world/runtime/WorldQueries.js';
import { WorldCommands } from '../../modules/world/runtime/WorldCommands.js';
import { registerAssetSkills } from './packs/assetSkills.js';
import { registerGenerationSkills } from './packs/generationSkills.js';
import { registerSceneSkills } from './packs/sceneSkills.js';
import { registerSpatialSkills } from './packs/spatialSkills.js';
import { registerInteractionSkills } from './packs/interactionSkills.js';
import { registerAcceptanceSkills } from './packs/acceptanceSkills.js';
import { registerRecoverySkills } from './packs/recoverySkills.js';
import { registerVerificationSkills } from './packs/verificationSkills.js';
import { registerBatchSkills } from './packs/batchSkills.js';
import { registerWorldSkills } from './packs/worldSkills.js';
import { registerAffordanceSkills } from './packs/affordanceSkills.js';
import { registerAgentSkills } from './packs/agentSkills.js';

export function registerCoreSkills(registry,runtime,{worldBuilder,promptHybridWorldOrchestrator} = {}) {
  runtime.queries ||= new WorldQueries(runtime);
  runtime.commands ||= new WorldCommands(runtime);
  const add=(name,options,handler)=>registry.register({name,...options,handler});
  registerAssetSkills(add,runtime);
  registerGenerationSkills(add,runtime,{promptHybridWorldOrchestrator});
  registerSceneSkills(add,runtime);
  registerSpatialSkills(add,runtime);
  registerInteractionSkills(add,runtime);
  registerAffordanceSkills(add,runtime);
  registerAgentSkills(add,runtime);
  registerAcceptanceSkills(add,runtime);
  registerRecoverySkills(add,runtime);
  registerVerificationSkills(add,runtime);
  registerBatchSkills(add,runtime,registry);
  registerWorldSkills(add,runtime,{worldBuilder});
  return registry;
}
