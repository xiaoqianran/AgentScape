import { assertCommerceEntityRemovable } from '../../commerce/CommerceSystem.js';
import { advanceWorldRevision } from './WorldRevisions.js';
import { EntityResidency } from './spatial/EntityResidency.js';
import { bindNativeHandle } from './ObjectStore.js';
import { WorldState } from './WorldState.js';
import { InteractionSystem } from './systems/InteractionSystem.js';
import { NavigationSystem } from './systems/NavigationSystem.js';
import { LocomotionSystem } from './systems/LocomotionSystem.js';
import { createExtensionCodecs } from './SceneExtensions.js';
import { SceneSerializer } from './SceneSerializer.js';
import { nativePhysicsBindings,prepareNativePhysics } from './NativePhysicsSnapshot.js';
import { CommandHistory } from './CommandHistory.js';
import { SceneGraph } from './graph/SceneGraph.js';
import { PolicyEngine } from '../../../foundation/PolicyEngine.js';
import { TraceRecorder } from '../../../foundation/TraceRecorder.js';
import { WorldValidator } from '../verification/WorldValidator.js';
import { RepairEngine } from '../verification/RepairEngine.js';
import { RuleRuntime } from './behavior/RuleRuntime.js';
import { clearInteractionEvidenceForTarget } from '../verification/InteractionEvidence.js';
import { captureWorldAuthority, restoreWorldAuthority } from './WorldAuthority.js';
import { WorldTimeline } from './simulation/WorldTimeline.js';
import { ReplayJournal } from './simulation/ReplayJournal.js';
import { PartitionTracker } from './spatial/PartitionTracker.js';
import { WorldPartition } from './spatial/WorldPartition.js';
import { ThermalSystem } from './simulation/ThermalSystem.js';
import { WorldAffordances } from './affordance/WorldAffordances.js';
import { localPoseOf,writeLocalPose,normalizeVector,commitPose, readTransform, physicsManifestForUniformScale, scalesEqual, uniformScaleValue } from './ObjectTransform.js';
import { WorldObservation } from './WorldObservation.js';
import { WorldQueries } from './WorldQueries.js';
import { WorldCommands } from './WorldCommands.js';
import { WorldRecovery } from './WorldRecovery.js';
import { ProjectCapabilities } from './ProjectCapabilities.js';
import { SemanticWorldView } from './semantic/SemanticWorldView.js';
import { EntityCapabilityRegistry } from './EntityCapabilityRegistry.js';
import { WorldNpcSystem } from './WorldNpcSystem.js';
import { WorldAgentSystem, MAX_RUNTIME_AGENTS } from './WorldAgentSystem.js';
import { WorldPortalSystem } from './WorldPortalSystem.js';
import { RUNTIME_VERSION } from '../../../foundation/version.js';
import { releaseWorldEnvironment, validateWorldEnvironment, trackRetiredResources, assertEnvironmentProviderSnapshot, environmentProviderOf } from './WorldResources.js';

import {sameEnvironmentProvider} from '../spec/EnvironmentProvider.js';

const hostFor = runtime => runtime.sceneHost;
const unmount = (scene,node) => scene instanceof Set ? scene.delete(node) : scene.remove(node);
const mounted = (scene,node) => scene instanceof Set ? scene.has(node) : node?.parent===scene;
function syncRecord(record,node) {
  const t=node.transform??node;
  commitPose(record,t.position,t.quaternion,t.scale);
}

const mutationResultCommitted=(result)=>!(
  result?.committed===false ||
  result?.rolledBack===true ||
  result?.recompile?.committed===false
);

const sameSnapshot = (left, right) => JSON.stringify(left) === JSON.stringify(right);

const batchOwners = new WeakMap();
const switchOwners = new WeakMap();

function checkAgentCapacity(runtime, manifest) {
  if (manifest?.type !== 'agent') return;
  const limit = runtime.maxAgents ?? MAX_RUNTIME_AGENTS;
  let count = 0;
  for (const record of runtime.store.values()) {
    if (record.manifest?.type === 'agent' && ++count >= limit)
      throw Object.assign(new Error('Agent limit reached: ' + limit), { code: 'AGENT_LIMIT_REACHED' });
  }
}

function assertWorldLive(runtime) {
  if (runtime.disposed) throw Object.assign(new Error('WORLD_RUNTIME_DISPOSED'),{code:'WORLD_RUNTIME_DISPOSED'});
  if (runtime.faultCode) throw Object.assign(new Error('PROJECT_RUNTIME_QUARANTINED'), { code:'PROJECT_RUNTIME_QUARANTINED', cause:runtime.faultCode });
}

function assertWorldWritable(runtime, batch) {
  assertWorldLive(runtime);
  if (runtime.writesFrozen || (batchOwners.has(runtime) && runtime.mutationOwner === 'scene:batch' && batchOwners.get(runtime) !== batch)) throw Object.assign(new Error('WORLD_MUTATION_BUSY'), {code:'WORLD_MUTATION_BUSY'});
}

function quarantineWorld(runtime, code) {
  const first = !runtime.faultCode;
  runtime.faultCode ??= code;
  runtime.ready = false;
  runtime.simulation?.pause();
  if (first) runtime.events?.emit?.('world.quarantined', { code:runtime.faultCode }, { isolateListeners:true });
}

function beginWorldWrite(runtime, label, ruleCascadeDepth = 0, batch) {
  assertWorldWritable(runtime, batch);
  const nested = batch && ((batchOwners.get(runtime) === batch && runtime.mutationOwner === 'scene:batch') || (switchOwners.get(runtime) === batch && runtime.mutationOwner === 'world:switch'));
  if ((batch && !nested) || (runtime.mutationOwner && !nested) || runtime.history?.suspended || runtime.history?.pending) {
    const error = new Error(`World mutation already in progress: ${runtime.mutationOwner || 'history'}`);
    error.code = 'WORLD_MUTATION_BUSY';
    throw error;
  }
  runtime.mutationOwner = label;
  runtime.ruleRuntime?.beginTransaction(ruleCascadeDepth);
}

function endWorldWrite(runtime, committed, batch) {
  runtime.mutationOwner = batch ? (switchOwners.get(runtime)===batch ? 'world:switch' : 'scene:batch') : null;
  runtime.ruleRuntime?.endTransaction(committed);
}

async function rollbackMutation(runtime, before, authority, physics) {
  // A failed validation must not destroy an unchanged simulation.
  let changed = true;
  try { changed = !sameSnapshot(runtime.snapshot(), before); } catch { /* Restore an unreadable world. */ }
  if (changed) await runtime.restoreSnapshot(before);
  if (physics && (changed || !sameSnapshot(runtime.physics.captureState(), physics))) {
    runtime.physics.restoreState(physics);
    runtime.sceneGraph?.invalidate();
  }
  if (!sameSnapshot(captureWorldAuthority(runtime), authority)) restoreWorldAuthority(runtime, authority);
}

