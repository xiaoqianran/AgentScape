import * as z from 'zod/v4';
import { packSceneArchive, unpackSceneArchive, isBinarySceneInput, createSceneArchiveWriter, collectSceneArchive } from './SceneArchive.js';
import {objectInteractionPoints} from '../../modules/world/spec/ObjectInteractionPoints.js';
import { parseSceneProject } from './SceneProject.js';
import {projectEnvironmentDependency,sameEnvironmentProvider,environmentProviderSchema,ENVIRONMENT_PROVIDER_SNAPSHOT_VERSION} from '../../modules/world/spec/EnvironmentProvider.js';
import {environmentProviderOf,assertEnvironmentProviderSnapshot} from '../../modules/world/runtime/WorldResources.js';
import {builtinEnvironmentPlugins} from './WorldIO.js';
import { portableAssetDefinition, assetDigest, canonicalAssetJson, assertEmbeddedGLB } from '../../modules/asset/model/AssetInputContracts.js';
import { assetManifests } from '../../modules/asset/registry/manifests/index.js';
import { createAssetModule } from '../../modules/asset/AssetModule.js';
import { stylePackSchema } from '../../modules/rendering/style/StylePack.js';
import { RUNTIME_VERSION } from '../../foundation/version.js';
import { ArticulationVerifier } from '../../modules/world/verification/ArticulationVerifier.js';
import { SceneObjectForge } from '../object-forge/SceneObjectForge.js';
import { SCENE_SCHEMA, SCENE_VERSION, SCENE_INTERACTION_POINTS_VERSION } from '../../modules/world/runtime/SceneSerializer.js';

