async function loadProvider() {
  try { return await import('agentscape3d-asset-compiler/provider'); }
  catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND' && error.message.includes("package 'agentscape3d-asset-compiler'"))
      throw Object.assign(new Error('ASSET_COMPILER_REQUIRED: install agentscape3d-asset-compiler'), {code:'ASSET_COMPILER_REQUIRED',cause:error});
    throw error;
  }
}
export {loadProvider as loadAssetCompiler, loadProvider as loadRecipeCompiler};
