import { PhysicsSystem } from '../../../modules/world/runtime/systems/PhysicsSystem.js';

// A provider owns the backend; the host provides the same system used by Engine.
export function physicsForBackend(backend) {
  const methods=['hasCapability','supportsExecutionMode','init','createWorld','step','dispose'];
  const missing=methods.filter(method=>typeof backend?.[method]!=='function');
  if (typeof backend?.identity!=='string' || !backend.identity) missing.push('identity');
  for (const field of ['capabilities','executionModes']) if (!Array.isArray(backend?.[field])) missing.push(field);
  if (missing.length) {
    const error=new TypeError('physicsForBackend received an invalid backend; missing: '+missing.join(', '));
    error.code='RUNTIME_PROVIDER_INVALID';
    throw error; // No native world exists yet; backend.dispose(world) must not be called.
  }
  return new PhysicsSystem({ backend });
}
