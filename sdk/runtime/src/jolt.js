import { JoltPhysicsBackend } from '../../../modules/physics/JoltPhysicsBackend.js';
import { physicsForBackend } from '#physics-host';

export const createJoltPhysics = options => physicsForBackend(new JoltPhysicsBackend(options));
