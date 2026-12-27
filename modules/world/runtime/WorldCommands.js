import { readTransform } from './ObjectTransform.js';
import { assetAdmission } from '../../asset/model/admission.js';
import { physicsManifestForUniformScale } from './ObjectTransform.js';
import { samePhysicalGeometry } from './WorldCollisionSignature.js';

const round3 = (value) => Number(value.toFixed(3));
const vec3Round = (value) => Array.isArray(value) ? value.map(round3) : value;
const yawFromQuat = ([x, y, z, w]) => Math.atan2(2 * (w * y + x * z), 1 - 2 * (y * y + z * z));

export class WorldCommands {
  constructor(runtime) {
    if (!runtime) throw new TypeError('WorldCommands requires a WorldRuntime');
    this.runtime = runtime;
  }

  assertReady(command, batch) {
    this.runtime.assertWritable?.(batch);
    if (this.runtime.ready !== false) return;
    const assembled = this.runtime.sceneGraph
      && this.runtime.history
      && this.runtime.navigation
      && this.runtime.locomotion
      && this.runtime.interactions;
    if (assembled) return;
    const error = new Error(`World command requires an initialized WorldRuntime: ${command}`);
    error.code = 'WORLD_COMMAND_NOT_READY';
    error.command = command;
    throw error;
  }

  async spawn(assetId, options = {}) {
    this.assertReady('spawn');
    const admission = assetAdmission(this.runtime.assetModule.getManifest(assetId));
    if (admission.status === 'rejected') {
      return { status:'asset-rejected', assetId, admission };
    }
    const id = await this.runtime.spawn(assetId, options);
    return admission.status === 'ready'
      ? id
      : { status:'asset-provisional', id, assetId, admission };
  }

  async replaceAsset(id, assetId, batch = null) {
    this.assertReady('replaceAsset', batch);
    const record=this.runtime.store.get(id);
    if(record.state?.heldBy)throw Object.assign(new Error('Put down the object before upgrading its asset'),{code:'ASSET_INSTANCE_HELD'});
    if(record.manifest.type==='agent')throw Object.assign(new Error('Agent embodiment upgrades are not supported'),{code:'ASSET_UPGRADE_AGENT_UNSUPPORTED'});
    const manifest=this.runtime.assetModule.getManifest(assetId);
    if(assetAdmission(manifest).status!=='ready')throw Object.assign(new Error('Asset is not ready'),{code:'ASSET_NOT_READY'});
    const {position,quaternion,scale}=readTransform(record);
    const pose={id,position,quaternion,scale:scale[0]};
    const previousAssetId=record.assetId;
    return this.runtime.mutate('asset:replace',async()=>{
      // An identical collider/joint layout preserves legitimate resting contacts; new physics is still registered.
      const sameCollision=samePhysicalGeometry(manifest,record.manifest);
      const check=sameCollision || manifest.capabilityLevel==='visual'?{checked:true,clear:true}:this.runtime.physics.checkManifestPose(physicsManifestForUniformScale(manifest,pose.scale),pose.position,{quaternion:pose.quaternion,excludeIds:[id]});
      if(!check.checked||!check.clear)throw Object.assign(new Error('New asset does not fit at the current pose'),{code:'ASSET_UPGRADE_PLACEMENT_BLOCKED'});
      this.remove(id,{replacing:true});await this.spawn(assetId,pose);
      const navigation=await this.runtime.navigation.ensureCurrent();
      if(!navigation.success || (manifest.capabilityLevel!=='visual' && !this.runtime.physics.getPosition(id)))throw Object.assign(new Error('New entity failed runtime registration'),{code:'ASSET_UPGRADE_FAILED'});
      return {status:'asset-instance-updated',id,assetId,previousAssetId,stateReset:true};
    }, {}, {batch});
  }

  transform(id, transform = {}, options = {}) {
    this.assertReady('transform');
    if (this.runtime.store.get(id).state?.heldBy || this.runtime.interactions?.isHeld?.(id) || this.runtime.interactions?.carry?.agentHeld?.has(id)) throw Object.assign(new Error('Put down the object before editing'), { code: 'OBJECT_HELD' });
    return this.runtime.applyObjectTransform(id, transform, options);
  }

  beginTransform(id) {
    this.assertReady('beginTransform');
    if (this.runtime.store.get(id).state?.heldBy || this.runtime.interactions?.isHeld?.(id) || this.runtime.interactions?.carry?.agentHeld?.has(id)) throw Object.assign(new Error('Put down the object before editing'), { code: 'OBJECT_HELD' });
    return this.runtime.physics.beginTransform(id);
  }

