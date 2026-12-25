// The complete Engine ships these two implementations. A lean Node distribution
// can supply this same private adapter boundary without installing either compiler.
export const loadAssetCompiler = () => import('./compiler/AssetCompiler.js');
export const loadRecipeCompiler = () => import('./AssetRecipe.js');
