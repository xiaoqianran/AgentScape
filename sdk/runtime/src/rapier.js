import { RapierPhysicsBackend } from '../../../modules/physics/RapierPhysicsBackend.js';
import { physicsForBackend } from '#physics-host';

export const createRapierPhysics = options => physicsForBackend(new RapierPhysicsBackend(options));
