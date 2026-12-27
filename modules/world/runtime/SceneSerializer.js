import {objectInteractionPoints} from '../spec/ObjectInteractionPoints.js';
import {environmentProviderSchema,ENVIRONMENT_PROVIDER_SNAPSHOT_VERSION} from '../spec/EnvironmentProvider.js';
import {environmentProviderOf,assertEnvironmentProviderSnapshot} from './WorldResources.js';
import {objectPurposes} from '../spec/ObjectPurposes.js';
import {commerceSnapshot,restoreCommerce,validateCommerce} from '../../commerce/CommerceSystem.js';
import { prepareSceneExtensions, captureSceneExtensions, applySceneExtensions } from './SceneExtensions.js';
import { npcStateSchema } from './WorldNpcSystem.js';
import { timelineSnapshotSchema } from './simulation/WorldTimeline.js';
import {validateKeyframeSnapshotTargets} from './simulation/WorldKeyframes.js';
import { parseScenePresentation } from './ScenePresentationSchema.js';
import { readTransform, uniformScaleValue } from './ObjectTransform.js';
import { thermalStateSchema,validateThermalStateForProfile } from '../../../foundation/simulation/SimulationProfile.js';
import { compileRuleGraph } from './behavior/RuleGraph.js';
import { captureWorldAuthority, restoreWorldAuthority } from './WorldAuthority.js';
import { captureNativePhysics,nativePhysicsPreflight,prepareNativePhysics,applyNativePhysics } from './NativePhysicsSnapshot.js';

export const SCENE_SCHEMA = 'agentscape.scene';
export const SCENE_VERSION = 1;
export const SCENE_INTERACTION_POINTS_VERSION = 2;

const clone = (value) => JSON.parse(JSON.stringify(value));
const extensionKey=Symbol('extensionPreflight');
const preflightKey=Symbol('nativeRestorePreflight');
const isFiniteVec = (value, length) => Array.isArray(value) && value.length === length && value.every(Number.isFinite);

export class SceneSerializer {
  *objects(runtime) {
    for (const [id, record] of runtime.store.entries()) {
      const articulation = runtime.physics?.captureArticulationPose?.(id) || [];
      yield { id, assetId: record.assetId, ...(record.purposes?{purposes:clone(record.purposes)}:{}),
        ...(record.interactionPoints?{interactionPoints:clone(record.interactionPoints)}:{}),
        transform: readTransform(record),
        state: clone(record.state || {}), ...(record.npc?{npc:clone(record.npc)}:{}), ...(runtime.thermal?.capture?.(id) ? { simulation:runtime.thermal.capture(id) } : {}),
        ...(record.active === false ? { active: false } : {}),
        ...(articulation.length ? { articulation } : record.dormantArticulation?.length ? { articulation: clone(record.dormantArticulation) } : {}) };
    }
  }

  serialize(runtime, { name = 'Untitled World', includeRelations = true, includeObjects = true, nativeIdentity=false } = {}) {
    if (includeRelations) runtime.sceneGraph?.update?.();
    const objects = includeObjects ? Array.from(this.objects(runtime)) : [];
    let schemaVersion=SCENE_VERSION;
    for(const record of includeObjects?objects:runtime.store.values()){
      if(record.interactionPoints!==undefined){schemaVersion=SCENE_INTERACTION_POINTS_VERSION;break;}
    }
    const environmentProvider=environmentProviderOf(runtime.environment);
    if(environmentProvider)schemaVersion=ENVIRONMENT_PROVIDER_SNAPSHOT_VERSION;
    const usedAssets = new Set(objects.map(object => object.assetId));
    const assets = [...usedAssets].map(assetId => runtime.assetModule.getManifest(assetId))
      .filter(manifest => ['glb', 'compiled'].includes(manifest.source?.kind)).map(clone);

    const worldRevision=runtime.currentWorldRevision ? clone(runtime.currentWorldRevision) : null;
    const acceptanceEvidence=runtime.lastAcceptanceBundle ? clone(runtime.lastAcceptanceBundle) : null;
    const nativePhysics=captureNativePhysics(runtime,{identity:nativeIdentity});
    const cameraState=runtime.rendering?.cameraState?.() || null;
    const presentation=runtime.presentation?.snapshot() || null;
    const stylePack=runtime.rendering?.serializeStyle?.() ?? runtime.styleSystem?.export() ?? null;
    return {
      schema: SCENE_SCHEMA,
      schemaVersion,
      metadata: {
        name,
        savedAt: new Date().toISOString(),
        generator: `AgentScape/${runtime.version || 'unknown'}`,
        environment: runtime.environment?.id || null,
        ...(environmentProvider?{environmentProvider:structuredClone(environmentProvider)}:{}),
        ...(stylePack?{stylePack}:{}),
        ...(runtime.environment?.snapshot ? {environmentState:clone(runtime.environment.snapshot())} : {}),
        ...(worldRevision?{worldRevision}:{})
      },
      ...captureSceneExtensions(runtime),
      assets,
      objects,
      ...(nativePhysics?{nativePhysics}:{}),
      configuration: {
        ...(runtime.commerce ? {commerce:commerceSnapshot(runtime)} : {}),
        ...(runtime.timeline ? {timeline:runtime.timeline.snapshot()} : {}),
        behaviorBundle: runtime.currentBehaviorBundle ? clone(runtime.currentBehaviorBundle) : null,
        physicsRequirements: runtime.currentPhysicsRequirements ? clone(runtime.currentPhysicsRequirements) : null
      },
      ...(includeRelations ? { relations:runtime.sceneGraph?.list?.() || [] } : {}),
      ...(acceptanceEvidence?{verification:{acceptanceEvidence}}:{}),
      ...(cameraState?{camera:cameraState}:{}),
      ...(presentation?{presentation}:{})
    };
  }

