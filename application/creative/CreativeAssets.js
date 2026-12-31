import { assertEmbeddedGLB } from '../../modules/asset/model/AssetInputContracts.js';

// Explicit, trusted implementation bindings, not dynamic module names from data.
const generators = Object.freeze({
  'three-live.archway': async (parameters,options) => (await import('./archwayGenerator.js')).buildCreativeArchwayGLB(parameters,options)
});

export async function buildCreativeAsset(id, parameters = {}, options = {}) {
  if (!Object.hasOwn(generators,id)) throw new Error('CREATIVE_GENERATOR_UNAVAILABLE');
  const bytes = await generators[id](parameters,options);
  assertEmbeddedGLB(bytes);
  return {kind:'glb',bytes,name:id+'.glb'};
}

export { loadCreativeAsset } from '../../modules/asset/creative/loadCreativeAsset.js';
