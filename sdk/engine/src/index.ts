import { aliasManagedHost } from '../../../application/scene/ManagedHostBindings.js';
import { openScene } from '../../../application/scene/SceneFacade.js';
import { attach as extendSemanticScene } from '../../typescript/src/core.js';
import { openScenePackage } from '../../../application/scene/ScenePackage.js';
import { parseManagedCheckpoint,restoreCheckpointKey } from '../../../application/scene/ManagedCheckpoint.js';
import { createBrowserCodeExecutor } from '../../../application/code-execution/BrowserCodeExecutor.js';
import { attachNativeScene } from '../../../application/native-scene/NativeSceneHost.js';
import { openCodeProject } from '../../../application/native-scene/CodeProject.js';
export { openCodeProject, parseCodeProject } from '../../../application/native-scene/CodeProject.js';
export { listProjectLibraries } from '../../../application/native-scene/ProjectLibraries.js';
export { mountScenePianoKeys } from '../../../application/scene/ScenePiano.js';
export { mountSceneLampSwitch } from '../../../application/scene/SceneLamp.js';
export { mountSceneHeater } from '../../../application/scene/SceneHeater.js';
export { mountSceneSurfaceAcoustics,surfaceAcousticsStateCodec } from '../../../application/scene/SceneSurfaceAcoustics.js';
export { mountSceneProvenance } from '../../../application/scene/SceneProvenance.js';
export { mountScenePlanters,planterStateCodec } from '../../../application/scene/ScenePlanters.js';
export { createSeatPosture } from '../../../application/native-scene/NativeSeatPosture.js';
export { mountNativeCarrier,nativeCarrierStateCodec } from '../../../application/native-scene/NativeCarrier.js';
export { attachNativeScene };
export { createSceneObserver } from '../../../application/native-scene/SceneObserver.js';
import { attachObjectScene } from '../../../application/native-scene/NativeObjectScene.js';
export function attach(scene: Parameters<typeof extendSemanticScene>[0], options?: Parameters<typeof attachObjectScene>[1]) {
  return options === undefined ? extendSemanticScene(scene) : attachObjectScene(scene, options);
}
export { createFiberCanvas, recordFiberSource, observeNativeRenderer, listNativeScenes, subscribeNativeScenes } from '../../../application/native-scene/NativeRenderDiscovery.js';
export { parseSceneProject } from '../../../application/scene/SceneProject.js';
export { convertScenePackageToArchive } from '../../../application/scene/ScenePackage.js';
export { compressAssetGLB } from '../../../modules/asset/production/compiler/CompressAssetGLB.js';
export { compileSkillRecipe,inspectSkillRecipeCriteria,runSkillRecipe } from '../../../application/skills/SkillRecipe.js';
export { recipeSchema, assetPackageSchema } from '../../../modules/asset/model/AssetInputContracts.js';
export { searchCreativeResources } from '../../../application/creative/CreativeCatalog.js';
export { loadCreativeMaterial } from '../../../application/creative/CreativeMaterials.js';
export { buildCreativeAsset, loadCreativeAsset } from '../../../application/creative/CreativeAssets.js';
export { stylePackSchema, officialStylePacks } from '../../../modules/rendering/style/StylePack.js';
export { EnvironmentPlugins } from '../../../application/scene/WorldDocument.js';
export { builtinEnvironmentPlugins } from '../../../application/scene/WorldIO.js';
export { WorldStorage, blobChunks } from '../../../application/scene/WorldStorage.js';
export { createWorldLock, verifyWorldLock } from '../../../application/scene/WorldLock.js';
export { MemoryWorldBlocks } from '../../../application/scene/MemoryWorldBlocks.js';
export { WorldDirectory } from '../../../application/scene/WorldDirectory.js';
export { createNativeOverlayCheckpoint, openNativeOverlayCheckpoint, MemoryNativeOverlayHeadStore, IndexedDBNativeOverlayHeadStore } from '../../../application/native-scene/NativeOverlayCheckpoint.js';

export const AgentScape = {
  attach: attachNativeScene,
  extend: extendSemanticScene,
  openProject: openCodeProject,
  async open({ canvas, project, bundle, checkpoint, environment = 'woodland-workshop', autoStart = true, extensionCodecs = [], hasPurposeRecipe, plugins, rendererMode = 'auto', pixelRatioScale = 1, codeExecution, codeExecutor = null, codeGLTFLoader, assetModule = null, assetBaseUrl = null }: {
    canvas?: string | HTMLElement; project?: unknown; bundle?: unknown; checkpoint?: unknown; environment?: string; autoStart?: boolean; rendererMode?: 'auto' | 'webgpu' | 'webgl2' | 'webgl-legacy'; pixelRatioScale?: number;
    extensionCodecs?: Array<{id:string;version:number;parse:(state:unknown)=>unknown;migrate?:Record<number,(state:unknown)=>unknown>}>;
    hasPurposeRecipe?: (reference:{recipe:string,version:string})=>boolean;
    plugins?: import('../../../application/scene/WorldDocument.js').EnvironmentPlugins;
    codeExecution?: {mode?:string;authorized?:boolean;wallTimeoutMs?:number}; codeExecutor?: any; codeGLTFLoader?: any; assetModule?: any; assetBaseUrl?: string|null;
  } = {}) {
    if ([bundle,project,checkpoint].filter(value=>value!=null).length>1) throw Object.assign(new Error('Use project, bundle or checkpoint'), { code: 'INVALID_OPTIONS' });
    const saved = checkpoint == null ? null : await parseManagedCheckpoint(checkpoint);
    if(saved) bundle=saved.bundle;
    const container = typeof canvas === 'string' ? globalThis.document?.querySelector<HTMLElement>(canvas) : canvas;
    if (canvas && !container) throw Object.assign(new Error('Canvas container not found'), { code: 'INVALID_CANVAS' });
    const definition = project || { schema: 'agentscape.scene-project', schemaVersion: 1, name: 'My world',
      environment: { type: 'builtin', id: environment }, objects: [] };
    const executor = codeExecutor || createBrowserCodeExecutor(codeExecution);
    let scene;
    try { scene = bundle ? await openScenePackage(bundle, { container, codeExecutor:executor, codeGLTFLoader, assetModule, assetBaseUrl, extensionCodecs, hasPurposeRecipe, plugins, rendererMode, pixelRatioScale }) : await openScene({ project: definition, container, codeExecutor:executor, codeGLTFLoader, assetModule, assetBaseUrl, extensionCodecs, hasPurposeRecipe, plugins, rendererMode, pixelRatioScale }); }
    catch(error) { executor?.close(); throw error; }
    if(saved) { try { scene[restoreCheckpointKey](saved); } catch(error) { scene.close(); executor?.close(); throw error; } }
    let frameId: number | undefined;
    if (container && autoStart) {
      const frame = (timestamp: number) => { scene.frame(timestamp); frameId = requestAnimationFrame(frame); };
      frameId = requestAnimationFrame(frame);
    }
    const close = scene.close.bind(scene);
    const { [restoreCheckpointKey]: _restoreCheckpoint, ...publicScene } = scene;
    const opened={ ...publicScene, close() { close(); if (frameId != null) cancelAnimationFrame(frameId); } };
    aliasManagedHost(scene,opened);
    return opened;
  }
};