export class WorldRuntimeKernel extends WorldState {
  constructor({ environmentFactory, assetModule, extensionCodecs = [], audioListener = null, sceneHost, audioThree = sceneHost?.audio, physicsFactory, navigationBackendFactory, centerIndexFactory = null, replay = null, partition = null } = {}) {
    if (!sceneHost || ['createScene','presentation','spatial','prepare','release','placeholder','rotation','nativePosition'].some(name=>typeof sceneHost[name]!=='function'))
      throw new TypeError('WorldRuntime requires a scene host adapter');
    const assetMethods=['getManifest','hasAsset','assertCompatibleManifest','instantiate'];
    if (
      !assetModule?.registry || !assetModule?.loader || !assetModule?.catalog || !assetModule?.compiledStore ||
      assetMethods.some((name)=>typeof assetModule[name]!=='function')
    ) {
      throw new TypeError('WorldRuntime requires a complete AssetModule boundary');
    }
    if (typeof physicsFactory !== 'function') throw new TypeError('WorldRuntime physicsFactory must be a function');
    if (typeof navigationBackendFactory !== 'function') throw new TypeError('WorldRuntime navigationBackendFactory must be a function');
    if (centerIndexFactory != null && typeof centerIndexFactory !== 'function') throw new TypeError('centerIndexFactory must be a function');
    super({afterStep:({tick})=>{this.timeline.advance(tick);this.npcs?.captureReplay(tick);}});
    this.centerIndexFactory = centerIndexFactory;
    this.extensionCodecs = createExtensionCodecs(extensionCodecs);
    this.version = RUNTIME_VERSION;
    this.revision = 0;
    this.ready = false;
    this.restoring = false;
    this.affordances = new WorldAffordances(this);
    this.environmentFactory = environmentFactory; this.mutationOwner = null;
    this.policy = new PolicyEngine(); this.trace = new TraceRecorder({ events: this.events });
    this.assetModule = assetModule;
    this.observation = new WorldObservation(this);
    this.queries = new WorldQueries(this);
    this.commands = new WorldCommands(this);
    this.recovery = new WorldRecovery(this);
    this.maxAgents = partition?.maxAgents ?? MAX_RUNTIME_AGENTS;
    if (!Number.isInteger(this.maxAgents) || this.maxAgents < 1 || this.maxAgents > 1000)
      throw new RangeError('partition.maxAgents must be between 1 and 1000');
    this.agents = new WorldAgentSystem(this);
    this.npcs = new WorldNpcSystem(this);
    this.portals = new WorldPortalSystem(this);
    this.perception = this.agents.perception;
    this.physicsFactory = physicsFactory;
    this.navigationBackendFactory = navigationBackendFactory;
    this.sceneHost = sceneHost;
    this.scene = sceneHost.createScene();
    this.presentation = sceneHost.presentation(this.scene,(state,camera)=>{
      const layer=this.presentation.cloudWeather;
      layer?.apply(this.timeline.environment,this.simulation.tick);
      this.rendering?.setPresentation?.(state,camera,layer?.clouds);
      this.events.emit('scene.presentation.changed',{presentation:state});
    });
    this.rendering = null;
    this.ruleRuntime = new RuleRuntime(this); this.serializer = new SceneSerializer(); this.entities = new EntityCapabilityRegistry({ events:this.events }); this.physics = physicsFactory(); this.navigation = null;
    // Kinematic turns and held poses can be saved between two fixed steps.
    this.physics.bindPoseSink?.((id,root) => {
      if (this.store.has(id)) syncRecord(this.store.get(id),root);
    });
    this.projectCapabilities = new ProjectCapabilities(this);
    if(audioListener&&!sceneHost.createAudio)throw Object.assign(new Error('Audio requires an audio-capable scene host'),{code:'HOST_AUDIO_UNAVAILABLE'});
    this.audio = audioListener ? sceneHost.createAudio({ entities: this.entities, listener: audioListener, three: audioThree }) : null;
    this.semantic = new SemanticWorldView(this);
    this.animations = sceneHost.animation?.({ store:this.store }) ?? null;
    this.thermal = new ThermalSystem({physics:this.physics,
      isActive:id=>this.store.has(id) && this.store.get(id).active!==false});
    this.timeline = new WorldTimeline(this);
    this.timeline.bindSession();
    const replayOptions = replay && typeof replay === 'object' ? replay : {};
    this.journal = replay ? new ReplayJournal({ ...replayOptions,
      runtime: { ...(replayOptions.runtime || {}),
        physicsBackend: this.physics?.backend?.identity || replayOptions.runtime?.physicsBackend || null }
    }) : null;
    this.partition = partition ? new WorldPartition(partition) : null;
    this.residency = partition?.residency ? new EntityResidency(partition.residency) : null;
    this.crowd = partition?.crowd ? sceneHost.crowd?.(this.store, this.maxAgents, partition.crowd) ?? null : null;
    this.partitionStream = partition?.stream ?? null;
    this.autoRebuildNavigation = partition?.autoRebuildNavigation ?? Boolean(partition);
    this.partitionRadius = partition?.radius ?? 60;
    this.partitionFocusId = partition?.focusId ?? null;
    this.simulation.journal = this.journal;
  }
  quarantine(code = 'PROJECT_RUNTIME_QUARANTINED') {
    quarantineWorld(this, code);
  }

  assertWritable(batch) {
    assertWorldWritable(this, batch);
  }

