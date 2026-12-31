import {environmentProviderOf} from '../../modules/world/runtime/WorldResources.js';
import {sameEnvironmentProvider} from '../../modules/world/spec/EnvironmentProvider.js';
import { sceneObjectIdSchema as id } from './SceneProject.js';
import { sceneError } from './SceneContracts.js';
import { expectedSceneRevision } from './SceneControlContracts.js';
import { readExtensionState,writeExtensionState } from '../../modules/world/runtime/SceneExtensions.js';
import { portableSaveBudget } from './ScenePackage.js';
import { exportManagedCheckpoint,applyManagedCheckpoint,restoreCheckpointKey } from './ManagedCheckpoint.js';

/** Scene snapshots, project packages and content-addressed world archives. */
export function createScenePersistence(world, { name, styles, assertIdle, exclusive, result, managed, plugins }) {
  return {
    extensionState:Object.freeze({
      get(id) { assertIdle(); return readExtensionState(world,id); },
      set(id,state,options={}) {
        const revision=options.expectedRevision;
        if(revision!==undefined)expectedSceneRevision.parse(revision);
        return exclusive(()=>{
          if(revision!==undefined && revision!==world.revision)throw sceneError('REVISION_CONFLICT');
          return world.mutate('scene:extension-state',()=>writeExtensionState(world,id,state,options));
        });
      }
    }),
    snapshot() { assertIdle(); return world.serialize({ name }); },
    saveBudget() {
      // Advisory count only; available while simulation or an edit is running.
      const used = new Set();
      for (const [,record] of world.store.entries()) {
        const manifest=world.assetModule.getManifest(record.assetId);
        if (['glb','compiled'].includes(manifest.source?.kind)) used.add(record.assetId);
      }
      return portableSaveBudget(used.size);
    },
    async saveCheckpoint() { if(!managed) throw sceneError('CHECKPOINT_UNSUPPORTED_STATE'); return exclusive(async()=>result('saveCheckpoint',await exportManagedCheckpoint(world,{name,style:styles.export()}))); },
    [restoreCheckpointKey](checkpoint) { if(!managed) throw sceneError('CHECKPOINT_UNSUPPORTED_STATE'); assertIdle(); applyManagedCheckpoint(world,checkpoint); },
    async save(options = {}) {
      return exclusive(async () => {
        const { exportScenePackage } = await import('./ScenePackage.js');
        return result('save', await exportScenePackage(world, { ...options, name, style: styles.export() }));
      });
    },
    async saveArchive(options = {}) {
      return exclusive(async () => {
        const { exportSceneArchive } = await import('./ScenePackage.js');
        return result('saveArchive', await exportSceneArchive(world, { ...options, name, style:styles.export() }));
      });
    },
    async saveArchiveTo(writer,options = {}) {
      return exclusive(async () => {
        const { exportSceneArchiveTo } = await import('./ScenePackage.js');
        return result('saveArchiveTo', await exportSceneArchiveTo(world,writer,{...options,name,style:styles.export()}));
      });
    },
    /** Bounded streaming world archive; storage is an injected hash-block backend. */
    async exportWorld(storage, writer, options = {}) {
      return exclusive(async () => {
        const { exportWorld } = await import('./WorldIO.js');
        return result('exportWorld', await exportWorld(world, storage, writer, { name, ...options }));
      });
    },
    async prepareWorld(storage, root, options = {}) {
      assertIdle();
      const { prepareWorld } = await import('./WorldIO.js');
      const prepared = await prepareWorld(storage, root, { active:'bounded', plugins, ...options });
      // Never expose the private Runtime simply to commit a validated world.
      return { summary:prepared.summary, commit:()=>exclusive(()=>prepared.commit(world)), dispose:()=>prepared.dispose() };
    },
    async importWorld(storage, source, options = {}) {
      return exclusive(async () => {
        const { importWorld } = await import('./WorldIO.js');
        return result('importWorld', await importWorld(world, storage, source, { active:'bounded', plugins, ...options }));
      });
    },
    async restoreSnapshot(snapshot, { prepared = false, validateEnvironmentState } = {}) {
      return exclusive(async () => {
        const copy = structuredClone(snapshot); world.serializer.validate(copy,world);
        if(!sameEnvironmentProvider(environmentProviderOf(world.environment),copy.metadata?.environmentProvider))throw sceneError('WORLD_ENVIRONMENT_MISMATCH');
        if (copy.assets.length || (!prepared && (copy.configuration?.behaviorBundle || copy.configuration?.physicsRequirements || copy.metadata?.worldRevision))) throw sceneError('UNSUPPORTED_SAVE');
        if (!prepared && copy.metadata?.environmentState != null) {
          if (!validateEnvironmentState) throw sceneError('UNSUPPORTED_SAVE');
          validateEnvironmentState(copy.metadata.environmentState);
        }
        for (const object of copy.objects) { id.parse(object.id); if (!world.assetModule.hasAsset(object.assetId)) throw sceneError('ASSET_UNAVAILABLE'); }
        await world.restore(copy); return result('restore', { objects: copy.objects.length });
      });
    },
    async setStyle(input, options = {}) { return exclusive(async () => result('setStyle', await world.mutate('scene:setStyle',()=>styles.set(input, options)))); },
    async importProject(input, { gltfLoader, templateAssets } = {}) {
      return exclusive(async () => {
        const { importScenePackageInto } = await import('./ScenePackage.js');
        return result('importProject', await importScenePackageInto(world, input, { gltfLoader, templateAssets, plugins, getStyle: () => styles.export(), applyStyle: pack => pack ? styles.set(pack) : styles.clear() }));
      });
    },
  };
}