  endTransform(id) {
    this.assertReady('endTransform');
    return this.runtime.physics.endTransform(id);
  }

  setHumanViewPose(pose) {
    this.assertReady('setHumanViewPose');
    return this.runtime.interactions.setHumanViewPose(pose);
  }

  async duplicate(id) {
    this.assertReady('duplicate');
    const source = this.runtime.store.get(id);
    const assetId = source.assetId;
    const admission = assetAdmission(this.runtime.assetModule.getManifest(assetId));
    if (admission.status === 'rejected') {
      return { status:'asset-rejected', assetId, sourceId:id, admission };
    }
    const duplicateId = await this.runtime.duplicate(id);
    return admission.status === 'ready'
      ? duplicateId
      : { status:'asset-provisional', id:duplicateId, assetId, sourceId:id, admission };
  }

  remove(id, options = {}) {
    this.assertReady('remove');
    if (this.runtime.store.get(id).state?.heldBy || this.runtime.interactions?.isHeld?.(id) || this.runtime.interactions?.carry?.agentHeld?.has(id)) throw Object.assign(new Error('Put down the object before editing'), { code: 'OBJECT_HELD' });
    return this.runtime.remove(id, options);
  }

  traversePortal(actorId,portalId,options={}){
    this.assertReady('traversePortal');
    return this.runtime.mutate('portal:traverse',()=>this.runtime.portals.traverse(actorId,portalId,options),{actorId,portalId});
  }

  navigate(id, end, options = {}) {
    this.assertReady('navigate');
    return this.runtime.locomotion.navigate(id, end, options);
  }

  async moveForward(id, { distance = 0.8, speed } = {}) {
    this.assertReady('moveForward');
    if (!this.runtime.store?.has?.(id)) {
      const error = new Error(`Object not found: ${id}`);
      error.code = 'OBJECT_NOT_FOUND';
      throw error;
    }
    if (!Number.isFinite(distance) || distance <= 0 || distance > 4) {
      const error = new Error('moveForward distance must be within (0, 4]');
      error.code = 'MOVE_FORWARD_DISTANCE_INVALID';
      throw error;
    }
    const record = this.runtime.store.get(id);
    if (record.manifest?.type !== 'agent' || !record.manifest.actions?.includes('navigate')) {
      const error = new Error(`Object is not a navigable agent: ${id}`);
      error.code = 'NOT_NAVIGABLE_AGENT';
      throw error;
    }
    if (record.manifest.physics?.body !== 'kinematic') {
      const error = new Error(`Navigable agent must use a kinematic body: ${id}`);
      error.code = 'NAVIGABLE_BODY_INVALID';
      throw error;
    }
    const start = this.runtime.physics?.getPosition?.(id);
    if (!start) {
      const error = new Error(`Physics body not available: ${id}`);
      error.code = 'PHYSICS_BODY_UNAVAILABLE';
      throw error;
    }
    const rotation = this.runtime.physics?.getRotation?.(id);
    if (!Array.isArray(rotation) || rotation.length !== 4 || !rotation.every(Number.isFinite)) {
      const error = new Error(`Agent rotation unavailable: ${id}`);
      error.code = 'AGENT_ROTATION_UNAVAILABLE';
      throw error;
    }
    const yaw = yawFromQuat(rotation);
    // 与 LocomotionSystem.steer 的 character facing 一致：[-sin(yaw), 0, -cos(yaw)]
    const forward = [-Math.sin(yaw), 0, -Math.cos(yaw)];
    const end = [
      start[0] + forward[0] * distance,
      start[1],
      start[2] + forward[2] * distance
    ];
    const result = await this.runtime.locomotion.navigate(id, end, { speed });
    const position = Array.isArray(result?.position) ? result.position : null;
    const moved = position
      ? Math.hypot(position[0] - start[0], position[2] - start[2])
      : 0; // No measured pose: do not invent displacement from the requested distance.
    const base = {
      ...result,
      skill: 'moveForward',
      start: vec3Round(start),
      end: vec3Round(end),
      distance,
      yaw: round3(yaw),
      forward: vec3Round(forward),
      moved: round3(moved)
    };
    if (result?.status === 'arrived' && moved < Math.max(0.05, distance * 0.35)) {
      return {
        ...base,
        status: 'blocked',
        reason: 'INSUFFICIENT_FORWARD_DISPLACEMENT'
      };
    }
    return base;
  }