const maxAssets = 32;
const maxResourceBytes = 64 * 1024 * 1024;
const maxResourceFileBytes = 45 * 1024 * 1024 / 4 * 3;
const maxBundleBytes = 96 * 1024 * 1024;
export const portableSaveBudget = resourceCount => ({resourceCount,resourceLimit:maxAssets,resourceBytesLimit:maxResourceBytes,resourceFileBytesLimit:maxResourceFileBytes,documentBytesLimit:maxBundleBytes,canSaveByCount:resourceCount<=maxAssets,recommendedFormat:resourceCount<=maxAssets?'project':'world'});
const budgetError = (code,details) => Object.assign(new Error(code),{code,details:{...details,suggestedStorage:'world'}});
export function checkDocumentSize(input, limit, code) {
  const text = typeof input === 'string' ? input : JSON.stringify(input);
  if (text.length > limit || new Blob([text]).size > limit) throw budgetError(code,{limit,actualBytes:new Blob([text]).size});
}

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const vec3=z.tuple([z.number(),z.number(),z.number()]);
// Preserve runtime-specific fields (e.g. camera, articulation and extensions) in the archive.
// Portable snapshots keep resource bytes in the enclosing bundle's asset descriptors.
const portableSnapshotSchema=z.looseObject({
  schema:z.literal(SCENE_SCHEMA),schemaVersion:z.union([z.literal(SCENE_VERSION),z.literal(SCENE_INTERACTION_POINTS_VERSION),z.literal(ENVIRONMENT_PROVIDER_SNAPSHOT_VERSION)]),
  metadata:z.looseObject({name:z.string(),savedAt:z.string(),generator:z.string(),environment:z.string().nullable(),environmentProvider:environmentProviderSchema.optional()}),
  assets:z.tuple([]),
  objects:z.array(z.looseObject({
    id:z.string(),assetId:z.string(),state:z.record(z.string(),z.unknown()),
    transform:z.looseObject({position:vec3,quaternion:z.tuple([z.number(),z.number(),z.number(),z.number()]),scale:vec3}),
    active:z.boolean().optional(),interactionPoints:objectInteractionPoints.optional()
  }))
});
const descriptor = z.object({ id: z.string().min(1).max(100), sha256: hash, bytes: z.string().max(45 * 1024 * 1024), definition: z.record(z.string(), z.unknown()) }).strict();
const schema = z.object({ schema: z.literal('agentscape.project-bundle'), schemaVersion: z.literal(1),
  project: z.unknown(), snapshot: z.unknown(),
  lock: z.object({ engine: z.enum(['1.34.2', RUNTIME_VERSION]), builtins: hash, content: hash }).strict(),
  assets: z.array(descriptor).max(maxAssets),
  editable: z.array(z.object({id:z.string(),assetId:z.string(),revision:z.number().int(),definition:z.unknown(),originAssetId:z.string().optional()}).strict()).max(64).optional(),
  style: stylePackSchema.optional()
}).strict();
const archiveDescriptor=descriptor.omit({bytes:true}).extend({byteLength:z.number().int().positive().max(maxResourceFileBytes)});
const archiveSchema=schema.extend({schemaVersion:z.literal(2),assets:z.array(archiveDescriptor).max(maxAssets)});
const payloadOf=({project,snapshot,assets,style,editable})=>({project,snapshot,assets,...(style?{style}:{}),...(editable!==undefined?{editable}:{})});
const archiveLimits={maxAssets,maxResourceBytes,maxResourceFileBytes,maxBundleBytes};
const hashBuiltins = manifests => assetDigest(new TextEncoder().encode(canonicalAssetJson(manifests)));
const builtinHash = () => hashBuiltins(assetManifests);
// Explicit append-only builtin histories. The current manifest digest is
// still authoritative for new packages, and content integrity is never relaxed.
async function matchesBuiltinLock(bundle,project) {
  if(bundle.lock.builtins===await builtinHash())return true;
  const {life_cushion:_c,life_satchel:_s,...m3}=assetManifests;
  const {grand_piano:_piano,...m2}=m3;
  const {desk_lamp:_lamp,...m1}=m2;
  const references=new Set([
    ...project.objects.filter(item=>item.asset.startsWith('builtin://')).map(item=>item.asset.slice(10)),
    ...(Array.isArray(bundle.snapshot?.objects)?bundle.snapshot.objects.map(item=>item?.assetId):[]),
    ...(Array.isArray(bundle.snapshot?.configuration?.commerce?.recipes)?bundle.snapshot.configuration.commerce.recipes.map(item=>item?.assetId):[])
  ]);
  if(references.has('life_cushion')||references.has('life_satchel'))return false;
  for(const [manifests,missing] of [[m3,[]],[m2,['grand_piano']],[m1,['grand_piano','desk_lamp']]]) {
    if(missing.some(id=>references.has(id)))continue;
    if(bundle.lock.builtins===await hashBuiltins(manifests))return true;
  }
  return false;
}
const encode = bytes => { let text = ''; for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(text); };
const decode = text => {
  // Validate the alphabet and terminal padding in one linear scan. A repeated
  // four-character group can exhaust the browser regexp stack on large PBR GLBs.
  const padding=text.endsWith('==')?2:text.endsWith('=')?1:0;
  if (text.length%4 !== 0 || /[^A-Za-z0-9+/]/.test(text.slice(0,text.length-padding)))
    throw new Error('INVALID_RESOURCE_ENCODING');
  return Uint8Array.from(atob(text), c => c.charCodeAt(0));
};
const digestContent = value => assetDigest(new TextEncoder().encode(canonicalAssetJson(value)));
const portableAssetId = async (globalId, sha256, definition) =>
  'asset_'+await digestContent({globalId,sha256,definition});

async function preparePortableAssets(assets) {
  const ids = new Set(), prepared = []; let total = 0;
  for (const item of assets) {
    if (ids.has(item.id) || assetManifests[item.id]?.source.kind === 'builtin') throw new Error('ASSET_ID_CONFLICT');
    ids.add(item.id);
    const bytes = item.bytes instanceof Uint8Array ? item.bytes : decode(item.bytes); total += bytes.length;
    if (total > maxResourceBytes || await assetDigest(bytes) !== item.sha256) throw new Error('RESOURCE_INTEGRITY_MISMATCH');
    assertEmbeddedGLB(bytes); prepared.push({ ...item, bytes });
  }
  return {ids,prepared};
}

// Old v1 bundles embedded the builtin cabinet under its catalog id. Reuse
// only the identical trusted definition and bytes; never overwrite it.
async function installPortableAssets(module,prepared,templateAssets) {
  for(const item of prepared) {
    if(Object.hasOwn(assetManifests,item.id) && module.hasAsset(item.id)) {
      const existing=module.getManifest(item.id);
      if(canonicalAssetJson(portableAssetDefinition(existing))!==canonicalAssetJson(item.definition) ||
        await assetDigest(await module.readAssetBytes(item.id))!==item.sha256) throw new Error('ASSET_ID_CONFLICT');
      continue;
    }
    // A host may explicitly vouch for a shipped asset. The incoming bytes,
    // portable definition and name must all match that exact local template.
    // This is not a fast path for arbitrary compiled or external resources.
    let trusted;
    for (const [id,template] of templateAssets ?? []) {
      if (template.sha256 !== item.sha256 || template.manifest.id !== id || template.manifest.source?.kind !== 'glb') continue;
      const definition=portableAssetDefinition(template.manifest);
      if (canonicalAssetJson(definition)===canonicalAssetJson(item.definition) &&
          (item.id===id || item.id===await portableAssetId(id,item.sha256,definition))) {
        trusted=template.manifest;
        break;
      }
    }
    if (trusted) {
      const key=item.id;
      await module.compiledStore.put(key,item.bytes,{manifestId:item.id});
      try { await module.registerManifest({...structuredClone(trusted),id:item.id,source:{kind:'compiled',key}}); }
      catch (error) { await module.compiledStore.delete(key); throw error; }
    } else await module.importPackageAsset(item);
  }
}

