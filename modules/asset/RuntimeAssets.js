import { AssetRegistry } from './registry/AssetRegistry.js';
import { AssetCatalog } from './registry/AssetCatalog.js';
import { AssetLoader } from './loading/AssetLoader.js';
import { CompiledAssetStore } from './persistence/CompiledAssetStore.js';

// Only consume assets here. Production, import admission and durable manifest
// management remain in AssetModule; the Engine passes its existing stores.
export function createRuntimeAssets({ manifests, compiledStore = new CompiledAssetStore({ indexedDBImpl:null }), ...options } = {}) {
  const registry = new AssetRegistry({ manifests });
  const loader = new AssetLoader({ ...options, registry, compiledStore });
  return {
    registry, loader, catalog:new AssetCatalog({ registry }), compiledStore,
    getManifest:id => registry.getManifest(id),
    hasAsset:id => registry.has(id),
    assertCompatibleManifest:manifest => registry.assertCompatibleManifest(manifest),
    configureRenderer:renderer => loader.configureRenderer?.(renderer),
    instantiate:(id, options) => loader.instantiate(id, options)
  };
}