  activateEnvironmentInteraction(interactionId, { actorId = null, requireReach = true } = {}) {
    this.assertReady('activateEnvironmentInteraction');
    const runtime = this.runtime;
    const interactions = runtime.environment?.interactions || [];
    const item = interactions.find((entry) => entry.id === interactionId);
    if (!item) {
      return { status:'interaction-not-found', interactionId, environmentId:runtime.environment?.id || null };
    }
    if (typeof item.activate !== 'function') {
      return { status:'interaction-not-executable', interactionId, label:item.label || null };
    }

    const position = (() => {
      const object = item.object;
      if (!object) return null;
      if (object.isObject3D) {
        object.updateWorldMatrix?.(true, false);
        const elements = object.matrixWorld?.elements;
        if (elements) return [elements[12], elements[13], elements[14]];
      }
      return null;
    })();

    // Formally declared actions use the contract's own reach and postcondition checks.
    // Native object pivots are not authoritative interaction target positions.
    if (item.contractId) {
      const contract = runtime.affordances?.get?.(item.contractId);
      if (contract) {
        const state = contract.read?.() || {};
        let action = null;
        if (contract.kind === 'book') action = state.out ? 'return' : 'pull_out';
        else if (contract.kind === 'switch') action = state.on ? 'turn_off' : 'turn_on';
        else if (state.requestedOpen === true || state.out === true) action = 'close';
        else if (state.requestedOpen === false || state.out === false) action = 'open';
        if (action && contract.actions?.includes(action)) {
          const response = runtime.affordances.execute({ targetId:item.contractId, action, actorId }, {});
          const withNativeId = value => value?.status === 'world-action-blocked'
            ? { ...value, interactionId } : value;
          return response?.then ? response.then(withNativeId) : withNativeId(response);
        }
      }
    }

    if (requireReach && actorId) {
      const feet = runtime.physics?.getPosition?.(actorId);
      if (!feet) {
        return { status:'world-action-blocked', interactionId, reason:'ACTOR_PHYSICS_UNAVAILABLE', actorId };
      }
      if (!position) {
        return { status:'world-action-blocked', interactionId, reason:'INTERACTION_POSITION_UNAVAILABLE', actorId };
      }
      const distance = Math.hypot(position[0]-feet[0], position[1]-feet[1], position[2]-feet[2]);
      if (distance > 1.5) {
        return {
          status:'world-action-blocked', interactionId, reason:'OUT_OF_REACH',
          actorId, distance:round3(distance), maxDistance:1.5, position:vec3Round(position)
        };
      }
      if (runtime.physics?.hasCapability?.('scene-query') && runtime.physics.raycast) {
        const origin = [feet[0], feet[1] + 1.2, feet[2]];
        const hit = runtime.physics.raycast(origin, position, { excludeId: actorId });
        if (hit && hit.distance < distance - 0.12) {
          return {
            status:'world-action-blocked', interactionId, reason:'OCCLUDED',
            actorId, blocker:hit.provenance || { id:hit.id }, distance:round3(distance)
          };
        }
      }
    }

    item.activate();
    return {
      status:'environment-interaction-activated',
      interactionId,
      label:item.label || null,
      contractId:item.contractId || null,
      environmentId:runtime.environment?.id || null,
      position:vec3Round(position),
      via:'native-activate',
      provisional:true,
      verification:'native-provisional',
      evidenceKind:'animated-transform',
      physicsVerified:false,
      note:'Native Three.js scene interaction; not force-verified articulated asset physics.'
    };
  }

  async resolveEnvironmentApproach(target, start, { radii = [0.9, 1.2, 1.5, 1.8], samples = 16, maxSnapDistance = 0.75 } = {}) {
    const runtime = this.runtime;
    const navigation = runtime.navigation;
    if (!navigation?.findPath || !Array.isArray(target) || !Array.isArray(start)) {
      return { reachable:false, reason:'NAVIGATION_UNAVAILABLE', candidates:0 };
    }
    // 整圈采样，不按 agent 距离排序：门关着时「朝 agent」可能是屋内侧，会系统性打偏。
    const candidates = [];
    for (const radius of radii) {
      for (let i = 0; i < samples; i += 1) {
        const angle = (i / samples) * Math.PI * 2;
        candidates.push([target[0] + Math.sin(angle)*radius, target[1], target[2] + Math.cos(angle)*radius]);
      }
      // 明确加轴向外点（门通常有一侧是可站立室外）
      candidates.push([target[0] + radius, target[1], target[2]]);
      candidates.push([target[0] - radius, target[1], target[2]]);
      candidates.push([target[0], target[1], target[2] + radius]);
      candidates.push([target[0], target[1], target[2] - radius]);
    }
    const tried = [];
    const budget = Math.min(candidates.length, 28);
    for (let index = 0; index < budget; index += 1) {
      const end = candidates[index];
      const route = await navigation.findPath(start, end, { maxSnapDistance, endTolerance: 0.6 });
      tried.push({ end: vec3Round(end), reachable: route?.reachable === true, reason: route?.reason || null, cost: route?.cost ?? null });
      if (route?.reachable) {
        return { reachable:true, end, route, tried, candidates:candidates.length };
      }
    }
    return { reachable:false, reason:'NO_APPROACH_POSE', tried, candidates:candidates.length };
  }