/** JSON transport for scene.json, lock, runtime snapshot and embedded resources.
 * Directory/ZIP adapters can encode these same bytes without executing sources.
 */
async function collectRuntimeState(world, { name = 'Untitled World', readResource = null, consumeAsset = null } = {}) {
  if (world.mutationOwner && !world.writesFrozen) throw new Error('SCENE_BUSY');
  const snapshot = world.serialize({ name }), assets = [], assetAliases = {};
  if (snapshot.assets.length > maxAssets) throw budgetError('RESOURCE_LIMIT',portableSaveBudget(snapshot.assets.length));
  let total = 0;
  for (const manifest of snapshot.assets) {
    let bytes;
    if (manifest.source.kind === 'compiled') bytes = (await world.assetModule.compiledStore.get(manifest.source.key))?.bytes;
    else if (readResource) bytes = await readResource(manifest.source.url, manifest.id);
    else if (manifest.source.kind === 'glb') bytes = await world.assetModule.readAssetBytes(manifest.id);
    if (!(bytes instanceof Uint8Array)) throw new Error('RESOURCE_UNAVAILABLE');
    bytes = bytes.slice(); assertEmbeddedGLB(bytes);
    if (bytes.length > maxResourceFileBytes) throw budgetError('RESOURCE_LIMIT',{...portableSaveBudget(snapshot.assets.length),resourceId:manifest.id,actualBytes:bytes.length});
    total += bytes.length; if (total > maxResourceBytes) throw budgetError('RESOURCE_LIMIT',{...portableSaveBudget(snapshot.assets.length),actualBytes:total});
    const sha256=await assetDigest(bytes),definition=portableAssetDefinition(manifest);
    // Portable bundles own the compiled bytes; never write into immutable owner-global pa_ storage.
    const portableId=/^pa_[a-f0-9]{64}$/.test(manifest.id) || Object.hasOwn(assetManifests,manifest.id)
      ? await portableAssetId(manifest.id,sha256,definition)
      : manifest.id;
    assetAliases[manifest.id]=portableId;
    const item={ id:portableId, sha256, bytes, definition };
    assets.push(consumeAsset?await consumeAsset(item):item);
  }
  snapshot.objects=snapshot.objects.map(object=>({
    ...object,assetId:assetAliases[object.assetId]||object.assetId
  }));
  snapshot.assets = [];
  return { snapshot, assets, assetAliases };
}

export async function exportRuntimeState(world,options={}) {
  const state=await collectRuntimeState(world,options);
  return {...state,assets:state.assets.map(item=>descriptor.parse({...item,bytes:encode(item.bytes)}))};
}

/** Restore into a newly created code-project Runtime, retaining its native environment. */
export async function restoreRuntimeState(world, { snapshot, assets }, {deferNativePhysics=false}={}) {
  world.serializer.validate(snapshot,world);
  if (snapshot.assets.length || snapshot.metadata?.environment !== world.environment.id || !Array.isArray(assets)) throw new Error('PROJECT_SNAPSHOT_MISMATCH');
  assertEnvironmentProviderSnapshot(world.environment,snapshot.metadata);
  if (assets.length > maxAssets) throw new Error('RESOURCE_LIMIT');
  const {prepared} = await preparePortableAssets(assets);
  await installPortableAssets(world.assetModule,prepared);
  if(deferNativePhysics){const {nativePhysics,...managed}=snapshot;await world.restore(managed);return nativePhysics;}
  await world.restore(snapshot);
}

