import { assertEmbeddedGLB } from '../../modules/asset/model/AssetInputContracts.js';

// Explicit, trusted implementation bindings, not dynamic module names from data.
const kit = id => async (parameters,options) => (await import('./threeLiveKitGenerators.js')).buildCreativeThreeLiveKitGLB(id,parameters,options);
const generators = Object.freeze({
  'three-live.archway': async (parameters,options) => (await import('./archwayGenerator.js')).buildCreativeArchwayGLB(parameters,options),
  'three-live.wall': async (parameters,options) => (await import('./architectureGenerators.js')).buildCreativeWallGLB(parameters,options),
  'three-live.column': async (parameters,options) => (await import('./architectureGenerators.js')).buildCreativeColumnGLB(parameters,options),
  'three-live.staircase': async (parameters,options) => (await import('./architectureGenerators.js')).buildCreativeStaircaseGLB(parameters,options),
  'ez-tree.procedural-tree': async (parameters,options) => (await import('./treeGenerator.js')).buildCreativeTreeGLB(parameters,options),
  'three-live.window':kit('three-live.window'),
  'three-live.roof':kit('three-live.roof'),
  'three-live.lamp':kit('three-live.lamp')
});

export async function buildCreativeAsset(id, parameters = {}, options = {}) {
  if (!Object.hasOwn(generators,id)) throw new Error('CREATIVE_GENERATOR_UNAVAILABLE');
  const bytes = await generators[id](parameters,options);
  assertEmbeddedGLB(bytes);
  return {kind:'glb',bytes,name:id+'.glb'};
}

export { loadCreativeAsset } from '../../modules/asset/creative/loadCreativeAsset.js';