  async findEnvironmentInteractApproach(interactionId, { actorId = null } = {}) {
    this.assertReady('findEnvironmentInteractApproach');
    const runtime = this.runtime;
    const item = (runtime.environment?.interactions || []).find((entry) => entry.id === interactionId);
    if (!item) return { status:'interaction-not-found', interactionId };
    const target = (() => {
      const object = item.object;
      if (!object?.isObject3D) return null;
      object.updateWorldMatrix?.(true, false);
      const elements = object.matrixWorld?.elements;
      return elements ? [elements[12], elements[13], elements[14]] : null;
    })();
    if (!target) return { status:'interaction-position-unavailable', interactionId };
    const start = actorId ? runtime.physics?.getPosition?.(actorId) : null;
    if (!start) return { status:'actor-required-or-unavailable', interactionId, actorId };
    const approach = await this.resolveEnvironmentApproach(target, start);
    return {
      status: approach.reachable ? 'approach-ready' : 'approach-unreachable',
      interactionId,
      label:item.label || null,
      contractId:item.contractId || null,
      actorId,
      start:vec3Round(start),
      target:vec3Round(target),
      approach: approach.reachable ? vec3Round(approach.end) : null,
      distance: round3(Math.hypot(target[0]-start[0], target[1]-start[1], target[2]-start[2])),
      reason: approach.reachable ? null : (approach.reason || 'NO_APPROACH_POSE'),
      tried: approach.tried || []
    };
  }

  async approachAndActivateEnvironmentInteract(interactionId, { actorId = null, speed } = {}) {
    this.assertReady('approachAndActivateEnvironmentInteract');
    const runtime = this.runtime;
    const skill = 'approachAndActivateEnvironmentInteract';
    const item = (runtime.environment?.interactions || []).find((entry) => entry.id === interactionId);
    if (!item) {
      return { status:'interaction-not-found', skill, interactionId, environmentId:runtime.environment?.id || null };
    }
    if (typeof item.activate !== 'function') {
      return { status:'interaction-not-executable', skill, interactionId, label:item.label || null };
    }
    if (!actorId) {
      return { status:'actor-required', skill, interactionId };
    }
    const start = runtime.physics?.getPosition?.(actorId);
    if (!start) {
      return { status:'world-action-blocked', skill, interactionId, reason:'ACTOR_PHYSICS_UNAVAILABLE', actorId };
    }
    const target = (() => {
      const object = item.object;
      if (!object?.isObject3D) return null;
      object.updateWorldMatrix?.(true, false);
      const elements = object.matrixWorld?.elements;
      return elements ? [elements[12], elements[13], elements[14]] : null;
    })();
    if (!target) {
      return { status:'world-action-blocked', skill, interactionId, reason:'INTERACTION_POSITION_UNAVAILABLE', actorId };
    }
    const distanceToTarget = Math.hypot(target[0]-start[0], target[1]-start[1], target[2]-start[2]);
    if (distanceToTarget <= 1.5) {
      const activation = await this.activateEnvironmentInteraction(interactionId, { actorId });
      runtime.navigation?.invalidate?.('environment-interaction-activated');
      const navigationBuild = runtime.navigation?.ensureBuilt ? await runtime.navigation.ensureBuilt() : null;
      return {
        ...activation,
        skill, phase:'activated', start:vec3Round(start), target:vec3Round(target),
        distance:round3(distanceToTarget), navigated:false,
        navigationInvalidated:true,
        navigationBuild: navigationBuild ? { success:navigationBuild.success === true, buildVersion:navigationBuild.buildVersion ?? null, code:navigationBuild.code || null } : null,
        nextStepHint:item.contractId
          ? 'NavMesh rebuilt after door/path change; call navigateTo/findPath on a fresh planning round before entering or climbing.'
          : 'Native activation does not rebuild NavMesh by itself.'
      };
    }
    const approach = await this.resolveEnvironmentApproach(target, start);
    if (!approach.reachable) {
      return {
        status:'unreachable',
        skill,
        interactionId,
        label:item.label || null,
        actorId,
        start:vec3Round(start),
        target:vec3Round(target),
        distance:round3(distanceToTarget),
        reason:approach.reason || 'NO_PATH_TO_ENVIRONMENT_INTERACTION',
        tried:approach.tried || []
      };
    }
    const end = approach.end;
    const navResult = await runtime.locomotion.navigate(actorId, end, { speed });
    if (navResult?.status !== 'arrived') {
      return {
        ...navResult,
        skill,
        phase:'approach',
        interactionId,
        label:item.label || null,
        target:vec3Round(target),
        approach:vec3Round(end)
      };
    }
    const activation = await this.activateEnvironmentInteraction(interactionId, { actorId });
    runtime.navigation?.invalidate?.('environment-interaction-activated');
    // 门/路径类原生交互后立刻重建 NavMesh，避免下一轮 navigateTo 仍打在关门烘焙结果上。
    const navigationBuild = runtime.navigation?.ensureBuilt ? await runtime.navigation.ensureBuilt() : null;
    return {
      ...activation,
      skill,
      phase:'activated',
      start:vec3Round(start),
      approach:vec3Round(end),
      target:vec3Round(target),
      navigated:true,
      navigationInvalidated:true,
      navigationBuild: navigationBuild ? { success:navigationBuild.success === true, buildVersion:navigationBuild.buildVersion ?? null, code:navigationBuild.code || null } : null,
      nextStepHint:item.contractId
        ? 'NavMesh rebuilt after door/path change; fresh replan then navigateTo/findPath before entering or going upstairs.'
        : 'Native activation does not rebuild NavMesh by itself.'
    };
  }