async function collectScenePayload(world, { name = 'Untitled World', readResource = null, style = null, editable = undefined, consumeAsset = null } = {}) {
  const { snapshot, assets, assetAliases } = await collectRuntimeState(world, { name, readResource, consumeAsset });
  const resources = new Map(assets.map((asset,index)=>[asset.id,{asset,index}]));
  const provider=environmentProviderOf(world.environment);
  const project = parseSceneProject({ schema: 'agentscape.scene-project',
    schemaVersion: provider?3:snapshot.objects.some(o=>o.interactionPoints!==undefined)?2:1, name,
    environment: provider?{type:'provider',id:provider.plugin,version:provider.version,sha256:provider.sha256}:{type:'builtin',id:world.environment.id},
    ...(snapshot.presentation?.cloudPreset ? {presentation:{cloudPreset:snapshot.presentation.cloudPreset}} : {}),
    ...(style ? { style: './styles/current/style.json' } : {}),
    objects: snapshot.objects.map(object => {
      const resource=resources.get(object.assetId);
      const definition=resource?.asset.definition ?? world.assetModule.getManifest(object.assetId);
      return { id:object.id, ...(object.purposes?{purposes:object.purposes}:{}), ...(object.interactionPoints?{interactionPoints:object.interactionPoints}:{}),
        asset:resource ? `./assets/${resource.index}/model.glb` : `builtin://${object.assetId}`,
        level:definition.capabilityLevel || 'physical',
        transform:{...object.transform,scale:object.transform.scale[0]} };
    }) });
  const localEditable=editable?.map(entry=>({...entry,assetId:assetAliases[entry.assetId]||entry.assetId}));
  const checked = editable === undefined ? undefined : SceneObjectForge.validateTransfer(snapshot,localEditable);
  const portableSnapshot=portableSnapshotSchema.parse(snapshot);
  return { project, snapshot:portableSnapshot, assets, ...(style ? { style: stylePackSchema.parse(style) } : {}),
    ...(checked !== undefined ? { editable:checked } : {}) };
}

export async function exportScenePackage(world,options={}) {
  const collected=await collectScenePayload(world,options);
  const payload={...collected,assets:collected.assets.map(item=>descriptor.parse({...item,bytes:encode(item.bytes)}))};
  const {project,snapshot:portableSnapshot}=payload;
  const content = await digestContent(payload);
  const bundle = { schema: 'agentscape.project-bundle', schemaVersion: 1, ...payload,
    lock: { engine: RUNTIME_VERSION, builtins: await builtinHash(), content } };
  checkDocumentSize(bundle,maxBundleBytes,'DOCUMENT_LIMIT');
  const checkedBundle=schema.parse(bundle);
  return {...checkedBundle,project,snapshot:portableSnapshot};
}

// The transport hashes metadata plus every asset SHA-256, rather than a
// second copy of every binary encoded as text. Preserve the v1 contract.
const archiveMetadata=({bytes,...item})=>({...item,byteLength:bytes.length});
async function archiveManifest(payload,lock) {
  return archiveSchema.parse({schema:'agentscape.project-bundle',schemaVersion:2,...payload,
    lock:{...lock,content:await digestContent(payload)}});
}
async function encodeArchive(collected,lock) {
  const payload={...payloadOf(collected),assets:collected.assets.map(archiveMetadata)};
  return packSceneArchive(await archiveManifest(payload,lock),collected.assets,archiveLimits);
}

/** Live export emits each verified raw GLB before reading the next asset. */
export async function exportSceneArchiveTo(world,writer,{signal,...options}={}) {
  const stream=createSceneArchiveWriter(writer,archiveLimits,{signal});
  try {
    const payload=await collectScenePayload(world,{...options,consumeAsset:async item=>{
      await stream.asset(item);
      return archiveMetadata(item);
    }});
    return await stream.finish(await archiveManifest(payload,{engine:RUNTIME_VERSION,builtins:await builtinHash()}));
  } catch(error) {stream.abort();throw error;}
}

export async function exportSceneArchive(world,options={}) {
  return collectSceneArchive(writer=>exportSceneArchiveTo(world,writer,options));
}