  validate(scene,runtime,options=undefined) {
    if (!scene || typeof scene !== 'object') throw new Error('Scene must be an object');
    if (scene.schema !== SCENE_SCHEMA) throw new Error(`Unsupported scene schema: ${scene.schema || 'missing'}`);
    if (![SCENE_VERSION,SCENE_INTERACTION_POINTS_VERSION,ENVIRONMENT_PROVIDER_SNAPSHOT_VERSION].includes(scene.schemaVersion)) throw new Error(`Unsupported scene version: ${scene.schemaVersion}`);
    if(scene.schemaVersion===ENVIRONMENT_PROVIDER_SNAPSHOT_VERSION){
      const provider=environmentProviderSchema.parse(scene.metadata?.environmentProvider);
      if(provider.plugin!==scene.metadata?.environment)throw new Error('Scene environment provider mismatch');
    }else if(scene.metadata?.environmentProvider!==undefined)throw new Error('Environment provider requires scene snapshot v3');
    if (!Array.isArray(scene.objects)) throw new Error('Scene objects must be an array');
    if (!Array.isArray(scene.assets)) throw new Error('Scene assets must be an array');
    const extensions=prepareSceneExtensions(scene.extensions,runtime);
    options?.[extensionKey]?.(extensions);
    if (scene.camera != null && (!isFiniteVec(scene.camera.position,3) || !isFiniteVec(scene.camera.target,3))) throw new Error('Scene camera requires finite position and target');
    if (scene.configuration?.commerce != null) validateCommerce(scene.configuration.commerce);
    if (scene.configuration?.timeline != null) timelineSnapshotSchema.parse(scene.configuration.timeline);
    if (scene.presentation != null) parseScenePresentation(scene.presentation);
    if (scene.relations != null && !Array.isArray(scene.relations)) throw new Error('Scene relations must be an array');
    const worldRevision=scene.metadata?.worldRevision;
    if (worldRevision != null) {
      if (!worldRevision || typeof worldRevision !== 'object' || Array.isArray(worldRevision)) throw new Error('Scene worldRevision must be an object');
      if (!worldRevision.revision?.id) throw new Error('Scene worldRevision requires revision.id');
      if (!worldRevision.provenance?.source) throw new Error('Scene worldRevision requires provenance.source');
    }
    const configuration = scene.configuration;
    if (configuration != null) {
      if (typeof configuration !== 'object' || Array.isArray(configuration)) throw new Error('Invalid scene configuration');
      for (const key of ['behaviorBundle', 'physicsRequirements']) {
        const value = configuration[key];
        if (value != null && (typeof value !== 'object' || Array.isArray(value))) throw new Error(`Invalid scene ${key}`);
        if (value?.worldRevisionId && value.worldRevisionId !== worldRevision?.revision?.id) {
          throw new Error(`Scene ${key} revision mismatch`);
        }
      }
      const graph = configuration.behaviorBundle?.ruleGraph || [];
      if (!Array.isArray(graph) && (graph.schema !== 'agentscape.rule-graph' || graph.schemaVersion !== 1)) {
        throw new Error('Invalid scene rule graph');
      }
      compileRuleGraph(Array.isArray(graph) ? graph : graph.rules);
    }
    const acceptanceEvidence=scene.verification?.acceptanceEvidence;
    if (acceptanceEvidence != null) {
      if (acceptanceEvidence.schema !== 'agentscape.acceptance-evidence' || acceptanceEvidence.schemaVersion !== 1) throw new Error('Unsupported acceptance evidence');
      if (!Array.isArray(acceptanceEvidence.criteria) || !acceptanceEvidence.result || typeof acceptanceEvidence.result !== 'object') throw new Error('Invalid acceptance evidence payload');
      const revisionId=worldRevision?.revision?.id || null;
      if (revisionId && acceptanceEvidence.worldRevisionId && acceptanceEvidence.worldRevisionId !== revisionId) throw new Error(`Acceptance evidence revision mismatch: ${acceptanceEvidence.worldRevisionId} != ${revisionId}`);
    }
    // 先只收集并校验标识，后续 heldBy 引用需要完整的 id 集合。
    const objectIds = new Set();
    for (const object of scene.objects) {
      if (!object.id || !object.assetId) throw new Error('Scene object requires id and assetId');
      if (object.active != null && typeof object.active !== 'boolean') throw new Error('Invalid entity activation');
      if(object.purposes!==undefined)objectPurposes.parse(object.purposes);
      if(object.interactionPoints!==undefined){
        if(scene.schemaVersion===SCENE_VERSION)throw Error('Interaction points require scene snapshot v2 or later');
        objectInteractionPoints.parse(object.interactionPoints);
      }
      if(object.npc!=null)npcStateSchema.parse(object.npc);
      if (object.simulation != null) {
        if(!thermalStateSchema.safeParse(object.simulation).success)
          throw new Error('Invalid entity thermal state');
      }
      if (object.articulation != null) {
        if (!Array.isArray(object.articulation) || object.articulation.length > 128) throw new Error('Invalid articulation poses');
        const names = new Set();
        for (const part of object.articulation) {
          if (!part || typeof part.partName !== 'string' || names.has(part.partName) || !isFiniteVec(part.position,3) || !isFiniteVec(part.quaternion,4)
            || Math.abs(Math.hypot(...part.quaternion)-1) > .001 || (part.motorTarget != null && !Number.isFinite(part.motorTarget))) throw new Error('Invalid articulation pose');
          names.add(part.partName);
        }
      }
      if (objectIds.has(object.id)) throw new Error(`Duplicate scene object id: ${object.id}`);
      objectIds.add(object.id);
    }
    const heldOwners = new Set();
    for (const object of scene.objects) {
      if (!isFiniteVec(object.transform?.position, 3)) throw new Error(`${object.id}: invalid position`);
      if (!isFiniteVec(object.transform?.quaternion, 4)) throw new Error(`${object.id}: invalid quaternion`);
      if (!isFiniteVec(object.transform?.scale, 3)) throw new Error(`${object.id}: invalid scale`);
      uniformScaleValue(object.transform.scale);
      const heldBy = object.state?.heldBy;
      if (heldBy) {
        if (!['human','agent'].includes(heldBy.kind)) throw new Error(`${object.id}: invalid heldBy.kind`);
        const ownerKey = heldBy.kind === 'human' ? 'human' : `agent:${heldBy.id}`;
        if (heldBy.kind === 'agent' && (!heldBy.id || !objectIds.has(heldBy.id))) throw new Error(`${object.id}: heldBy agent is missing`);
        if (heldOwners.has(ownerKey)) throw new Error(`${ownerKey}: multiple held objects are not supported`);
        heldOwners.add(ownerKey);
      }
    }
    if(scene.nativePhysics!=null){
      const check=nativePhysicsPreflight(scene.nativePhysics,scene.objects);
      options?.[preflightKey]?.(check);
    }
    return scene;
  }

