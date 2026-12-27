import { AssetLoader } from './loading/AssetLoader.js';
import { createRuntimeAssetRegistry } from './RuntimeAssetRegistry.js';
export const createRuntimeAssets = options => createRuntimeAssetRegistry({...options,createLoader:options=>new AssetLoader(options)});