async function parseSceneBundle(input) {
  let bundle, resources;
  if (isBinarySceneInput(input)) {
    const archive=await unpackSceneArchive(input,archiveLimits);
    bundle=archiveSchema.parse(archive.manifest); resources=archive.resources;
  } else {
    checkDocumentSize(input,maxBundleBytes,'DOCUMENT_LIMIT');
    bundle=schema.parse(structuredClone(typeof input==='string'?JSON.parse(input):input));
  }
  const project=parseSceneProject(bundle.project);
  if(!await matchesBuiltinLock(bundle,project) || bundle.lock.content!==await digestContent(payloadOf(bundle)))throw new Error('PROJECT_INTEGRITY_MISMATCH');
  if(resources) {
    const expected=new Set(bundle.assets.map(item=>item.sha256));
    if(resources.size!==expected.size||[...resources.keys()].some(key=>!expected.has(key)))throw new Error('RESOURCE_INTEGRITY_MISMATCH');
    bundle={...bundle,assets:bundle.assets.map(({byteLength,...item})=>{
      const bytes=resources.get(item.sha256);
      if(!bytes||bytes.length!==byteLength)throw new Error('RESOURCE_INTEGRITY_MISMATCH');
      return {...item,bytes};
    })};
  }
  return {bundle,project};
}

/** Convert a verified portable v1 JSON without opening or modifying its world. */
export async function convertScenePackageToArchive(input) {
  const {bundle}=await parseSceneBundle(input);
  const {prepared}=await preparePortableAssets(bundle.assets);
  return encodeArchive({...bundle,assets:prepared},{engine:bundle.lock.engine,builtins:bundle.lock.builtins});
}

/** Prepare entirely in a fresh Runtime. Failure never mutates the caller's world. */
/** @param {any} input @param {{container?: HTMLElement|null, assetModule?: any, assetBaseUrl?: string|null, codeExecutor?: any, codeGLTFLoader?: any, rendererMode?: 'auto'|'webgpu'|'webgl2'|'webgl-legacy', pixelRatioScale?: number, extensionCodecs?: any[], hasPurposeRecipe?:(reference:{recipe:string,version:string})=>boolean, plugins?:import('./WorldDocument.js').EnvironmentPlugins, templateAssets?: Map<string,{sha256:string,manifest:any}>}} options */
export async function openScenePackage(input, options={}) {
  return openParsedScenePackage(await parseSceneBundle(input),options);
}
/** @param {any} parsed @param {{container?: HTMLElement|null, assetModule?: any, assetBaseUrl?: string|null, codeExecutor?: any, codeGLTFLoader?: any, rendererMode?: 'auto'|'webgpu'|'webgl2'|'webgl-legacy', pixelRatioScale?: number, extensionCodecs?: any[], hasPurposeRecipe?:(reference:{recipe:string,version:string})=>boolean, plugins?:import('./WorldDocument.js').EnvironmentPlugins, templateAssets?: Map<string,{sha256:string,manifest:any}>}} options */
async function openParsedScenePackage({bundle,project}, { extensionCodecs = [], container = null, assetModule = null, assetBaseUrl = null, codeExecutor = null, codeGLTFLoader, rendererMode = 'auto', pixelRatioScale = 1, templateAssets, hasPurposeRecipe, plugins = builtinEnvironmentPlugins() } = {}) {
  const dependency=projectEnvironmentDependency(project.environment),provider=dependency.sha256?dependency:null;
  const savedProvider=bundle.snapshot?.metadata?.environmentProvider;
  if((provider?!environmentProviderSchema.safeParse(savedProvider).success:savedProvider!==undefined)||
    ![SCENE_VERSION,SCENE_INTERACTION_POINTS_VERSION,ENVIRONMENT_PROVIDER_SNAPSHOT_VERSION].includes(bundle.snapshot?.schemaVersion)||
    bundle.snapshot?.metadata?.environment!==dependency.plugin||
    !sameEnvironmentProvider(provider,savedProvider)||
    Boolean(provider)!==(bundle.snapshot?.schemaVersion===ENVIRONMENT_PROVIDER_SNAPSHOT_VERSION))
    throw new Error('PROJECT_SNAPSHOT_MISMATCH');
  plugins.assertAvailable(dependency);
  if (project.presentation && project.presentation.cloudPreset !== bundle.snapshot?.presentation?.cloudPreset) throw new Error('PROJECT_SNAPSHOT_MISMATCH');
  if (Boolean(project.style) !== Boolean(bundle.style)) throw new Error('STYLE_DEPENDENCY_MISSING');
  if (bundle.snapshot?.metadata?.stylePack && canonicalAssetJson(bundle.snapshot.metadata.stylePack) !== canonicalAssetJson(bundle.style)) throw new Error('STYLE_DEPENDENCY_MISMATCH');
  if (!Array.isArray(bundle.snapshot?.objects) || bundle.snapshot.objects.length !== project.objects.length) throw new Error('PROJECT_SNAPSHOT_MISMATCH');
  for (let index = 0; index < project.objects.length; index++) {
    const object = project.objects[index], saved = bundle.snapshot.objects[index];
    const assetIndex = bundle.assets.findIndex(asset => asset.id === saved.assetId);
    const reference = assetIndex < 0 ? `builtin://${saved.assetId}` : `./assets/${assetIndex}/model.glb`;
    if(saved.interactionPoints!==undefined&&bundle.snapshot.schemaVersion===SCENE_VERSION)throw new Error('PROJECT_SNAPSHOT_MISMATCH');
    if (object.id !== saved.id || object.asset !== reference || canonicalAssetJson(object.purposes??null)!==canonicalAssetJson(saved.purposes??null) || canonicalAssetJson(object.interactionPoints??null)!==canonicalAssetJson(saved.interactionPoints??null) || canonicalAssetJson(object.transform) !== canonicalAssetJson({ ...saved.transform, scale: saved.transform?.scale?.[0] })) throw new Error('PROJECT_SNAPSHOT_MISMATCH');
  }
  SceneObjectForge.validateTransfer(bundle.snapshot,bundle.editable || []);
  const {ids,prepared} = await preparePortableAssets(bundle.assets);
  const assets = assetModule || createAssetModule({ assetBaseUrl, volatile: true, manifests: Object.fromEntries(Object.entries(assetManifests).filter(([id]) => !ids.has(id))), manifestStore: null, libraryStore: null });
  assets.configureVerification({articulationVerifier:new ArticulationVerifier({assetRegistry:assets.registry,assetLoader:assets.loader})});
  await installPortableAssets(assets,prepared,templateAssets);
  const { openScene } = await import('./SceneFacade.js');
  const scene = await openScene({ container, extensionCodecs, assetModule: assets, codeExecutor, codeGLTFLoader, rendererMode, pixelRatioScale, hasPurposeRecipe, plugins, project: { ...project, objects: [], style: undefined, presentation: undefined } });
  try { await scene.restoreSnapshot(bundle.snapshot, { prepared: true }); if (bundle.style) await scene.setStyle(bundle.style); return scene; }
  catch (error) { scene.close(); throw error; }
}

