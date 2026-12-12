import { BatchedRenderer, ParticleSystem } from './quarks.js';
export { ConstantValue, ConstantColor, Vector4 } from './quarks.js';

/** One WebGL batch owner per scene. Caller owns input materials, geometry and textures. */
export function createParticleLayer() {
  const object = new BatchedRenderer();
  const systems = new Set();
  let closed = false;
  function add(options) {
    if (closed) throw new Error('LAYER_CLOSED');
    if (!options?.material?.isMaterial) throw new TypeError('MATERIAL_REQUIRED');
    const system = new ParticleSystem(options);
    systems.add(system);
    system.addEventListener('destroy', () => systems.delete(system));
    object.addSystem(system);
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
    object.removeFromParent();
    for (const system of systems) system.dispose();
    systems.clear();
    for (const batch of object.batches) {
      batch.dispose();
      batch.material.dispose();
      batch.settings.material.dispose();
    }
    object.batches.length = 0;
    object.clear();
  }
  return { object, add, update, dispose };
}
