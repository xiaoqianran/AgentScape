import { writeEntityCells } from './WorldEntityCells.js';
import {ENVIRONMENT_PROVIDER_SNAPSHOT_VERSION,environmentDependencySchema,environmentProviderSchema,sameEnvironmentProvider} from '../../modules/world/spec/EnvironmentProvider.js';
import {bindEnvironmentProvider,environmentProviderOf,environmentProviderInstanceUsed,releaseWorldEnvironment} from '../../modules/world/runtime/WorldResources.js';
import { WORLD_BLOCK_BYTES, checkCancelled, worldStorageError } from './WorldStorage.js';
import { embeddedGLBImageBoundaries } from '../../foundation/EmbeddedGLB.js';

export const WORLD_SCHEMA = 'agentscape.world';
export const WORLD_VERSION = 1;

/** Only small metadata is in the root. Entity and asset pages are content-addressed chains. */
export async function writeWorldDocument(runtime, storage, { name = 'Untitled World', cellSize = runtime.partition?.cellSize, signal, includeCamera = true, includeStyle = true, includeEnvironmentState = true, assertSupported } = {}) {
  if (runtime.mutationOwner) throw worldStorageError('WORLD_BUSY');
  return runtime.exclusiveMutation('world:save', () => {
    assertSupported?.(runtime);
    if(environmentProviderOf(runtime.environment)&&runtime.environment.snapshot&&!includeEnvironmentState)
      throw worldStorageError('WORLD_PLUGIN_STATE_MISSING');
    return writeLocked(runtime, storage, { name, cellSize, signal, includeCamera, includeStyle, includeEnvironmentState });
  });
}

async function writeLocked(runtime, storage, { name, cellSize, signal, includeCamera, includeStyle, includeEnvironmentState }) {
  const header = structuredClone(runtime.serializer.serialize(runtime, { name, includeRelations: false, includeObjects: false }));
  delete header.objects; delete header.assets;
  if (!includeCamera) delete header.camera;
  if (!includeStyle && header.metadata) delete header.metadata.stylePack;
  if (!includeEnvironmentState && header.metadata) delete header.metadata.environmentState;
  // Sample managed anchors in the same synchronous turn as native bodies.
  const capturedEntities=Array.from(runtime.serializer.objects(runtime),entity=>structuredClone(entity));
  const assets = new Set();
  async function* entities() {
    let ordinal = 0;
    for (const entity of capturedEntities) {
      assets.add(entity.assetId);
      yield { ...entity, ordinal: ordinal++ };
    }
  }
  const entitiesRef = cellSize == null
    ? await storage.writePages('entities', entities(), { signal })
    : await writeEntityCells(storage, entities(), cellSize, signal);
  async function* assetEntries() {
    for (const id of assets) {
      checkCancelled(signal);
      const manifest = runtime.assetModule.getManifest(id);
      if (manifest.source.kind === 'builtin') {
        yield { id, builtin: true }; continue;
      }
      // This read is one decode unit, never all world resources. AssetModule must enforce its decode budget.
      const bytes = await runtime.assetModule.readAssetBytes(id);
      // Align blocks to image bufferViews so byte-identical textures embedded
      // at different offsets in unrelated GLBs share the same CAS blocks.
      const cuts=embeddedGLBImageBoundaries(bytes);
      async function* chunks() {
        for(let i=1;i<cuts.length;i++){
          for(let offset=cuts[i-1];offset<cuts[i];offset+=WORLD_BLOCK_BYTES)
            yield bytes.subarray(offset,Math.min(cuts[i],offset+WORLD_BLOCK_BYTES));
        }
      }
      const resource = await storage.putResource(chunks(), { format: 'model/gltf-binary', signal, preserveChunks:true });
      const definition = structuredClone(manifest);
      delete definition.source; delete definition.compiler; delete definition.verification;
      yield { id, resource, definition };
    }
  }
  const assetsRef = await storage.writePages('assets', assetEntries(), { signal });
  return storage.putNode('world', { schema: WORLD_SCHEMA, version: WORLD_VERSION, header,
    environment: environmentProviderOf(runtime.environment)??{ plugin: runtime.environment.id, version: 1 }, entities: entitiesRef, assets: assetsRef },
  [entitiesRef, assetsRef].filter(Boolean), { signal });
}

