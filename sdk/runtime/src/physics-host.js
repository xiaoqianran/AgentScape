import { PhysicsSystem } from '../../../modules/world/runtime/systems/PhysicsSystem.js';

// A provider owns the backend; the host provides the same system used by Engine.
export const physicsForBackend = backend => new PhysicsSystem({ backend });