  attachRendering(rendering) {
    if (!rendering || typeof rendering.init !== 'function' || typeof rendering.dispose !== 'function') {
      throw new TypeError('WorldRuntime rendering must provide init() and dispose()');
    }
    if (rendering.scene && rendering.scene !== this.scene) {
      throw new TypeError('WorldRuntime rendering must use the Runtime scene');
    }
    if (this.rendering && this.rendering !== rendering) {
      const error = new Error('WorldRuntime rendering is already attached');
      error.code = 'WORLD_RENDERING_ALREADY_ATTACHED';
      throw error;
    }
    this.rendering = rendering;
    if (this.crowd) rendering.crowd = this.crowd;
    return rendering;
  }
  init() {
    if (this.disposed) return Promise.reject(Object.assign(new Error('WORLD_RUNTIME_DISPOSED'),{code:'WORLD_RUNTIME_DISPOSED'}));
    if (this.initializing) return this.initializing;
    if (this.ready) return Promise.resolve(this);
    this.initializing=Promise.resolve().then(async()=>{
      try {
        await this.initialize();
        // A runtime.ready listener may have queued disposal while init still owns cleanup.
        this.assertInitializing();
        return this;
      } catch(error) {
        this.disposed=true;
        this.ready=false;
        this.releaseResources();
        throw error;
      } finally {
        this.initializing=null;
      }
    });
    return this.initializing;
  }
  assertInitializing() {
    if(this.disposed)throw Object.assign(new Error('WORLD_RUNTIME_DISPOSED'),{code:'WORLD_RUNTIME_DISPOSED'});
  }
  async initialize() {
    this.assertInitializing();
    // The three prerequisites own independent resources. Wait for every
    // branch to settle before releasing the world on failure or disposal.
    const prepare = async (stage, initialize) => {
      this.assertInitializing();
      await initialize();
      this.assertInitializing();
      this.events.emit('runtime.init.phase',{stage});
    };
    const prerequisites = [
      prepare('assets-ready',()=>this.assetModule.hydrate?.()),
      prepare('physics-ready',()=>this.physics.init())
    ];
    if (this.rendering) prerequisites.push(prepare(this.rendering.deferRenderer?'viewport-ready':'renderer-ready',()=>this.rendering.init()));
    const results=await Promise.allSettled(prerequisites);
    const failure=results.find(result=>result.status==='rejected');
    if (failure) throw failure.reason;
    this.assertInitializing();
    if (this.rendering?.renderer) this.assetModule.configureRenderer?.(this.rendering.renderer);
    this.spatial = this.sceneHost.spatial({ store:this.store,entities:this.entities,physics:this.physics,centerIndexFactory:this.centerIndexFactory });
    this.sceneGraph = new SceneGraph({ store: this.store, spatial: this.spatial, events: this.events });
    this.history = new CommandHistory({
      onCommit: () => { advanceWorldRevision(this); },
      apply: (scene, physics) => this.restoreSnapshot(scene, physics),
      assertAvailable: () => assertWorldLive(this),
      runExclusive: (operation) => this.exclusiveMutation('history:restore', operation),
      events: this.events
    });
    this.validator = new WorldValidator(this); this.repair = new RepairEngine(this);
    await this.addEnvironment();
    this.assertInitializing();
    this.events.emit('runtime.init.phase',{stage:'environment-ready'});
    this.assertInitializing();
    this.createEnvironmentSystems();
    this.ruleRuntime.start();
    this.ready = true;
    const rendering=this.rendering?.diagnostics?.() || null; this.trace.emit('runtime.ready', { version: this.version, rendering }); this.events.emit('runtime.ready', { rendering }); this.assertInitializing(); return this;
  }
  async addEnvironment() {
    if (!this.environmentFactory) throw new Error('WorldRuntime requires an environmentFactory');
    const environment = await this.environmentFactory({ scene:this.scene, renderer:this.rendering?.renderer || null });
    try {
      this.assertInitializing();
      this.installEnvironment(environment);
    } catch (error) {
      // Once installed, the normal runtime teardown owns the environment.
      if (this.environment !== environment) {
        try { releaseWorldEnvironment(environment); }
        catch (cleanupError) { (this.disposalErrors??=[]).push(cleanupError); }
      }
      throw error;
    }
    return environment;
  }

  installEnvironment(environment) {
    validateWorldEnvironment(this.sceneHost,environment);
    this.environment = environment;
    this.environmentFloor = environment.floor || null;
    this.sceneGraph?.setEnvironmentSemantics(environment.id, environment.semantics);
    this.scene.add(environment.root);
    this.rendering?.applyEnvironment(environment);
    this.physics.addEnvironment(environment.colliders,{id:environment.id});
    this.timeline.publishEnvironment();
    const characterOptions = environment.physics?.characterController || environment.characterController || null;
    if (characterOptions && typeof this.physics.setCharacterControllerOptions === 'function') {
      this.physics.setCharacterControllerOptions(characterOptions);
    }
    return environment;
  }

  invalidateNavigationForObject(id, reason = 'object-transformed') {
    if (!this.navigation || !id || !this.store.has(id)) return false;
    const record=this.store.get(id);
    return record.active===false ? false : this.navigation.invalidateIfStatic(record, reason);
  }

  createEnvironmentSystems() {
    const environmentNavConfig = this.environment?.navigation || this.environment?.navigationConfig || {};
    this.navigation = new NavigationSystem({
      store:this.store,physics:this.physics,environmentRoots:this.environment.navigationColliders!=null?[]:[this.environment.navigationRoot || this.environment.root],
      nativeEnvironmentColliders:this.environment.navigationColliders??null,
      backend:this.navigationBackendFactory(),
      autoRebuild:this.autoRebuildNavigation,
      config: environmentNavConfig
    });
    this.locomotion = new LocomotionSystem({ store:this.store, physics:this.physics, navigation:this.navigation, events:this.events,
      nativeHeldBy:actor=>{const id=this.interactions?.heldByAgent(actor);return this.entities.get(id)?.source==='native'?id:null;} });
    for(const definition of this.environment.trafficPassages??[])this.locomotion.registerPassage(definition);
    this.interactions = new InteractionSystem({
      store:this.store,entities:this.entities,physics:this.physics,spatial:this.spatial,navigation:this.navigation,locomotion:this.locomotion,events:this.events,agentCoordinator:this.agents,
      onObjectTransform:(id,reason)=>this.invalidateNavigationForObject(id,reason)
    });
    return this.navigation;
  }

  teardownEnvironmentSystems(reason='ENVIRONMENT_REPLACED') {
    this.npcs?.clear();
    this.agents?.clear();
    this.affordances?.cancel(reason);
    this.interactions?.cancelPending(reason);
    this.locomotion?.cancelAll(reason);
    this.navigation?.dispose();
    this.interactions=null;
    this.locomotion=null;
    this.navigation=null;
  }

