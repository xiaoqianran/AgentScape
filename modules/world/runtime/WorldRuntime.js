import { threeSceneHost } from '../../rendering/ThreeView.js';
import { WorldRuntimeKernel } from './WorldRuntimeKernel.js';
import { PhysicsSystem } from './systems/PhysicsSystem.js';
import { RapierPhysicsBackend } from '../../physics/RapierPhysicsBackend.js';
import { RecastNavigationBackend } from '../../navigation/RecastNavigationBackend.js';

// Compatibility composition: the Engine keeps its historical default solvers.
export class WorldRuntime extends WorldRuntimeKernel {
  constructor({ physicsFactory = () => new PhysicsSystem({ backend:new RapierPhysicsBackend() }),
    navigationBackendFactory = () => new RecastNavigationBackend(), sceneHost = threeSceneHost, ...options } = {}) {
    super({ ...options, sceneHost, physicsFactory, navigationBackendFactory });
  }
}
