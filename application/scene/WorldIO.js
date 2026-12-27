import { createAssetModule } from '../../modules/asset/AssetModule.js';
import { assetManifests } from '../../modules/asset/registry/manifests/index.js';
import { createBlankWorld } from '../../modules/world/content/blankWorld.js';
import { EnvironmentPlugins } from './WorldDocument.js';
import { prepareWorld as prepare, importWorld as restore } from './WorldPreparation.js';
import { checkCancelled, worldStorageError } from './WorldStorage.js';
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

// The archive owns only the content-addressed resource; this host supplies new
// evidence using the same local verifier as ordinary physical asset admission.
async function verifyWorldAsset(assets,id,{signal}) {
  const manifest=assets.getManifest(id);
  const joints=Object.values(manifest.parts||{}).filter(part=>part.joint&&part.joint.type!=='fixed');
  // A report with zero tested joints cannot certify a declared mechanism.
  // Reviewed rigid-only assets use the verifier's existing rigid-body proof.
  const rigidOnly=!joints.length;
  if(joints.some(part=>!part.physics?.colliders?.length||
    (!Object.keys(part.targets||{}).length&&part.joint.limits?.length!==2)))
    throw worldStorageError('WORLD_ASSET_VERIFICATION_FAILED');
  try {
    const {ArticulationVerifier}=await import('../../modules/world/verification/ArticulationVerifier.js');
    checkCancelled(signal);
    assets.configureVerification({articulationVerifier:new ArticulationVerifier({assetRegistry:assets.registry,assetLoader:assets.loader})});
    const report=await assets.verifyAndUpdateArticulation(id,{
      requireRegistration:true,requireSettled:true,verifyRigidBody:rigidOnly
    });
    checkCancelled(signal);
    if(!report.ok||!report.physicsRegistered||report.tested!==joints.length||
      (rigidOnly&&!report.rigidBody?.ok)||(!rigidOnly&&report.parts.some(part=>!part.actions?.some(action=>action.moved))))
      throw worldStorageError('WORLD_ASSET_VERIFICATION_FAILED');
  } catch(error) {
    checkCancelled(signal);
    if(error.code==='WORLD_ASSET_VERIFICATION_FAILED')throw error;
    throw Object.assign(worldStorageError('WORLD_ASSET_VERIFICATION_FAILED'),{cause:error});
  }
}

function engineOptions({plugins = builtinEnvironmentPlugins(), gltfLoader, assetBaseUrl, ...options} = {}) {
  return {...options, plugins, builtinOnly:false, verifyAsset:verifyWorldAsset, createAssets:()=>createAssetModule({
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