  async restore(runtime, input, physics) {
    let preflight,extensions;
    const scene = this.validate(clone(input),runtime,this.validate===SceneSerializer.prototype.validate?{[preflightKey]:check=>{preflight=check;},[extensionKey]:value=>{extensions=value;}}:undefined);
    runtime.rendering?.validateStyle?.(scene.metadata?.stylePack || null);
    assertEnvironmentProviderSnapshot(runtime.environment,scene.metadata);
    const sceneEnvironment = scene.metadata?.environment;
    const runtimeEnvironment = runtime.environment?.id;
    if (sceneEnvironment && runtimeEnvironment && sceneEnvironment !== runtimeEnvironment) {
      throw new Error(`Scene environment mismatch: ${sceneEnvironment} != ${runtimeEnvironment}`);
    }

    // 先完成所有不会破坏当前世界的检查。
    const incoming = new Map();
    for (const manifest of scene.assets) {
      if (incoming.has(manifest.id)) throw new Error('Duplicate scene asset: ' + manifest.id);
      runtime.assetModule.assertCompatibleManifest(manifest);
      incoming.set(manifest.id, manifest);
    }
    for (const item of scene.objects) {
      if (!incoming.has(item.assetId) && !runtime.assetModule.hasAsset(item.assetId)) throw new Error(`Scene references unknown asset: ${item.assetId}`);
      if(item.npc!=null){
        const manifest=incoming.get(item.assetId)??runtime.assetModule.getManifest(item.assetId);
        if(manifest.type!=='agent'||!manifest.actions?.includes('navigate'))throw new Error('NPC_ACTOR_NOT_NAVIGABLE');
      }
      if(item.simulation){
        const profile=(incoming.get(item.assetId) ?? runtime.assetModule.getManifest(item.assetId)).simulation;
        if(!profile)throw new Error(`Scene has thermal state without a thermal asset: ${item.id}`);
        validateThermalStateForProfile(profile,item.simulation);
      }
    }
    const savedObjects=new Map(scene.objects.map(item=>[item.id,item]));
    validateKeyframeSnapshotTargets(scene.configuration?.timeline?.keyframes,id=>{
      const item=savedObjects.get(id);return item&&{active:item.active,manifest:incoming.get(item.assetId)??runtime.assetModule.getManifest(item.assetId)};
    });
    if(!environmentProviderOf(runtime.environment)&&scene.metadata?.environmentState)runtime.environment?.validateSnapshot?.(scene.metadata.environmentState);
    // Legacy snapshots preserve existing native bindings rather than dropping them.
    const nativePhysics=scene.nativePhysics??captureNativePhysics(runtime,{identity:true});
    if(nativePhysics){
      preflight??=nativePhysicsPreflight(nativePhysics,scene.objects);
      preflight(runtime,{checkOnly:true});scene.nativePhysics=nativePhysics;
    }

    // 预检已通过，从这里开始才会破坏当前世界。失败时恢复加载前的场景，而不是留下半个世界。
    const previous = typeof runtime.snapshot === 'function' ? runtime.snapshot() : null;
    const previousAuthority = captureWorldAuthority(runtime);
    const previousPhysics = runtime.physics?.captureState?.();
    const attachments = runtime.projectCapabilities?.captureAttachments?.() || [];
    const added = [];
    try {
      for (const manifest of scene.assets) {
        if (!runtime.assetModule.hasAsset(manifest.id) && runtime.assetModule.registry.registerManifest(manifest)) added.push(manifest.id);
      }
      // A custom apply hook can edit the detached scene; never reuse parsed data
      // across such a boundary. The ordinary path only exposes it to this class.
      const options=this.validate===SceneSerializer.prototype.validate&&this.applyScene===SceneSerializer.prototype.applyScene?{[preflightKey]:preflight,[extensionKey]:extensions}:undefined;
      const applied = await this.applyScene(runtime, scene, options);
      runtime.assertWritable?.();
      if (physics) { runtime.physics.restoreState(physics); runtime.sceneGraph?.invalidate(); }
      runtime.projectCapabilities?.rebindAttachments?.(attachments);
      return applied;
    } catch (error) {
      for (const id of added) runtime.assetModule.registry.removeManifest(id);
      if (!previous || runtime.disposed || runtime.faultCode) throw error;
      try {
        await this.applyScene(runtime, previous);
        runtime.assertWritable?.();
        if (previousPhysics) {
          runtime.physics.restoreState(previousPhysics);
          runtime.sceneGraph?.invalidate?.();
        }
        restoreWorldAuthority(runtime, previousAuthority);
        runtime.projectCapabilities?.rebindAttachments?.(attachments);
      } catch (rollbackError) {
        if (runtime.disposed) throw error;
        const failure = new AggregateError([error, rollbackError], 'Scene restore rollback failed', { cause:error });
        failure.code = 'SCENE_RESTORE_ROLLBACK_FAILED';
        runtime.quarantine?.(failure.code);
        failure.rollbackError = rollbackError;
        throw failure;
      }
      throw error;
    }
  }

