import { JoltPhysicsBackend } from '../../../modules/physics/JoltPhysicsBackend.js';
import { PhysicsSystem } from '../../../modules/world/runtime/systems/PhysicsSystem.js';

export const createJoltPhysics = options => new PhysicsSystem({ backend:new JoltPhysicsBackend(options) });