  async replaceEnvironment(environment,{disposePrevious=true,reason='environment-replaced',notify=true}={}) {
    assertWorldWritable(this);
    if (this.store.size) {
      const error=new Error('Environment replacement requires an empty ObjectStore');
      error.code='ENVIRONMENT_REPLACE_REQUIRES_EMPTY_WORLD';
      throw error;
    }
    validateWorldEnvironment(this.sceneHost,environment);
    const previous=this.environment || null;
    if(!this.restoring&&previous!==environment&&nativePhysicsBindings(this).size)throw Object.assign(new Error('NATIVE_PHYSICS_ENVIRONMENT_REPLACE_UNSUPPORTED'),{code:'NATIVE_PHYSICS_ENVIRONMENT_REPLACE_UNSUPPORTED'});
    if (previous===environment) return {status:'environment-ready',environmentId:environment.id || null,previousEnvironmentId:previous?.id || null,reused:true};
    try {
      this.teardownEnvironmentSystems('ENVIRONMENT_REPLACED');
      if (mounted(this.scene,previous?.root)) unmount(this.scene,previous.root);
      this.physics.resetWorld();
      this.installEnvironment(environment);
      this.createEnvironmentSystems();
      this.sceneGraph?.changed();
      this.timeline.reset();
      this.commerce=null;
      this.preservedSceneExtensions={};
      this.audio?.restoreMix({});
      if(notify) this.events?.emit('environment.replaced',{id:environment.id || null,previousId:previous?.id || null,reason},{isolateListeners:true});
      try { if (disposePrevious) releaseWorldEnvironment(previous); } catch(error) { console.warn("Previous environment disposal failed",error); }
      return {status:'environment-ready',environmentId:environment.id || null,previousEnvironmentId:previous?.id || null,reused:false};
    } catch (error) {
      let rollbackError=null;
      try {
        if (mounted(this.scene,environment.root)) unmount(this.scene,environment.root);
        this.teardownEnvironmentSystems('ENVIRONMENT_REPLACE_ROLLBACK');
        this.physics.resetWorld();
        if (previous) {
          this.installEnvironment(previous);
          this.createEnvironmentSystems();
          this.sceneGraph?.changed();
        } else {
          this.environment=null;
          this.environmentFloor=null;
          this.sceneGraph?.setEnvironmentSemantics('environment',null);
        }
      } catch (cause) { rollbackError=cause; }
      if (rollbackError) {
        const failure=new AggregateError([error,rollbackError],'Environment replacement rollback failed',{cause:error});
        failure.code='ENVIRONMENT_REPLACE_ROLLBACK_FAILED';
        quarantineWorld(this, failure.code);
        failure.rollbackError=rollbackError;
        throw failure;
      }
      throw error;
    }
  }
  async spawn(assetId, { position = [0, 0, 0], quaternion = [0, 0, 0, 1], scale = 1, id = `${assetId}_${crypto.randomUUID()}`, initialState = null, active = true, signal } = {}) {
    assertWorldWritable(this);
    checkAgentCapacity(this, this.assetModule.getManifest?.(assetId));
    if (this.store.has(id)) throw new Error('Duplicate object id: ' + id);
    const uniformScale = uniformScaleValue(scale);
    if (!Array.isArray(position) || position.length !== 3 || !position.every(Number.isFinite)) {
      const error=new TypeError('Object position requires finite vec3'); error.code='OBJECT_POSITION_INVALID'; throw error;
    }
    if (!Array.isArray(quaternion) || quaternion.length !== 4 || !quaternion.every(Number.isFinite)) {
      const error=new TypeError('Object quaternion requires finite vec4'); error.code='OBJECT_ROTATION_INVALID'; throw error;
    }
    const sourceEnvironment=this.environment;
    const { object, manifest } = active ? await this.assetModule.instantiate(assetId, { signal })
      : { object: hostFor(this).placeholder(), manifest: this.assetModule.getManifest(assetId) };
    let stored = false;
    let entityRegistered = false;
    let attached = false;
    try {
      signal?.throwIfAborted();
      assertWorldLive(this);
      if(sourceEnvironment!==this.environment) throw Object.assign(new Error('WORLD_RUNTIME_CHANGED'),{code:'WORLD_RUNTIME_CHANGED'});
      const physicsManifest = physicsManifestForUniformScale(manifest,uniformScale);
      writeLocalPose(object,{position,quaternion:normalizeVector(quaternion),scale:Array(3).fill(uniformScale)});
      object.userData.instanceId = id;
      hostFor(this).prepare(object);
      assertWorldWritable(this);
      // Asset instantiation yields: enforce the cap again at the synchronous publication boundary.
      // Another spawn can claim the last slot during instantiation.
      checkAgentCapacity(this, manifest);
      if (this.store.has(id)) throw new Error('Duplicate object id: ' + id);
      this.scene.add(object);
      const record = { id, assetId, manifest, transform: {
        position:[...position], quaternion:localPoseOf(object).quaternion, scale:[uniformScale,uniformScale,uniformScale]
      }, state: {}, physicsScale:uniformScale, active };
      bindNativeHandle(record, object);
      this.store.add(id, record);
      stored = true;
      this.entities?.register({ id, object, assetId, manifest, state:this.store.get(id).state,
        source:'runtime', phase:'visual-mounted', transformAuthority:manifest.physics?.body === 'dynamic' ? 'physics' : manifest.physics?.body === 'kinematic' ? 'kinematic' : 'static',
        capabilities:['semantic', ...(manifest.type==='agent'?['agent']:[]), ...(manifest.capabilityLevel !== 'visual' ? ['interaction'] : []), ...(manifest.capabilityLevel !== 'visual' && manifest.physics ? ['physics'] : []), ...(manifest.actions?.length ? ['articulation'] : [])] });
      entityRegistered = Boolean(this.entities);
      if (entityRegistered) this.entities.setPhase(id, 'semantic-registered');
      if (active && manifest.capabilityLevel !== 'visual') {
        this.physics.addObject(id, physicsManifest, object);
        attached = true;
        if (entityRegistered) this.entities.setPhase(id, 'physics-registered');
      }
      this.thermal?.register?.(id,manifest.simulation,{scale:uniformScale});
      clearInteractionEvidenceForTarget(this,id);
      if (initialState && Object.keys(initialState).length) this.restoreObjectState(id, initialState);
      this.invalidateNavigationForObject(id, 'object.spawned');
      this.entities?.setPhase(id, active ? 'active' : 'inactive');
      if (active) this.sceneGraph?.changed(); else this.sceneGraph?.invalidate();
      this.events.emit('object.spawned', { id, assetId, position });
      return id;
    } catch (error) {
      // 只撤销本次调用取得的资源：attach 未成功时不得触碰同名旧对象的物理实体。
      if (attached) this.physics.removeObject(id);
      if (stored) this.thermal?.remove?.(id);
      if (stored) this.store.delete(id);
      if (entityRegistered) this.entities.unregister(id, { reason:'spawn-failed' });
      unmount(this.scene,object);
      hostFor(this).release(object);
      throw error;
    }
  }
  async setObjectActive(id, active, { signal, streaming = false } = {}) {
    assertWorldWritable(this);
    const record = this.store.get(id);
    if ((record.active !== false) === active) return;
    if (record.state?.heldBy || this.interactions?.isHeld?.(id)) throw new Error('OBJECT_HELD');
    const old = record.object;
    if (!active) {
      if(this.interactions?.heldByAgent?.(id))throw new Error('AGENT_HANDS_FULL');
      this.npcs?.stop(id,'OBJECT_DEACTIVATED');
      this.agents?.releaseAgent(id);this.agents?.releaseTarget(id);
      this.timeline?.keyframes.removeTarget(id);
      this.audio?.unregisterEmitter(id);
      record.dormantArticulation = this.physics.captureArticulationPose(id);
      this.locomotion?.cancel(id, 'OBJECT_DEACTIVATED');
      this.physics.removeObject(id);
      unmount(this.scene,old);
      const placeholder = hostFor(this).placeholder();
      writeLocalPose(placeholder,record.transform);
      this.animations?.drop?.(id);
      record.object = placeholder; record.active = false; this.store.invalidate(id);
      this.partitionTracker?.track(id, record);
      this.entities?.setObject(id, placeholder);
      hostFor(this).release(old);
    } else {
      const { object } = await this.assetModule.instantiate(record.assetId, { signal });
      if(!this.store.has(id) || this.store.get(id)!==record || record.object!==old){
        hostFor(this).release(object);
        throw Object.assign(new Error('WORLD_RUNTIME_CHANGED'),{code:'WORLD_RUNTIME_CHANGED'});
      }
      try {
        if (streaming && (this.mutationOwner || this.restoring))
          throw new Error('WORLD_MUTATION_BUSY');
        assertWorldWritable(this);
        if (signal?.aborted) throw new Error('ASSET_CANCELLED');
        writeLocalPose(object,record.transform);
        object.userData.instanceId = id; hostFor(this).prepare(object); this.scene.add(object);
        if (record.manifest.capabilityLevel !== 'visual') this.physics.addObject(id, physicsManifestForUniformScale(record.manifest, record.transform.scale[0]), object);
        record.object = object; record.active = true; this.store.invalidate(id);
        this.partitionTracker?.track(id, record);
        this.entities?.setObject(id, object);
        if (record.dormantArticulation?.length) this.physics.restoreArticulationPose(id, record.dormantArticulation);
        this.restoreObjectState(id, record.state,{articulation:record.dormantArticulation});
        unmount(this.scene,old);
      } catch (error) {
        this.physics.removeObject(id); unmount(this.scene,object); hostFor(this).release(object);
        record.object = old; record.active = false;
        this.partitionTracker?.track(id, record);
        this.entities?.setObject(id, old); throw error;
      }
    }
    // Dynamic/kinematic bodies are synchronized by the query-time obstacle path.
    // A fixed body must invalidate on both activation and deactivation.
    this.navigation?.invalidateIfStatic(record,'entity-activation'); this.sceneGraph?.invalidate();
    this.entities?.setPhase(id,active ? 'active' : 'inactive');
    this.events.emit('object.activation', { id, active });
  }

