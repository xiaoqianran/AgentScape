// A visual compile returns validated bytes to the caller; this entry creates no stores or world.
import {AssetCompiler} from './dist/modules/asset/production/compiler/AssetCompiler.js';
export function compileVisualAsset({bytes,assetId,label,signal}) {
  return new AssetCompiler().compileVisual({bytes,assetId,label,signal,persist:false});
}
