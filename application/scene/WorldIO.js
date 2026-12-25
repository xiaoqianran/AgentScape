import { createAssetModule } from '../../modules/asset/AssetModule.js';
import { assetManifests } from '../../modules/asset/registry/manifests/index.js';
import { createBlankWorld } from '../../modules/world/content/blankWorld.js';
import { EnvironmentPlugins } from './WorldDocument.js';
import { prepareWorld as prepare, importWorld as restore } from './WorldPreparation.js';
import { BUILTIN_ENVIRONMENT_IDS, findProjectEnvironment } from '../../modules/world/content/environments.js';
export { exportWorld } from './WorldPreparation.js';

export function builtinEnvironmentPlugins() {
  const plugins = new EnvironmentPlugins().register('blank-world',{create:()=>createBlankWorld()});
  for (const id of BUILTIN_ENVIRONMENT_IDS) {
    const environment = findProjectEnvironment(id);
    plugins.register(id, {
      create: async options => (await environment.load())({ loadAssets: typeof document !== 'undefined', ...options })
    });
  }
  return plugins;
}

function engineOptions({plugins = builtinEnvironmentPlugins(), gltfLoader, assetBaseUrl, ...options} = {}) {
  return {...options, plugins, builtinOnly:false, createAssets:()=>createAssetModule({
    volatile:true,
    manifests:Object.fromEntries(Object.entries(assetManifests).filter(([,manifest])=>manifest.source?.kind==='builtin')),
    manifestStore:null, libraryStore:null, gltfLoader, assetBaseUrl
  })};
}

export function prepareWorld(storage, root, options) {
  return prepare(storage, root, engineOptions(options));
}

export function importWorld(runtime, storage, source, options) {
  return restore(runtime, storage, source, engineOptions(options));
}