  applyObjectTransform(id,{position=null,quaternion=null,rotationDegrees=null,scale=null}={}, {source='runtime',poseOnly=false,notify=true}={}) {
    assertWorldWritable(this);
    const record=this.store.get(id);
    const object=record.object;
    const pose=readTransform(record);
    const previous={
      position:pose.position,
      quaternion:pose.quaternion,
      scale:uniformScaleValue(pose.scale),
      physicsScale:Number.isFinite(record.physicsScale)?record.physicsScale:1
    };
    if (position!=null && (!Array.isArray(position) || position.length!==3 || !position.every(Number.isFinite))) {
      const error=new TypeError('Object position requires finite vec3'); error.code='OBJECT_POSITION_INVALID'; throw error;
    }
    const nextPosition=position==null?previous.position:[...position];
    if (quaternion!=null && (!Array.isArray(quaternion) || quaternion.length!==4 || !quaternion.every(Number.isFinite))) {
      const error=new TypeError('Object quaternion requires finite vec4'); error.code='OBJECT_ROTATION_INVALID'; throw error;
    }
    let nextQuaternion=quaternion==null?[...previous.quaternion]:[...quaternion];
    if (rotationDegrees!=null) {
      if (!Array.isArray(rotationDegrees) || rotationDegrees.length!==3 || !rotationDegrees.every(Number.isFinite)) {
        const error=new TypeError('Object rotation requires finite degree vec3'); error.code='OBJECT_ROTATION_INVALID'; throw error;
      }
      nextQuaternion=hostFor(this).rotation(rotationDegrees);
    }
    const nextScale=scale==null?previous.scale:uniformScaleValue(scale);
    if (!poseOnly) this.thermal?.assertScale?.(id,nextScale);
    const scaleChanged=record.manifest.capabilityLevel !== 'visual' && !scalesEqual(nextScale,previous.physicsScale);
    if (poseOnly && (scaleChanged || scale !== null || !localPoseOf(object).scale.every(s=>s===nextScale))) {
      throw Object.assign(new Error('Pose transaction cannot change object scale'),{code:'TRANSACTION_SCALE_UNSUPPORTED'});
    }
    if (scaleChanged && record.state?.heldBy) {
      const error=new Error(`Cannot scale held object: ${id}`); error.code='OBJECT_SCALE_HELD_UNSUPPORTED'; throw error;
    }
    const nextPhysicsManifest=scaleChanged?physicsManifestForUniformScale(record.manifest,nextScale):null;
    const previousPhysicsManifest=scaleChanged?physicsManifestForUniformScale(record.manifest,previous.physicsScale):null;

    writeLocalPose(object,{position:nextPosition,quaternion:!poseOnly||quaternion!==null?normalizeVector(nextQuaternion):undefined,scale:Array(3).fill(nextScale)});
    try {
      if (record.active === false) { if (!poseOnly) record.physicsScale = nextScale; }
      else if (scaleChanged) {
        this.physics.removeObject(id);
        this.physics.addObject(id,nextPhysicsManifest,object);
        if(record.state?.physicsFrozen===true)this.physics.setFrozen(id,true);
        record.physicsScale=nextScale;
      } else this.physics.syncTransform(id,object);
    } catch (error) {
      writeLocalPose(object,{position:previous.position,quaternion:previous.quaternion,scale:Array(3).fill(previous.scale)});
      if (scaleChanged) {
        try { this.physics.removeObject(id); } catch {}
        this.physics.addObject(id,previousPhysicsManifest,object);
        if(record.state?.physicsFrozen===true)this.physics.setFrozen(id,true);
        record.physicsScale=previous.physicsScale;
      } else this.physics.syncTransform(id,object);
      throw error;
    }
    syncRecord(record,object);
    if (!poseOnly) this.thermal?.setScale?.(id,nextScale);
    if (!poseOnly || notify) this.invalidateNavigationForObject(id,'object.transformed');
    this.sceneGraph?.invalidate?.(id);
    if (notify) this.events.emit('object.transformed',{
      id,source,position:[...nextPosition],quaternion:[...nextQuaternion],scale:nextScale,physicsRebuilt:scaleChanged
    });
    return {status:'object-transformed',id,position:[...nextPosition],quaternion:poseOnly ? localPoseOf(object).quaternion : [...nextQuaternion],scale:nextScale,physicsRebuilt:scaleChanged};
  }