export async function inspectWorldDocument(storage, root, { plugins, signal } = {}) {
  if (root?.kind !== 'world') throw worldStorageError('WORLD_FORMAT_UNSUPPORTED');
  const { data, refs } = await storage.node(root, { signal });
  if (data.schema !== WORLD_SCHEMA || data.version !== WORLD_VERSION) throw worldStorageError('WORLD_VERSION_UNSUPPORTED');
  if (JSON.stringify(refs) !== JSON.stringify([data.entities, data.assets].filter(Boolean))) throw worldStorageError('WORLD_DEPENDENCY_INVALID');
  if (!plugins) throw worldStorageError('WORLD_PLUGIN_UNAVAILABLE');
  plugins.assertAvailable(data.environment);
  const savedProvider=data.header?.metadata?.environmentProvider;
  if ((data.environment.sha256?!environmentProviderSchema.safeParse(savedProvider).success:savedProvider!==undefined)||
      data.header?.metadata?.environment !== data.environment.plugin ||
      !sameEnvironmentProvider(data.environment.sha256?data.environment:null,savedProvider) ||
      Boolean(data.environment.sha256)!==(data.header?.schemaVersion===ENVIRONMENT_PROVIDER_SNAPSHOT_VERSION))
    throw worldStorageError('WORLD_ENVIRONMENT_MISMATCH');
  return data;
}

/** Host explicitly registers trusted implementations. Package data never supplies executable source. */
export class EnvironmentPlugins {
  #entries=new Map();
  register(id,{version=1,sha256,create}){
    const descriptor={plugin:id,version,...(sha256!==undefined?{sha256}:{})};
    if(!environmentDependencySchema.safeParse(descriptor).success||typeof create!=='function')
      throw worldStorageError('WORLD_PLUGIN_INVALID');
    const versions=this.#entries.get(id)??new Map();
    if(versions.has(version))throw worldStorageError('WORLD_PLUGIN_INVALID');
    versions.set(version,Object.freeze({sha256,create}));
    this.#entries.set(id,versions);
    return this;
  }
  has(id){return this.#entries.has(id);}
  #resolve(input){
    const parsed=environmentDependencySchema.safeParse(input);
    if(!parsed.success)throw worldStorageError('WORLD_PLUGIN_INVALID');
    const descriptor=parsed.data;
    const versions=this.#entries.get(descriptor.plugin);
    if(!versions)throw worldStorageError('WORLD_PLUGIN_UNAVAILABLE');
    const installed=versions.get(descriptor.version);
    if(!installed)throw worldStorageError('WORLD_PLUGIN_VERSION_UNAVAILABLE');
    if(installed.sha256!==descriptor.sha256)throw worldStorageError('WORLD_PLUGIN_INTEGRITY_MISMATCH');
    return {installed,descriptor};
  }
  assertAvailable(descriptor){this.#resolve(descriptor);}
  async create(input,options){
    const {installed:{create},descriptor}=this.#resolve(input);
    const environment=await create(options);
    if(environmentProviderInstanceUsed(environment))throw worldStorageError('WORLD_PLUGIN_INSTANCE_REUSED');
    try{
      if(environment?.id!==descriptor.plugin)throw worldStorageError('WORLD_PLUGIN_ID_MISMATCH');
      if(descriptor.sha256)bindEnvironmentProvider(environment,descriptor);
      return environment;
    }catch(error){
      if(error.code!=='WORLD_PLUGIN_INSTANCE_REUSED'){
        try{releaseWorldEnvironment(environment);}catch(cleanup){console.warn('Prepared environment cleanup failed',cleanup);}
      }
      throw error;
    }
  }
}