  // 破坏性应用。调用方必须保证 scene 已经 validate 并通过全部预检。
  async applyScene(runtime, scene, { signal,[preflightKey]:preflight,[extensionKey]:extensions } = {}) {
    const check = () => {
      runtime.assertWritable?.();
      if (signal?.aborted) throw Object.assign(new Error('WORLD_CANCELLED'), {code:'WORLD_CANCELLED'});
    };
    check();
    const nativePhysics=scene.nativePhysics??captureNativePhysics(runtime,{identity:true});
    extensions??=prepareSceneExtensions(scene.extensions,runtime);
    const preparedNative=preflight?preflight(runtime,{managed:scene.objects}):nativePhysics?prepareNativePhysics(runtime,nativePhysics,scene.objects):null;
    runtime.npcs?.clear();
    runtime.affordances?.cancel('SCENE_RESTORE');
    runtime.agents?.clear();
    runtime.locomotion?.cancelAll?.('SCENE_RESTORE');
    runtime.interactions?.cancelPending?.('SCENE_RESTORE');

    if (typeof runtime.physics?.resetWorld === 'function') {
      runtime.physics.resetWorld();
      if (runtime.environment?.colliders?.length) {
        runtime.physics.addEnvironment(runtime.environment.colliders,{id:runtime.environment.id});
      }
      const characterOptions = runtime.environment?.physics?.characterController
        || runtime.environment?.characterController
        || null;
      if (characterOptions && typeof runtime.physics.setCharacterControllerOptions === 'function') {
        runtime.physics.setCharacterControllerOptions(characterOptions);
      }
    }

    await runtime.sceneGraph.batch(async () => {
      await runtime.clearObjects({silent:true});
      check();
      for (const item of scene.objects) {
        await runtime.spawn(item.assetId, {
          id:item.id,
          position:item.transform.position,
          quaternion:item.transform.quaternion,
          scale:item.transform.scale,
          active: item.active !== false,
          ...(signal ? {signal} : {})
        });
        check();
        const record = runtime.store.get(item.id);
        if(item.purposes)record.purposes=clone(item.purposes);
        if(item.interactionPoints)record.interactionPoints=clone(item.interactionPoints);
        if(item.simulation)runtime.thermal.restore(item.id,item.simulation);
        if (item.articulation?.length) {
          if (record.active === false) record.dormantArticulation = clone(item.articulation);
          else runtime.physics.restoreArticulationPose(item.id, item.articulation);
        }
        runtime.restoreObjectState(item.id, clone(item.state || {}),{articulation:item.articulation});
        if(item.npc!=null)runtime.npcs.restore(item.id,item.npc);
      }
      runtime.interactions?.rebuildHeldOwnership?.();
      if(preparedNative)applyNativePhysics(runtime,preparedNative);
      runtime.sceneGraph.changed();
    });

    check();
    if(scene.metadata?.environmentState!==undefined) runtime.environment?.restore?.(scene.metadata.environmentState);
    runtime.navigation?.invalidate?.('scene-restored');
    if (scene.camera) runtime.rendering?.applyCameraState?.(scene.camera);
    runtime.presentation?.replace(scene.presentation??{});
    const style=scene.metadata?.stylePack ?? null;
    if(runtime.rendering?.restoreStyle) await runtime.rendering.restoreStyle(style);
    else if(runtime.styleSystem){
      if(style) await runtime.styleSystem.set(style);
      else runtime.styleSystem.clear();
    }
    check();
    runtime.currentWorldRevision=scene.metadata?.worldRevision ? clone(scene.metadata.worldRevision) : null;
    runtime.restoredAcceptanceEvidence=scene.verification?.acceptanceEvidence ? clone(scene.verification.acceptanceEvidence) : null;
    runtime.lastAcceptanceBundle=null;
    runtime.currentBehaviorBundle=scene.configuration?.behaviorBundle ? clone(scene.configuration.behaviorBundle) : null;
    runtime.currentPhysicsRequirements=scene.configuration?.physicsRequirements ? clone(scene.configuration.physicsRequirements) : null;
    runtime.interactionEvidence?.clear?.();
    runtime.loadRuleGraph?.(runtime.currentBehaviorBundle?.ruleGraph || []);
    applySceneExtensions(runtime,extensions);
    runtime.timeline?.restore(scene.configuration?.timeline);
    restoreCommerce(runtime,scene.configuration?.commerce);
    runtime.events.emit('scene.restored', { objects: scene.objects.length, worldRevisionId:runtime.currentWorldRevision?.revision?.id || null, hasAcceptanceEvidence:Boolean(runtime.restoredAcceptanceEvidence) });
    return scene;
  }
}