  snapshot() {
    const scene = this.serialize({ name: 'History Snapshot', includeRelations: false, nativeIdentity:true });
    delete scene.metadata.savedAt;
    return scene;
  }

  ownsWorldSwitch(token) {
    return token!=null && switchOwners.get(this)===token && this.mutationOwner==='world:switch';
  }

  async withWorldSwitch(operation) {
    return this.exclusiveMutation('world:switch',async()=>{
      const token={};
      switchOwners.set(this,token);
      try { return await operation(token); }
      finally { switchOwners.delete(this); }
    });
  }

  async withEditBatch(operation) {
    beginWorldWrite(this,'scene:batch');
    const batch = {};
    batchOwners.set(this,batch);
    try {
      const result = await operation(batch);
      assertWorldLive(this);
      return result;
    } finally {
      batchOwners.delete(this);
      endWorldWrite(this,!this.disposed && !this.faultCode);
    }
  }

  freezeWrites() {
    beginWorldWrite(this,'project:switch');
    this.writesFrozen = true;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.writesFrozen = false;
      endWorldWrite(this,false);
    };
  }

  async exclusiveMutation(label, operation, batch) {
    beginWorldWrite(this, label, 0, batch);
    let committed = false;
    try {
      const result = await operation();
      assertWorldLive(this);
      committed = mutationResultCommitted(result);
      return result;
    } finally { endWorldWrite(this, committed, batch); }
  }

  async mutate(label, operation, meta = {}, { batch = null, onSnapshot = null, transformOnly = false } = {}) {
    beginWorldWrite(this, label, meta.ruleCascadeDepth, batch);
    let committed = false;
    try {
      const authorityBefore = captureWorldAuthority(this);
      const before = this.snapshot();
      const physicsBefore = this.physics?.captureState?.();
      if (!this.history.begin(label, before, physicsBefore)) {
        const error = new Error('World history transaction unavailable');
        error.code = 'WORLD_MUTATION_BUSY';
        throw error;
      }
      let rollingBack = false;
      try {
        let result;
        await this.sceneGraph.batch(async () => {
          result = await operation();
          assertWorldLive(this);
          if (mutationResultCommitted(result) && !transformOnly) this.sceneGraph.changed();
        });
        assertWorldLive(this);
        if (!mutationResultCommitted(result)) {
          this.history.cancel();
          rollingBack = true;
          await rollbackMutation(this, before, authorityBefore, physicsBefore);
          return result;
        }
        const after = this.snapshot();
        this.history.commit(after, meta, this.physics?.captureState?.());
        committed = true;
        // Cache updates are advisory. Once committed, a cache callback error
        // must never invoke rollback against an already recorded history entry.
        try { onSnapshot?.(after); }
        catch { /* The next mutation will take a fresh snapshot. */ }
        return result;
      } catch (error) {
        this.history.cancel();
        // Disposal owns teardown; never reconstruct a released world during rollback.
        if (this.disposed || this.faultCode) throw error;
        try {
          if (rollingBack) throw error;
          await rollbackMutation(this, before, authorityBefore, physicsBefore);
        } catch (rollbackError) {
          if (this.disposed) throw error;
          const failure = new AggregateError([error, rollbackError],
            `World mutation rollback failed: ${label}`, { cause:error });
          failure.code = 'WORLD_MUTATION_ROLLBACK_FAILED';
          quarantineWorld(this, failure.code);
          failure.rollbackError = rollbackError;
          throw failure;
        }
        throw error;
      }
    } finally { endWorldWrite(this, committed, batch); }
  }

  beginMutation(label) {
    if (this.history?.suspended || this.history?.pending || this.mutationOwner) return false;
    beginWorldWrite(this, 'editor');
    try {
      if (this.history.begin(label, this.snapshot(), this.physics?.captureState?.())) return true;
      endWorldWrite(this, false);
      return false;
    } catch (error) {
      endWorldWrite(this, false);
      throw error;
    }
  }

  cancelEditorMutation() {
    if (this.mutationOwner !== 'editor') return false;
    this.history.cancel();
    endWorldWrite(this, false);
    return true;
  }

  commitMutation(meta = {}) {
    assertWorldWritable(this);
    if (this.history?.suspended || (this.mutationOwner && this.mutationOwner !== 'editor')) return false;
    let committed = false;
    try {
      this.sceneGraph?.changed();
      if (meta.id) this.invalidateNavigationForObject(meta.id, 'editor.transform');
      const recorded = this.history.commit(this.snapshot(), meta, this.physics?.captureState?.());
      committed = true;
      return recorded;
    } finally {
      if (!committed) this.history.cancel();
      if (this.mutationOwner === 'editor') endWorldWrite(this, committed);
    }
  }

  async clearObjects({silent=false}={}) {
    assertWorldWritable(this);
    const ids = this.store.list().map(([id]) => id);
    this.commerce=null; // Whole-world clear resets commerce; restore reinstalls the snapshot.
    await this.sceneGraph.batch(async () => {
      for (const id of ids) this.remove(id,{silent});
      this.sceneGraph.changed();
    });
    assertWorldLive(this);
    this.timeline.reset();
    if(!silent) this.events.emit('scene.cleared', { count: ids.length });
  }

  serialize(options) { return this.serializer.serialize(this, options); }
  async installWorld({ snapshot, assetModule, environment, signal, releaseAssets }) {
    const checkCommit = () => {
      assertWorldLive(this);
      if (signal?.aborted) throw Object.assign(new Error('WORLD_CANCELLED'), {code:'WORLD_CANCELLED'});
    };
    checkCommit();
    this.serializer.validate(snapshot,this);
    validateWorldEnvironment(this.sceneHost,environment);
    assertEnvironmentProviderSnapshot(environment,snapshot.metadata);
    return this.exclusiveMutation('world:commit', async () => {
      checkCommit();
      const previous = this.snapshot(), oldAssets = this.assetModule, oldEnvironment = this.environment;
      const oldReleaseAssets = this.releaseImportedAssets;
      if(previous.nativePhysics&&(environment.id!==oldEnvironment.id||!sameEnvironmentProvider(environmentProviderOf(environment),environmentProviderOf(oldEnvironment))))throw Object.assign(new Error('NATIVE_PHYSICS_ENVIRONMENT_MISMATCH'),{code:'NATIVE_PHYSICS_ENVIRONMENT_MISMATCH'});
      if(previous.nativePhysics&&!snapshot.nativePhysics)snapshot={...snapshot,nativePhysics:previous.nativePhysics};
      if(snapshot.nativePhysics)prepareNativePhysics(this,snapshot.nativePhysics,snapshot.objects);
      const authority = captureWorldAuthority(this), physics = this.physics.captureState();
      const running = this.simulation.running;
      const releaseRetired = trackRetiredResources(this);
      this.simulation.pause(); this.restoring = true; this.ruleRuntime.suspendEvents();
      try {
        await this.clearObjects({ silent: true });
        checkCommit();
        await this.replaceEnvironment(environment, { disposePrevious: false, notify:false });
        checkCommit();
        this.assetModule = assetModule;
        this.releaseImportedAssets = assetModule === oldAssets ? oldReleaseAssets : releaseAssets;
        await this.serializer.applyScene(this, snapshot, { signal });
        checkCommit();
        // Cancellation before this boundary rolls back. After it, the commit wins.
        this.history.clear();
        assertWorldLive(this);
      } catch (error) {
        if (this.disposed || this.faultCode) throw error;
        const failure = signal?.aborted && error?.code !== 'WORLD_CANCELLED'
          ? Object.assign(new Error('WORLD_CANCELLED', {cause:error}), {code:'WORLD_CANCELLED'}) : error;
        try {
          await this.clearObjects({ silent: true });
          assertWorldLive(this);
          this.assetModule = oldAssets;
          this.releaseImportedAssets = oldReleaseAssets;
          if (this.environment !== oldEnvironment) await this.replaceEnvironment(oldEnvironment, { disposePrevious: false, notify:false });
          assertWorldLive(this);
          await this.serializer.applyScene(this, previous);
          assertWorldLive(this);
          this.physics.restoreState(physics); restoreWorldAuthority(this, authority);
        } catch (rollbackError) {
          if (this.disposed) throw rollbackError;
          this.quarantine('WORLD_COMMIT_ROLLBACK_FAILED');
          throw Object.assign(new AggregateError([failure, rollbackError], 'World commit rollback failed', {cause:failure}), { code: 'WORLD_COMMIT_ROLLBACK_FAILED' });
        }
        throw failure;
      } finally {
        releaseRetired();
        this.restoring = false;
        this.ruleRuntime.resumeEvents();
        if (running && !this.disposed && !this.faultCode) this.simulation.play();
      }
      assertWorldLive(this);
      advanceWorldRevision(this);
      if(oldEnvironment!==environment) {
        this.events.emit('environment.replaced',{id:environment.id,previousId:oldEnvironment?.id,reason:'environment-replaced'},{isolateListeners:true});
      }
      this.events.emit('world.committed', { entities: this.store.size },{isolateListeners:true});
    });
  }
  async restore(scene) {
    return this.exclusiveMutation('scene:restore', async () => {
      const result = await this.restoreSnapshot(scene);
      advanceWorldRevision(this);
      return result;
    });
  }

  // Trusted rollback/history primitive. External imports must use restore().
  async restoreSnapshot(scene, physics) {
    assertWorldWritable(this);
    if (!this.mutationOwner) return this.restore(scene);
    if (this.restoring) {
      const error = new Error('World restore already in progress');
      error.code = 'WORLD_MUTATION_BUSY';
      throw error;
    }
    const wasRunning = this.simulation?.running;
    this.restoring = true;
    this.simulation?.pause();
    this.ruleRuntime?.suspendEvents();
    try {
      const restored = await this.serializer.restore(this, scene, physics);
      assertWorldLive(this);
      return restored;
    }
    finally {
      this.restoring = false;
      this.ruleRuntime?.resumeEvents();
      if (wasRunning && !this.disposed && !this.faultCode) this.simulation.play();
    }
  }

  loadRuleGraph(graph) { assertWorldWritable(this); return this.ruleRuntime.load(graph); }

  applyStateTransition(id, stateKey, value, meta = {}) {
    assertWorldWritable(this);
    const record=this.store.get(id);
    if(!record) { const error=new Error(`State target not found: ${id}`); error.code='STATE_TARGET_NOT_FOUND'; throw error; }
    const key=String(stateKey||'').trim();
    if(!key || key.includes('.') || key.startsWith('__')) { const error=new Error('Invalid state key'); error.code='STATE_KEY_INVALID'; throw error; }
    if(value!==null && !['string','number','boolean'].includes(typeof value)) { const error=new TypeError('State value must be a JSON scalar'); error.code='STATE_VALUE_INVALID'; throw error; }
    record.state ||= {};
    if (Object.is(record.state[key], value)) {
      return {status:'state-transition-applied',targetId:id,stateKey:key,value,changed:false};
    }
    record.state[key]=value;
    this.sceneGraph?.changed();
    this.events.emit('world.state-transition',{id,stateKey:key,value,meta});
    return {status:'state-transition-applied',targetId:id,stateKey:key,value};
  }

  restoreObjectState(id, state = {}, {articulation=[]} = {}) {
    assertWorldWritable(this);
    const record = this.store.get(id);
    record.state=structuredClone(state);
    this.store.invalidate?.(id);
    const entity=this.entities?.get(id);
    if (entity) entity.state=record.state;
    if (record.active === false) return;
    if(state.physicsFrozen===true)this.physics.setFrozen(id,true);
    if (record.state.navigation?.status === 'moving') record.state.navigation.status = 'interrupted';
    const pending = Object.keys(state.partTargets || {}).length>0;
    const articulationTargets = pending ? state.partTargets : (state.parts || {});
    // A captured solver pose already contains the actual part pose and motor
    // target. Completed state.parts is history, not another pending action.
    // Legacy pose-less states and explicit in-flight targets retain their
    // original restoration behavior; no new verified receipt is inferred.
    const captured=new Set((articulation??[]).map(pose=>pose.partName));
    for (const [partName, action] of Object.entries(articulationTargets)) {
      if (!pending && captured.has(partName)) continue;
      if (record.manifest.actions.includes(action)) this.interactions.setArticulationAction(id, action, { partName });
    }
    // 兼容 1.1.8 以前的 cabinet 状态，但已有对应部件的实际存档不重发。
    const doorAction=state.door==='open'?'open':state.door==='closed'?'close':null;
    if(doorAction){
      const parts=Object.entries(record.manifest.parts||{}).filter(([,part])=>part.actions?.includes(doorAction));
      if(parts.length!==1||!captured.has(parts[0][0]))this.interactions.setArticulationAction(id,doorAction);
    }
  }

  remove(id,{silent=false,replacing=false}={}) {
    assertWorldWritable(this);
    assertCommerceEntityRemovable(this,id);
    const record = this.store.get(id);
    this.npcs?.forget(id);
    this.agents?.releaseAgent(id);this.agents?.releaseTarget(id);
    this.timeline?.keyframes.removeTarget(id);
    this.events.emit('object.removing', { id });
    this.locomotion?.cancel(id, 'OBJECT_REMOVED');
    this.interactions?.beforeRemove(id,{silent});
    this.invalidateNavigationForObject(id, 'object.removed');
    this.audio?.unregisterEmitter(id);
    this.thermal?.remove?.(id);
    this.physics.removeObject(id);
    unmount(this.scene,record.object);
    hostFor(this).release(record.object);
    this.store.delete(id);
    this.entities?.unregister(id, { reason:'object-removed' });
    clearInteractionEvidenceForTarget(this,id);
    this.sceneGraph?.removeObject(id); this.sceneGraph?.changed();
    if(!silent) this.events.emit('object.removed', { id, assetId: record.assetId, ...(replacing?{replacing:true}:{}) });
    return true;
  }

  async duplicate(id) {
    const record = this.store.get(id);
    const {position:[x,y,z],quaternion,scale} = readTransform(record);
    const duplicateId = `${record.assetId}_${crypto.randomUUID()}`;
    await this.spawn(record.assetId, {
      position:[x + 0.6,y,z + 0.6],
      quaternion, scale:uniformScaleValue(scale),
      id:duplicateId
    });
    this.events.emit('object.duplicated', { sourceId: id, id: duplicateId });
    return duplicateId;
  }

  activeEntityIds() {
    if (!this.partition) return null;
    this.partitionTracker ??= new PartitionTracker(this.store, this.partition);
    const firstPosition = this.partitionTracker.flush();
    const positionOf = id => {
      if (this.store.has(id)) return this.partitionTracker.position(id);
      // Host-owned components may be nested outside the runtime scene.
      const entity = id && this.entities?.get(id);
      if (entity?.source === 'native' && entity.object?.getWorldPosition)
        return hostFor(this).nativePosition(this.scene,entity.object);
    };
    const p = positionOf(this.partitionFocusId) ?? positionOf('agent_01') ?? firstPosition;
    this.partitionFocus = p;
    this.partitionStream?.update(this.partitionTracker.streamKeys(p, this.partitionRadius));
    if (!p) return null;
    const active = new Set(this.partition.updateActivation([p.x, p.y, p.z], this.partitionRadius).active);
    // Never suspend an accepted route while crossing a partition boundary.
    for (const requests of [this.locomotion?.tasks, this.locomotion?.pendingRoutes, this.npcs?.pending]) {
      if (requests) for (const id of requests.keys()) active.add(id);
    }
    return active;
  }

  stepSimulation(dt, { tick } = {}) {
    if (this.disposed || !this.ready || this.writesFrozen || switchOwners.has(this) || batchOwners.has(this) || this.restoring || this.faultCode) return false;
    this.environment?.step?.(dt,{physics:this.physics,navigation:this.navigation,tick});
    this.presentation?.cloudWeather?.advance(tick);
    this.affordances?.update(dt);
    const active = this.partition ? this.activeEntityIds() : null;
    this.residency?.update(this, active, this.partitionFocus);
    this.npcs?.update(active, tick);
    this.locomotion?.update(dt);
    const changed = active ? this.physics.step(dt, this.store, active) : this.physics.step(dt, this.store);
    if (changed) this.sceneGraph.invalidate();
    this.animations?.update(dt, active, this.crowd?.strides);
    this.thermal?.step?.(dt);
    this.interactions?.update(dt);
  }
  dispose() {
    if (this.disposed) return;
    this.disposed=true;
    this.ready=false;
    this.simulation?.pause();
    if(this.initializing)return;
    const errors=this.releaseResources();
    if(errors.length)throw Object.assign(new AggregateError(errors,'World runtime disposal failed'),{code:'WORLD_DISPOSAL_FAILED'});
  }
  releaseResources() {
    const errors=this.disposalErrors??=[];
    const release=fn=>{try{fn();}catch(error){errors.push(error);}};
    this.ready=false;
    release(()=>this.simulation?.pause());
    release(()=>this.residency?.dispose());
    for (const view of this.store.views ?? []) release(()=>view.dispose());
    release(()=>this.crowd?.dispose());
    release(()=>this.partitionStream?.dispose());
    release(()=>this.partitionTracker?.dispose());
    release(()=>this.npcs?.clear());
    release(()=>this.npcs?.reset());
    release(()=>this.agents?.clear());
    release(()=>this.events?.emit?.('world.disposing',{}, {isolateListeners:true}));
    release(()=>this.timeline?.reset());
    release(()=>this.audio?.dispose());
    release(()=>this.projectCapabilities?.dispose());
    release(()=>this.thermal?.clear?.());
    release(()=>this.ruleRuntime?.stop());
    release(()=>this.history?.dispose?.());
    release(()=>this.affordances?.cancel('RUNTIME_DISPOSED'));
    release(()=>this.interactions?.cancelPending('RUNTIME_DISPOSED'));
    release(()=>this.locomotion?.cancelAll());
    this.locomotion=null;
    for (const [id, record] of this.store.list()) {
      release(()=>this.physics.removeObject(id));
      release(()=>unmount(this.scene,record.object));
      release(()=>hostFor(this).release(record.object));
      release(()=>this.store.delete(id));
      release(()=>this.entities?.unregister(id,{reason:'runtime-disposed'}));
    }
    release(()=>this.sceneGraph?.reset());
    release(()=>this.animations?.dispose());
    release(()=>releaseWorldEnvironment(this.environment));
    this.environment=null;
    const releaseAssets = this.releaseImportedAssets;
    this.releaseImportedAssets = null;
    release(()=>releaseAssets?.());
    release(()=>this.presentation?.dispose());
    release(()=>hostFor(this).release(this.scene));
    release(()=>this.navigation?.dispose());
    this.navigation=null;
    release(()=>this.physics.dispose());
    release(()=>this.rendering?.dispose?.());
    this.rendering=null;
    release(()=>this.events.clear());
    return errors;
  }
}
