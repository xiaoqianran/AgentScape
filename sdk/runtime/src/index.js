import { WorldRuntimeKernel } from '../../../modules/world/runtime/WorldRuntimeKernel.js';
import { PhysicsSystem } from '../../../modules/world/runtime/systems/PhysicsSystem.js';
import { TransformPhysicsBackend } from '../../../modules/physics/PhysicsBackend.js';
import { NavigationBackend } from '../../../modules/navigation/NavigationBackend.js';
import { createBlankWorld } from '../../../modules/world/content/blankWorld.js';
import { createRuntimeAssets } from '../../../modules/asset/RuntimeAssets.js';

import { assetManifests } from '../../../modules/asset/registry/manifests/index.js';

const builtins = Object.values(assetManifests).filter(asset => asset.source.kind === 'builtin');

class NoNavigation extends NavigationBackend {
  constructor() { super('none'); this.unavailableReason='NAVIGATION_PROVIDER_REQUIRED'; }
}

// No renderer, RAF, transports, solver or compiler is constructed implicitly.
// The caller owns the world; a supplied asset module remains caller-owned.
export function createHeadlessWorld({
  assetModule, environmentFactory = createBlankWorld,
  physicsFactory = () => new PhysicsSystem({ backend:new TransformPhysicsBackend() }),
  navigationBackendFactory = () => new NoNavigation(), ...options
} = {}) {
  const assets = assetModule ?? createRuntimeAssets({ manifests:builtins, headless:true });
  try {
    const world = new WorldRuntimeKernel({ ...options, assetModule:assets, environmentFactory, physicsFactory, navigationBackendFactory });
    if (!assetModule) world.events.on('world.disposing', () => assets.loader.gltfLoader.dispose());
    return world;
  } catch (error) {
    if (!assetModule) assets.loader.gltfLoader.dispose();
    throw error;
  }
}

export { getWorldScheduler } from './world-scheduler.js';
