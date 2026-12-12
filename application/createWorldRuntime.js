import { WorldRuntime } from '../modules/world/runtime/WorldRuntime.js';
import { ArticulationVerifier } from '../modules/world/verification/ArticulationVerifier.js';
import { SkillRegistry } from './skills/SkillRegistry.js';
import { registerSceneSkills } from './skills/packs/sceneSkills.js';
import { registerSpatialSkills } from './skills/packs/spatialSkills.js';
import { registerInteractionSkills } from './skills/packs/interactionSkills.js';
import { registerAgentSkills } from './skills/packs/agentSkills.js';

/** Shared world authority. Hosts retain renderer, environment and frame-loop ownership. */
export function createWorldRuntime({ assetModule, articulationVerifier, ...options }) {
  const world = new WorldRuntime({ ...options, assetModule });
  try {
    assetModule.configureVerification({
      articulationVerifier:articulationVerifier || new ArticulationVerifier({
        assetRegistry:assetModule.registry, assetLoader:assetModule.loader,
        ...(options.physicsFactory ? { physicsFactory:options.physicsFactory } : {})
      })
    });
    world.skills = new SkillRegistry({ policy:world.policy, trace:world.trace, runtime:world });
    return world;
  } catch (error) {
    try { world.dispose(); } catch { /* Preserve the original construction error. */ }
    throw error;
  }
}

export function registerSceneRuntimeSkills(world) {
  const add = (name, options, handler) => world.skills.register({name,...options,handler});
  for (const register of [registerSceneSkills,registerSpatialSkills,registerInteractionSkills,registerAgentSkills])
    register(add,world);
}
