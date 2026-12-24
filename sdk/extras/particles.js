import { BatchedRenderer, ParticleSystem } from './quarks.js';
import { runCleanups, requireSync } from './lifecycle.js';
export { ConstantValue, ConstantColor, Vector4 } from './quarks.js';

/** One WebGL batch owner per scene. Caller owns input materials, geometry and textures. */
export function createParticleLayer() {
  const object = new BatchedRenderer();
  const systems = new Set();
  let closed = false;
  function releaseSystem(system) {
    try { requireSync(system.dispose(),'PARTICLE_CLEANUP_MUST_BE_SYNCHRONOUS'); }
    catch (error) {
      const errors=runCleanups([()=>object.deleteSystem(system),()=>system.emitter.removeFromParent()]);
      throw new AggregateError([error,...errors],'PARTICLE_SYSTEM_CLEANUP_FAILED');
    }
  }
  function add(options) {
    if (closed) throw new Error('LAYER_CLOSED');
    if (!options?.material?.isMaterial) throw new TypeError('MATERIAL_REQUIRED');
    const system = new ParticleSystem(options);
    systems.add(system);
    system.addEventListener('destroy', () => systems.delete(system));
    try { object.addSystem(system); }
    catch (error) {
      systems.delete(system);
      try { releaseSystem(system); }
      catch (cleanup) { throw new AggregateError([error,cleanup],'PARTICLE_ADD_FAILED'); }
      throw error;
    }
    return system;
  }
  function update(seconds) {
    if (closed) return;
    if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError('INVALID_DELTA_SECONDS');
    if (seconds) object.update(seconds);
  }
  function dispose() {
    if (closed) return;
    closed = true;
    const errors=runCleanups([
      ()=>object.removeFromParent(),
      ...[...systems].map(system=>()=>releaseSystem(system))
    ]);
    systems.clear();
    for (const batch of object.batches) errors.push(...runCleanups([
      ()=>batch.dispose(),()=>batch.material.dispose(),()=>batch.settings.material.dispose()
    ]));
    object.batches.length=0;
    errors.push(...runCleanups([()=>object.clear()]));
    if (errors.length) throw new AggregateError(errors,'PARTICLE_LAYER_CLEANUP_FAILED');
  }
  return { object, add, update, dispose };
}
