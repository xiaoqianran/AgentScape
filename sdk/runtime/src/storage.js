import {createHeadlessAssets} from '../../../modules/asset/loading/HeadlessAssets.js';
import { environmentProviderOf } from '../../../modules/world/runtime/WorldResources.js';
import { createBlankHeadlessWorld } from '../../../modules/world/runtime/HeadlessHost.js';
import { assetManifests } from '../../../modules/asset/registry/manifests/index.js';
import { EnvironmentPlugins } from '../../../application/scene/WorldDocument.js';
import { exportWorld as save, prepareWorld as prepare, importWorld as restore } from '../../../application/scene/WorldPreparation.js';
import { worldStorageError } from '../../../application/scene/WorldStorage.js';
export { WorldStorage, blobChunks } from '../../../application/scene/WorldStorage.js';
export { WorldDirectory } from '../../../application/scene/WorldDirectory.js';
export { MemoryWorldBlocks } from '../../../application/scene/MemoryWorldBlocks.js';
export { createWorldLock, verifyWorldLock } from '../../../application/scene/WorldLock.js';

const builtins = Object.values(assetManifests).filter(asset => asset.source.kind === 'builtin');
const ids = new Set(builtins.map(asset=>asset.id));

function assertSupported(runtime) {
  if (runtime.environment?.id !== 'blank-world'||environmentProviderOf(runtime.environment)) throw worldStorageError('WORLD_PLUGIN_UNAVAILABLE');
  for (const object of runtime.serializer.objects(runtime)) {
    if (!ids.has(object.assetId) || runtime.assetModule.getManifest(object.assetId).source.kind !== 'builtin')
      throw worldStorageError('WORLD_ASSET_PROVIDER_REQUIRED');
  }
}

function storageOptions(options) {
  return {...options,
    plugins:new EnvironmentPlugins().register('blank-world',{create:()=>createBlankHeadlessWorld()}),
    builtinOnly:true,
    createAssets:createHeadlessAssets
  };
}

// Same streamed archive and world install transaction, only built-in headless
// environment/assets. Full-engine GLB providers and custom environments are not
// implicitly loaded by inspecting or importing a file.
export function exportWorld(world, storage, writer, options) {
  return save(world, storage, writer, {...options,assertSupported});
}
export function prepareWorld(storage, root, options) {
  return prepare(storage, root, storageOptions(options));
}
export function importWorld(world, storage, source, options) {
  return restore(world, storage, source, storageOptions(options));
}