/** Validate in an isolated session, then reuse Runtime's own transactional restore. */
export async function importScenePackageInto(world, input, { applyStyle, getStyle, gltfLoader, templateAssets, plugins } = {}) {
  const parsed=await parseSceneBundle(input),{bundle,project}=parsed;
  const dependency=projectEnvironmentDependency(project.environment);
  if(dependency.plugin!==world.environment.id||!sameEnvironmentProvider(dependency.sha256?dependency:null,environmentProviderOf(world.environment)))
    throw new Error('ENVIRONMENT_MISMATCH');
  const ids = new Set(bundle.assets.map(asset => asset.id));
  const assets = createAssetModule({ volatile: true, manifests: Object.fromEntries(Object.entries(assetManifests).filter(([id]) => !ids.has(id))), manifestStore: null, libraryStore: null, gltfLoader });
  if (world.rendering?.renderer) assets.configureRenderer(world.rendering.renderer);
  let staged;
  try {
    staged = await openParsedScenePackage(parsed, { assetModule: assets, templateAssets, plugins, extensionCodecs:[...world.extensionCodecs.values()] });
    SceneObjectForge.validateTransfer(bundle.snapshot,bundle.editable||[]);
    const snapshot = staged.snapshot(), entries = [];
    if (bundle.snapshot.camera) snapshot.camera = structuredClone(bundle.snapshot.camera);
    for (const asset of bundle.assets) {
      const manifest = assets.getManifest(asset.id), stored = await assets.compiledStore.get(manifest.source.key);
      entries.push({ manifest, bytes: stored.bytes, expectedSourceHash: asset.sha256, expectedDefinition: asset.definition });
    }
    const previousStyle = getStyle?.() || null;
    return await world.assetModule.installPreparedAssets(entries, async () => {
      snapshot.assets = snapshot.assets.map(manifest => world.assetModule.getManifest(manifest.id));
      try {
        return await world.mutate('scene:import-project', async () => {
          await world.restoreSnapshot(snapshot);
          await applyStyle?.(bundle.style || null);
          return { status: 'project-imported', objects: snapshot.objects.length, editable:bundle.editable||[] };
        });
      } catch (error) { await applyStyle?.(previousStyle); throw error; }
    });
  } finally { staged?.close(); assets.loader.gltfLoader.dispose?.(); }
}