  pickup(id) {
    this.assertReady('pickup');
    return this.runtime.interactions.pickup(id);
  }

  drop(id) {
    this.assertReady('drop');
    return this.runtime.interactions.drop(id);
  }

  place(id, targetId, options = {}) {
    this.assertReady('place');
    return this.runtime.interactions.place(id, targetId, options);
  }

  setArticulationAction(id, action, options = {}) {
    this.assertReady('setArticulationAction');
    return this.runtime.interactions.setArticulationAction(id, action, options);
  }

  carryTogether(options) {
    this.assertReady('carryTogether');
    return this.runtime.interactions.bodyController.carry(options);
  }

  approachAndInteract(actorId, targetId, action, options = {}) {
    this.assertReady('approachAndInteract');
    return this.runtime.interactions.approachAndInteract(actorId, targetId, action, options);
  }

  approachAndPickup(actorId, targetId, options = {}) {
    this.assertReady('approachAndPickup');
    return this.runtime.interactions.approachAndPickup(actorId, targetId, options);
  }

  approachAndPlace(actorId, supportId, options = {}) {
    this.assertReady('approachAndPlace');
    return this.runtime.interactions.approachAndPlace(actorId, supportId, options);
  }

  dropHeld(actorId) {
    this.assertReady('dropHeld');
    return this.runtime.interactions.dropHeld(actorId);
  }

  markRecoveryHeld(actorId, details) {
    this.assertReady('markRecoveryHeld');
    return this.runtime.interactions.markRecoveryHeld(actorId, details);
  }

  cleanupRecoveryBlocker(actorId, targetId, options = {}) {
    this.assertReady('cleanupRecoveryBlocker');
    return this.runtime.interactions.cleanupRecoveryBlocker(actorId, targetId, options);
  }

  applyStateTransition(id, stateKey, value, meta = {}) {
    this.assertReady('applyStateTransition');
    return this.runtime.applyStateTransition(id, stateKey, value, meta);
  }

  executeAffordance(args = {}, options = {}) {
    this.assertReady('executeAffordance');
    return options.approach ? this.runtime.affordances.approachAndExecute(args) : this.runtime.affordances.execute(args, options);
  }

  repair(report, options = {}) {
    this.assertReady('repair');
    return this.runtime.repair.repair(report, options);
  }

  syncAssetVerification(assetId, manifest) {
    let updated = 0;
    for (const record of this.runtime.store?.values?.() || []) {
      if (record.assetId !== assetId) continue;
      record.manifest.verification = structuredClone(manifest.verification || {});
      if (manifest.compiler?.quality && record.manifest.compiler) {
        record.manifest.compiler.quality = structuredClone(manifest.compiler.quality);
      }
      if (record.object?.userData?.manifest) {
        record.object.userData.manifest.verification = structuredClone(record.manifest.verification);
        if (record.manifest.compiler?.quality && record.object.userData.manifest.compiler) {
          record.object.userData.manifest.compiler.quality = structuredClone(record.manifest.compiler.quality);
        }
      }
      updated += 1;
    }
    return { status:'asset-verification-synced', assetId, instances:updated };
  }
}
