import {xyz} from '../spatial/SpatialValues.js';
import { physicsManifestForUniformScale, writeLocalPose,commitPose, addScaledVector, axisQuaternion, distanceVector, dotVector, inverseQuaternion, multiplyQuaternion, normalizeVector, quaternionAngle, subtractVector } from '../ObjectTransform.js';
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
import { Errors } from '../../errors.js';
import { compileInteractionContract } from '../interaction/InteractionContract.js';
import { ArticulationRuntime } from '../interaction/ArticulationRuntime.js';
import { SettleRuntime } from '../interaction/SettleRuntime.js';
import { InteractionApproach, DEFAULT_INTERACTION_DISTANCE, INTERACTION_APPROACH_MARGIN } from '../interaction/InteractionApproach.js';
import { CarryRuntime } from '../interaction/CarryRuntime.js';
import { sourceSupportEvidence } from '../NpcMissionCarry.js';
import { RecoveryRuntime } from '../interaction/RecoveryRuntime.js';
import { assetAdmission } from '../../../asset/model/admission.js';
import { inferCarryCapability, isCarryOperation } from '../interaction/CarryCapability.js';
import { nativePhysicalTarget,nativeSupportContacts } from '../interaction/NativePhysicalTarget.js';

import {BodyController,loadRatio} from './BodyController.js';

export { DEFAULT_INTERACTION_DISTANCE };
export class InteractionSystem {
  constructor({ store, entities=null, physics, spatial, navigation = null, locomotion = null, events, onObjectTransform = null, agentCoordinator=null }) {
    this.store = store;
    this.entities = entities;
    this.physics = physics;
    this.spatial = spatial;
    this.navigation = navigation;
    this.locomotion = locomotion;
    this.events = events;
    this.onObjectTransform = typeof onObjectTransform === 'function' ? onObjectTransform : null;
    this.agentCoordinator=agentCoordinator;
    this.carry = new CarryRuntime({ store, entities, physics, spatial, events, assertSupports:(...args)=>this.assertSupports(...args) });
    this.articulationRuntime = new ArticulationRuntime({ store, physics, spatial, events, assertSupports:(...args)=>this.assertSupports(...args) });
    this.articulationTasks = this.articulationRuntime.tasks;
    this.articulationResults = this.articulationRuntime.results;
    this.bodyController = new BodyController(this);
    this.physicalTasks = new Map();
    this.manipulationEpoch = 0;
    this.settleRuntime = new SettleRuntime({ store, physics, spatial, events, carry:this.carry, articulation:this.articulationRuntime });
    this.settleTasks = this.settleRuntime.tasks;
    this.approach = new InteractionApproach({
      store, physics, spatial, navigation, locomotion,
      actionSweepBounds: (...args) => this.actionSweepBounds(...args),
      targetBounds:id=>this.manipulationTargetBounds(id),
      targetAimPoints:id=>nativePhysicalTarget(this.entities,this.physics,id)?this.physics.manipulationBody(id,undefined,{contacts:true}).contactCandidates.map(c=>c.center):null
    });
    this.recovery = new RecoveryRuntime({
      store, physics, spatial, navigation, locomotion,
      approach:this.approach, carry:this.carry, articulation:this.articulationRuntime,
      interactionDistance:DEFAULT_INTERACTION_DISTANCE,
      waypointTolerance:INTERACTION_APPROACH_MARGIN
    });
  }

  get heldId() { return this.carry.humanHeldId; }
  get humanHeldId() { return this.carry.humanHeldId; }
  set humanHeldId(value) { this.carry.humanHeldId = value; }
  get agentHeld() { return this.carry.agentHeld; }
  get recoveryHeld() { return this.recovery.held; }

  setHumanViewPose(...args) { return this.carry.setHumanViewPose(...args); }

  debugSnapshot({ actorId = null, targetId = null, maxDistance = DEFAULT_INTERACTION_DISTANCE } = {}) {
    let reach = null;
    if (actorId && targetId && this.store.has(actorId) && this.store.has(targetId)) {
      try { reach = this.interactionStatus(actorId, targetId, { maxDistance }); }
      catch { reach = null; }
    }
    return {
      schemaVersion: 1,
      source: "interaction",
      held: {
        human: this.carry.humanHeldId,
        agents: [...this.carry.agentHeld.entries()].map(([actor, object]) => ({ actorId: actor, objectId: object })),
        recovery: [...this.recoveryHeld.entries()].map(([actor, value]) => ({ actorId: actor, ...structuredClone(value) }))
      },
      pending: {
        physical: [...this.physicalTasks.values()].map(task => ({ actorId:task.actorId, targetId:task.targetId, action:task.action, elapsed:task.elapsed, progress:task.progress, error:task.error })),
        settle: [...this.settleTasks.values()].map((task) => ({
          kind: task.kind,
          actorId: task.actorId || null,
          objectId: task.objectId || null,
          targetId: task.targetId || null,
          elapsed: Number((task.elapsed || 0).toFixed(4))
        })),
        articulation: [...this.articulationTasks.values()].map((task) => ({
          id: task.id,
          partName: task.partName,
          action: task.action,
          elapsed: Number((task.elapsed || 0).toFixed(4))
        }))
      },
      reach
    };
  }

  isHeld(...args) { return this.carry.isHeld(...args); }

  heldByAgent(...args) { return this.carry.heldByAgent(...args); }

  syncRecoveryRuntime() {
    this.recovery.physics = this.physics;
    this.recovery.spatial = this.spatial;
    this.recovery.navigation = this.navigation;
    this.recovery.locomotion = this.locomotion;
    this.recovery.carry = {
      heldByAgent:(...args)=>this.heldByAgent(...args),
      holdAnchor:(...args)=>this.holdAnchor(...args),
      carryStandOff:(...args)=>this.carryStandOff(...args),
      holdPoseAt:(...args)=>this.holdPoseAt(...args)
    };
    this.recovery.approach = {
      actorMetrics:(...args)=>this.actorMetrics(...args),
      actorBoxAt:(...args)=>this.actorBoxAt(...args)
    };
    this.recovery.articulation = { actionSweepBounds:(...args)=>this.actionSweepBounds(...args) };
    this.recovery.getProvenance = (...args)=>this.recoveryHeldStatus(...args);
  }

  markRecoveryHeld(...args) { this.syncRecoveryRuntime(); return this.recovery.markHeld(...args); }

  recoveryHeldStatus(...args) { return this.recovery.status(...args); }

  holdAnchor(...args) { return this.carry.holdAnchor(...args); }

  carryStandOff(actorId, heldId) { return this.carry.carryStandOff(actorId, heldId, this.holdAnchor(actorId)); }

  holdPoseAt(...args) { return this.carry.holdPoseAt(...args); }

  reorientHeldToward(...args) { return this.carry.reorientHeldToward(...args); }

  assertAgentCarryable(...args) { return this.carry.assertAgentCarryable(...args); }

  releaseHeld(id, reason = null, options = {}) { const result=this.carry.releaseHeld(id,reason,options); if(result.released && result.heldBy?.kind==='agent') this.recoveryHeld.delete(result.heldBy.id); return result.released; }

  rebuildHeldOwnership() { this.recoveryHeld.clear(); return this.carry.rebuildHeldOwnership(); }

  beforeRemove(id,{silent=false}={}) {
    this.bodyController.cancel('OBJECT_REMOVED',id);
    for (const task of this.physicalTasks.values()) if (task.targetId === id || task.actorId === id) this.finishPhysicalTask(task, 'OBJECT_REMOVED');
    for (const [actorId,recovery] of [...this.recoveryHeld]) if (actorId===id || recovery.blockerId===id || recovery.targetId===id) this.recoveryHeld.delete(actorId);
    for (const key of [...this.articulationResults.keys()]) if (key.startsWith(`${id}:`)) this.articulationResults.delete(key);
    for (const task of [...this.articulationTasks.values()]) if (task.id === id) {
      this.finishArticulationTask(task,{status:'action-unverified',reason:'OBJECT_REMOVED',targetReached:false,settled:false,elapsed:Number(task.elapsed.toFixed(3))});
    }
    for (const settle of [...this.settleTasks.values()]) if (settle.objectId===id || settle.targetId===id) {
      this.finishPlacementSettle(settle,settle.kind==='recovery-cleanup'
        ? this.recoveryCleanupSettleResult(settle,null,{settled:false,reason:'OBJECT_REMOVED'})
        : settle.kind==='drop'
          ? this.dropSettleResult(settle,null,{settled:false,reason:'OBJECT_REMOVED'})
          : {status:'place-unverified',reason:'OBJECT_REMOVED',supportVerified:false,settled:false,elapsed:Number(settle.elapsed.toFixed(3))});
    }
    if (this.carry.isHeld(id)) this.releaseHeld(id, 'OBJECT_REMOVED',{silent});
    const carried = this.carry.agentHeld.get(id);
    if (carried && this.carry.isHeld(carried)) this.releaseHeld(carried, 'OWNER_REMOVED',{silent});
  }

  cancelPending(reason = 'RUNTIME_DISPOSED') {
    this.bodyController.cancel(reason);
    this.manipulationEpoch++;
    for (const task of this.physicalTasks.values()) this.finishPhysicalTask(task, reason);
    for (const task of [...this.settleTasks.values()]) {
      this.finishPlacementSettle(task,task.kind==='recovery-cleanup'
        ? this.recoveryCleanupSettleResult(task,null,{settled:false,reason})
        : task.kind==='drop'
          ? this.dropSettleResult(task,null,{settled:false,reason})
          : {status:'place-unverified',reason,supportVerified:false,settled:false,elapsed:Number(task.elapsed.toFixed(3))});
    }
    for (const task of [...this.articulationTasks.values()]) {
      if (task.physicalOperation) this.physics.holdArticulationCurrent(task.id, task.partName);
      this.finishArticulationTask(task,{status:'action-unverified',reason,targetReached:false,settled:false,elapsed:Number(task.elapsed.toFixed(3))});
    }
  }

  notifyObjectTransform(id, reason) {
    const record = this.store.has(id) ? this.store.get(id) : null;
    if (record?.transform) {
      const {position, quaternion, scale} = record.object.transform??record.object;
      commitPose(record, position, quaternion, scale);
    }
    return this.onObjectTransform?.(id, reason) ?? false;
  }

  supports(record, action) {
    if (isCarryOperation(action)) {
      if (record.manifest.physics?.carryable === false) return false;
      return record.manifest.actions.includes(action) || inferCarryCapability(record.manifest, {
        scale:record.physicsScale ?? record.object?.scale?.x ?? 1,
        allowProvisional:record.state?.authoringPromotion?.usage === 'movable'
      }).eligible;
    }
    return record.manifest.actions.includes(action);
  }
  interactionContracts(record) { return compileInteractionContract(record.manifest); }

  assertSupports(id, action) {
    if(isCarryOperation(action)&&this.entities?.get?.(id)?.source==='native'){
      const record=this.spatial.nativeRecord?.(id);
      if(!record||record.manifest.physics.carryable!==true||!inferCarryCapability(record.manifest).eligible)
        throw Errors.actionUnsupported(id,action);
      return record;
    }
    const record = this.store.get(id);
    if (record.manifest.source?.kind==='compiled' && this.interactionContracts(record).contracts.some(contract => contract.action === action) && assetAdmission(record.manifest).layers.runtime.status!=='ready') throw Errors.interactionUnavailable(null,id,'RUNTIME_VERIFICATION_REQUIRED');
    if (!this.supports(record, action)) throw Errors.actionUnsupported(id, action);
    return record;
  }

  move(id, position, {silent=false} = {}) {
    this.agentCoordinator?.assertAvailable(id);
    const record = this.assertSupports(id, 'move');
    writeLocalPose(record.object,{position});
    this.physics.setPosition(id, position);
    this.notifyObjectTransform(id, 'interaction.move');
    if(!silent) this.events.emit('interaction', { action: 'move', id, position });
  }

  pickup(id,{silent=false}={}) {
    this.agentCoordinator?.assertAvailable(id);
    if(!this.store.has(id))throw Errors.actionUnsupported(id,'pickup');
    const record = this.assertSupports(id, 'pickup');
    if (record.state?.heldBy?.kind === 'agent') throw Errors.carryUnavailable('human', id, 'OBJECT_ALREADY_HELD', { heldBy:record.state.heldBy });
    if (this.carry.humanHeldId && this.carry.humanHeldId !== id) this.drop(this.carry.humanHeldId,{silent});
    record.state.heldBy = { kind:'human' };
    this.carry.humanHeldId = id;
    this.physics.setHeld(id, true);
    if(!silent) this.events.emit('interaction', { action:'pickup', id, heldBy:{kind:'human'} });
    return { status:'held', id, heldBy:{kind:'human'} };
  }

  drop(id = this.carry.humanHeldId,{silent=false}={}) { if (!id) return false; this.agentCoordinator?.assertAvailable(id); if(!this.store.has(id))throw Errors.actionUnsupported(id,'drop'); this.assertSupports(id, 'drop'); return this.releaseHeld(id,null,{silent}); }

  place(id, targetId, options = {}) {
    this.agentCoordinator?.assertAvailable(id);this.agentCoordinator?.assertAvailable(targetId);
    if(!this.store.has(id))throw Errors.actionUnsupported(id,'place');
    const {silent=false,...placementOptions}=options;
    this.assertSupports(id, 'place');
    const target = this.store.get(targetId);
    if (!target.manifest.surfaces?.length) throw Errors.actionUnsupported(targetId, 'receive');
    const p = this.spatial.findFreeSpace(id, targetId, placementOptions);
    if (!p) throw new Error(`No overlap-free placement found on ${targetId}`);
    this.pickup(id,{silent});
    writeLocalPose(this.store.get(id).object,{position:xyz(p)});
    this.physics.setPosition(id, xyz(p));
    this.notifyObjectTransform(id, 'interaction.place');
    this.drop(id,{silent});
    if(!silent) this.events.emit('interaction', { action: 'place', id, targetId, position: xyz(p) });
    return { id, targetId, position: xyz(p).map((v) => Number(v.toFixed(3))) };
  }



  placeInside(id, targetId, { receptacleId = null, clearance = 0.03, silent = false } = {}) {
    this.agentCoordinator?.assertAvailable(id);this.agentCoordinator?.assertAvailable(targetId);
    const record=this.store.get(id);
    const target=this.store.get(targetId);
    if (!target.manifest.receptacles?.length) return {status:'inside-blocked',reason:'TARGET_HAS_NO_RECEPTACLE',id,targetId,receptacleId};
    const manifest=record.physicsScale===undefined?record.manifest:physicsManifestForUniformScale(record.manifest,record.physicsScale);
    const quaternion=this.physics.getRotation?.(id);
    const position=this.spatial.findFreeSpaceInside(id,targetId,{
      receptacleId,clearance,ignore:[],
      poseClear:(candidate)=>this.physics.checkManifestPose(manifest,candidate,{excludeIds:[id],...(quaternion?{quaternion}:{})})
    });
    if (!position) return {status:'inside-blocked',reason:'NO_FREE_RECEPTACLE_SPACE',id,targetId,receptacleId};
    writeLocalPose(record.object,{position:xyz(position)});
    this.physics.setPosition(id,xyz(position));
    this.notifyObjectTransform(id, 'interaction.place-inside');
    record.object.updateWorldMatrix?.(true,true);
    const containment=this.spatial.containmentGeometry(id,targetId,{receptacleId});
    if(!silent) this.events.emit('interaction',{action:'place-inside',id,targetId,receptacleId:containment.receptacleId,position:xyz(position)});
    return {
      status:containment.inside?'inside':'inside-unverified',id,targetId,
      receptacleId:containment.receptacleId || receptacleId,
      containmentVerified:containment.inside,
      position:xyz(position).map((value)=>Number(value.toFixed(4)))
    };
  }

  actorBoxAt(...args) { return this.approach.actorBoxAt(...args); }

  actionSweepBounds(...args) { return this.articulationRuntime.actionSweepBounds(...args); }

  actorMetrics(...args) { return this.approach.actorMetrics(...args); }

  interactionStatusAt(...args) { return this.approach.interactionStatusAt(...args); }

  interactionStatus(...args) { return this.approach.interactionStatus(...args); }

  async findInteractionPose(...args) { this.approach.navigation = this.navigation; this.approach.locomotion = this.locomotion; return this.approach.findInteractionPose(...args); }

  async navigateToPose(...args) { this.approach.locomotion = this.locomotion; return this.approach.navigateToPose(...args); }

  async correctToPose(...args) { this.approach.locomotion = this.locomotion; return this.approach.correctToPose(...args); }

  approachReservation(actorId,targetId,kind,{reservation,owner}={}){
    if(reservation){
      if(!owner||!this.agentCoordinator||reservation.actorId!==actorId||reservation.targetId!==targetId)
        throw Errors.interactionUnavailable(actorId,targetId,'TARGET_RESERVATION_INVALID');
      this.agentCoordinator.assertAvailable(actorId,reservation);
      this.agentCoordinator.assertAvailable(targetId,reservation);
      return reservation;
    }
    return this.agentCoordinator?.reserveTarget(actorId,targetId,kind);
  }

  approachOwnership(actorId,{owner=null,signal,reservation}={}){
    const epoch=this.manipulationEpoch,locomotion=this.locomotion;
    let version=locomotion?.requestVersion?.(actorId);
    return {
      valid:()=>epoch===this.manipulationEpoch&&(!reservation||reservation.isCurrent())&&!signal?.aborted&&
        (!owner||(this.locomotion===locomotion&&locomotion?.requestVersion?.(actorId)===version)),
      move:(method,pose,options)=>{
        const pending=this[method](actorId,pose,{...options,owner});
        version=locomotion?.requestVersion?.(actorId);
        return pending;
      }
    };
  }

  async approachAndInteract(actorId,targetId,action,options={}) {
    const external=options.reservation;
    const reservation=this.approachReservation(actorId,targetId,'interaction',options);
    if(reservation&&!reservation.acquired)return {status:'interaction-blocked',reason:reservation.reason,actorId,targetId,action,reservedBy:reservation.owner||null};
    try{return await this.performApproachAndInteract(actorId,targetId,action,options,reservation);}
    finally{if(!external)reservation?.release?.();}
  }

  async performApproachAndInteract(actorId, targetId, action, { partName = null, maxDistance = DEFAULT_INTERACTION_DISTANCE, speed, owner = null, signal } = {},reservation=null) {
    const {valid,move}=this.approachOwnership(actorId,{owner,signal,reservation});
    const cancelled=()=>({status:'interaction-blocked',reason:'ACTION_CANCELLED_OR_TARGET_REMOVED',actorId,targetId,action});
    // Any declared physical part target may use the existing approach and joint verifier.
    if(!valid())return cancelled();
    this.assertSupports(targetId, action);
    const heldId = this.heldByAgent(actorId);
    if (heldId && !this.recoveryHeld.has(actorId)) return {
      status:'interaction-blocked', reason:'HANDS_FULL', actorId,targetId,action,heldId,
      requires:'dropHeld', instruction:'Release the carried object and retry the interaction.'
    };
    if (!this.locomotion) throw Errors.interactionUnavailable(actorId, targetId, 'LOCOMOTION_UNAVAILABLE');
    const pose = await this.findInteractionPose(actorId, targetId, { maxDistance, action, partName });
    if(!valid())return cancelled();
    if (!pose) throw Errors.interactionUnavailable(actorId, targetId, 'NO_INTERACTION_POSE', { maxDistance });

    const locomotion = await move('navigateToPose',pose,{speed});
    if(!valid())return cancelled();
    if (locomotion && locomotion.status !== 'arrived') return { status:'interaction-blocked', reason:'APPROACH_FAILED', actorId,targetId,action,pose,locomotion };

    let reach = this.interactionStatus(actorId, targetId, { maxDistance });
    let arrivalCorrection = null;
    // Recast plans a precise stance, but ordinary navigation can arrive
    // within a wider tolerance. A marginal pose can lose reach or sight.
    // Try the existing collision-checked precision approach once.
    if(!reach.interactable&&pose.status!=='current-pose'){
      arrivalCorrection=await move('correctToPose',pose,{speed,force:true});
      if(!valid())return cancelled();
      if(arrivalCorrection?.status==='arrived')reach=this.interactionStatus(actorId,targetId,{maxDistance});
    }
    if (!reach.interactable) {
      const reason = reach.inRange ? 'LINE_OF_SIGHT_BLOCKED' : 'OUT_OF_RANGE';
      return { status:'interaction-blocked', reason, actorId,targetId,action,pose,locomotion,...(arrivalCorrection?{arrivalCorrection}:{}),reach };
    }
    const finalSweep = this.actionSweepBounds(targetId, action, partName);
    if (!finalSweep.checked) return { status:'interaction-blocked', reason:'ACTION_SWEEP_UNAVAILABLE', actorId,targetId,action,pose,locomotion,sweep:{checked:false,reason:finalSweep.reason,partName:finalSweep.partName} };
    let actualPosition = this.physics.getPosition(actorId);
    if (!arrivalCorrection && actualPosition && pose.status !== 'current-pose' && finalSweep.box.intersectsBox(this.actorBoxAt(actorId, actualPosition))) {
      arrivalCorrection = await move('correctToPose',pose,{speed,force:true});
      if(!valid())return cancelled();
      actualPosition=this.physics.getPosition(actorId);
      if (arrivalCorrection?.status==='arrived') {
        reach=this.interactionStatus(actorId,targetId,{maxDistance});
        if (!reach.interactable) {
          const reason=reach.inRange ? 'LINE_OF_SIGHT_BLOCKED' : 'OUT_OF_RANGE';
          return {status:'interaction-blocked',reason,actorId,targetId,action,pose,locomotion,arrivalCorrection,reach};
        }
      }
    }
    if (!actualPosition || finalSweep.box.intersectsBox(this.actorBoxAt(actorId, actualPosition))) {
      return { status:'interaction-blocked', reason:'AGENT_BLOCKS_ACTION_SWEEP', actorId,targetId,action,pose,locomotion,...(arrivalCorrection?{arrivalCorrection}:{}),sweep:{checked:true,partName:finalSweep.partName} };
    }
    const authoredPoint=this.approach.currentAuthoredPoint(actorId,targetId,pose);
    if(pose.point&&!authoredPoint)return {status:'interaction-blocked',reason:'INTERACTION_POINT_NOT_REACHED',actorId,targetId,action,pose,locomotion};
    const center = this.spatial.getBounds(targetId).center;
    const actor = this.physics.getPosition(actorId);
    if (actor) this.physics.faceCharacter(actorId, authoredPoint?.forward??[center[0] - actor[0], 0, center[2] - actor[2]]);
    if(!valid())return cancelled();
    const actionOptions=owner?{partName,owner,guard:()=>valid()?null:'ACTION_CANCELLED_OR_TARGET_REMOVED'}:{partName};
    const interaction = reservation?this.setArticulationAction(targetId,action,actionOptions,reservation):this.setArticulationAction(targetId,action,actionOptions);
    const completion = await this.waitForArticulationCompletion(targetId,interaction.part,action,interaction.target);
    if(!valid()){
      if(owner)this.cancelOwnedArticulation(targetId,interaction.part,owner,'ACTION_CANCELLED_OR_TARGET_REMOVED');
      return cancelled();
    }
    const statePromoted = completion.statePromoted===true||this.promoteArticulationCompletion(completion);
    const stateFinalized = completion.stateFinalized===true||(!statePromoted && this.finalizeArticulationAttempt(completion));
    return { ...completion, statePromoted,stateFinalized,actorId,targetId,action,pose,locomotion,...(arrivalCorrection?{arrivalCorrection}:{}),reach,actionSweep:{checked:true,clear:true,partName:finalSweep.partName},interaction };
  }

  pickupSupportIds(targetId) {
    const supports=[];
    const records=[...this.store.list()];
    for(const entity of this.entities?.list({source:'native',capability:'physics'})||[]){
      const record=this.spatial.nativeRecord?.(entity.id);
      if(record?.manifest.surfaces.length)records.push([entity.id,record]);
    }
    for (const [id,record] of records) {
      if (id===targetId || !record.manifest.surfaces?.length) continue;
      const status=this.spatial.supportGeometry(targetId,id);
      const native=record.source==='native'||this.entities?.get(targetId)?.source==='native';
      if (status.supported&&(!native||nativeSupportContacts(this.physics,targetId,id).length)) supports.push(id);
    }
    return supports.sort();
  }

  pickupStanceBounds(targetId,supportIds) {
    const target=this.manipulationTargetBounds(targetId);
    if (!supportIds.length) return target;
    const min=[...target.min],max=[...target.max];
    for (const id of supportIds) {
      const support=this.manipulationTargetBounds(id);
      for (let axis=0;axis<3;axis++) {
        if (Number.isFinite(support.min[axis])) min[axis]=Math.min(min[axis],support.min[axis]);
        if (Number.isFinite(support.max[axis])) max[axis]=Math.max(max[axis],support.max[axis]);
      }
    }
    return {min,max,center:min.map((value,index)=>(value+max[index])/2),size:min.map((value,index)=>max[index]-value)};
  }

  async findPickupPlan(actorId, targetId, { maxDistance = DEFAULT_INTERACTION_DISTANCE } = {}) {
    this.assertAgentCarryable(actorId,targetId);
    if (!this.locomotion) throw Errors.carryUnavailable(actorId,targetId,'LOCOMOTION_UNAVAILABLE');
    const targetCenter=this.manipulationTargetBounds(targetId).center;
    const supportIds=this.pickupSupportIds(targetId);
    const stanceBounds=this.pickupStanceBounds(targetId,supportIds);
    const anchor=this.holdAnchor(actorId);
    const transferAt=(position)=>{
      const dx=targetCenter[0]-position[0], dz=targetCenter[2]-position[2];
      const yaw=Math.hypot(dx,dz)<1e-8 ? 0 : Math.atan2(-dx,-dz);
      const anchorPose=this.holdPoseAt(position,yaw,anchor);
      const transfer=supportIds.length
        ? this.physics.checkBodyPose(targetId,anchorPose.position,anchorPose.rotation,{excludeIds:[actorId]})
        : this.physics.checkBodyMotion(targetId,anchorPose.position,anchorPose.rotation,{excludeIds:[actorId]});
      return {yaw,anchorPose,transfer};
    };
    const plannedMaxDistance=Math.max(.05,maxDistance-INTERACTION_APPROACH_MARGIN);
    const supportClearance=supportIds.length ? .05 : .12;
    const standOff=this.carryStandOff(actorId,targetId);
    const pose=await this.findInteractionPose(actorId,targetId,{maxDistance:plannedMaxDistance,clearance:supportClearance,standOff,stanceBounds,candidateFilter:(position)=>transferAt(position).transfer.clear});
    if (!pose) throw Errors.carryUnavailable(actorId,targetId,'NO_PICKUP_TRANSFER_POSE',{supportIds});
    const preview=transferAt(pose.position);
    return {pose,facingYaw:preview.yaw,anchorPose:preview.anchorPose,transfer:preview.transfer,plannedMaxDistance,supportIds,standOff:Number(standOff.toFixed(4)),supportClearance};
  }

  transferPickupToAnchor(...args) { return this.carry.transferPickupToAnchor(...args); }

  async approachAndPickup(actorId,targetId,options={}) {
    this.assertAgentCarryable(actorId,targetId);
    if(loadRatio(this.store,actorId,targetId)>1)return {status:'pickup-blocked',reason:'OVERLOAD',actorId,targetId,held:false};
    const reservation=this.approachReservation(actorId,targetId,'pickup',options);
    if(reservation&&!reservation.acquired)return {status:'pickup-blocked',reason:reservation.reason,actorId,targetId,held:false,reservedBy:reservation.owner||null};
    try{return await this.performApproachAndPickup(actorId,targetId,options,reservation);}
    finally{if(!options.reservation)reservation?.release?.();}
  }

  async performApproachAndPickup(actorId, targetId, { speed, maxDistance = DEFAULT_INTERACTION_DISTANCE, owner=null, signal, fromSupport } = {},reservation=null) {
    const target = this.assertAgentCarryable(actorId,targetId);
    const sourceRecord=fromSupport&&this.store.has(fromSupport.targetId)?this.store.get(fromSupport.targetId):null;
    const sourceProof=()=>fromSupport&&sourceRecord&&this.store.has(fromSupport.targetId)&&this.store.get(fromSupport.targetId)===sourceRecord?
      sourceSupportEvidence({store:this.store,physics:this.physics,spatial:this.spatial,interactions:this},targetId,fromSupport):null;
    const invalidSource=()=>({status:'pickup-blocked',reason:'HANDOFF_SOURCE_UNVERIFIED',actorId,targetId,held:false});
    if(fromSupport&&!sourceProof())return invalidSource();
    if (target.state?.heldBy?.kind === 'agent' && target.state.heldBy.id === actorId) {
      return { status:'held',actorId,targetId,attachment:'kinematic-anchor',graspVerified:false,alreadyHeld:true };
    }
    const ownership=this.approachOwnership(actorId,{owner,signal,reservation});
    const native=this.entities?.get(targetId)?.source==='native';
    const identity=this.entities?.get(targetId);
    const valid=()=>ownership.valid()&&(native?nativePhysicalTarget(this.entities,this.physics,targetId)===identity:this.store.has(targetId)&&this.store.get(targetId)===target);
    const cancelled=()=>({status:'pickup-blocked',reason:'ACTION_CANCELLED_OR_TARGET_REMOVED',actorId,targetId,held:false});
    if(!valid())return cancelled();
    const plan=await this.findPickupPlan(actorId,targetId,{maxDistance});
    if(!valid())return cancelled();
    const pose=plan.pose;
    const locomotion=await ownership.move('navigateToPose',pose,{speed});
    if (locomotion && locomotion.status!=='arrived') return {status:'pickup-blocked',reason:'APPROACH_FAILED',actorId,targetId,pose,locomotion,held:false};
    if(!valid())return cancelled();
    const arrivalCorrection=await ownership.move('correctToPose',pose,{speed});
    if (arrivalCorrection && arrivalCorrection.status!=='arrived') return {
      status:'pickup-blocked',reason:'APPROACH_CORRECTION_FAILED',actorId,targetId,pose,locomotion,arrivalCorrection,held:false
    };
    if(!valid())return cancelled();
    this.assertAgentCarryable(actorId,targetId);
    const reach=this.interactionStatus(actorId,targetId,{maxDistance});
    if (!reach.interactable) return {status:'pickup-blocked',reason:reach.inRange?'LINE_OF_SIGHT_BLOCKED':'OUT_OF_RANGE',actorId,targetId,pose,locomotion,...(arrivalCorrection?{arrivalCorrection}:{}),reach,held:false};
    const actorPosition=this.physics.getPosition(actorId);
    const targetCenter=this.manipulationTargetBounds(targetId).center;
    const dx=targetCenter[0]-actorPosition[0], dz=targetCenter[2]-actorPosition[2];
    const facingYaw=Math.hypot(dx,dz)<1e-8 ? plan.facingYaw : Math.atan2(-dx,-dz);
    this.physics.setCharacterYaw(actorId,facingYaw);
    const anchorPose=this.physics.anchorPose(actorId,this.holdAnchor(actorId));
    if (!anchorPose) return {status:'pickup-blocked',reason:'HOLD_ANCHOR_UNAVAILABLE',actorId,targetId,pose,locomotion,...(arrivalCorrection?{arrivalCorrection}:{}),held:false};
    const verifiedSource=sourceProof();
    if(fromSupport&&!verifiedSource)return invalidSource();
    const supportIds=this.pickupSupportIds(targetId);
    let transfer;
    if (supportIds.length) {
      transfer=this.transferPickupToAnchor(actorId,targetId,anchorPose,supportIds);
    } else {
      const direct=this.physics.checkBodyMotion(targetId,anchorPose.position,anchorPose.rotation,{excludeIds:[actorId]});
      transfer=direct.clear ? direct : this.transferPickupToAnchor(actorId,targetId,anchorPose,[]);
      if (transfer !== direct) transfer={...transfer,direct};
    }
    if (!transfer.clear) return {status:'pickup-blocked',reason:'PICKUP_TRANSFER_BLOCKED',actorId,targetId,pose,locomotion,...(arrivalCorrection?{arrivalCorrection}:{}),transfer,held:false};

    if (!supportIds.length && transfer.mode!=='lift-horizontal-anchor') {
      this.physics.setHeld(targetId,true);
      this.physics.setHeldPose(targetId,anchorPose.position,anchorPose.rotation);
    }
    target.state.heldBy={kind:'agent',id:actorId,anchor:'hold'};
    this.carry.agentHeld.set(actorId,targetId);
    this.events.emit('interaction',{action:'pickup',id:targetId,actorId,heldBy:target.state.heldBy});
    return {
      status:'held',actorId,targetId,attachment:'kinematic-anchor',graspVerified:false,
      pose,locomotion,...(arrivalCorrection?{arrivalCorrection}:{}),reach,transfer,facingYaw,anchor:{name:'hold',position:anchorPose.position},supportIds,...(verifiedSource?{sourceSupport:verifiedSource}:{})
    };
  }

  articulationTaskKey(...args) { return this.articulationRuntime.key(...args); }

  finishArticulationTask(...args) { return this.articulationRuntime.finish(...args); }

  promoteArticulationCompletion(...args) { return this.articulationRuntime.promoteCompletion(...args); }

  finalizeArticulationAttempt(...args) { return this.articulationRuntime.finalizeAttempt(...args); }

  articulationStatus(...args) { return this.articulationRuntime.status(...args); }

  waitForArticulationCompletion(...args) { return this.articulationRuntime.wait(...args); }

  articulationFailureAttribution(...args) { return this.articulationRuntime.failureAttribution(...args); }

  updateArticulationTasks(...args) { return this.articulationRuntime.update(...args); }

  transferHeldToRelease(...args) { return this.carry.transferHeldToRelease(...args); }

  syncSettleRuntime() {
    this.settleRuntime.physics = this.physics;
    this.settleRuntime.spatial = this.spatial;
    this.settleRuntime.carry = this.carry;
    this.settleRuntime.articulation = { actionSweepBounds:(...args)=>this.actionSweepBounds(...args) };
  }

  waitForObjectSettle(...args) { this.syncSettleRuntime(); return this.settleRuntime.wait(...args); }

  waitForPlacementSettle(...args) { this.syncSettleRuntime(); return this.settleRuntime.waitForPlacement(...args); }

  waitForRecoveryCleanupSettle(...args) { this.syncSettleRuntime(); return this.settleRuntime.waitForRecoveryCleanup(...args); }

  placementSettleResult(...args) { this.syncSettleRuntime(); return this.settleRuntime.placementResult(...args); }

  dropSettleResult(...args) { this.syncSettleRuntime(); return this.settleRuntime.dropResult(...args); }

  recoveryCleanupSettleResult(...args) { this.syncSettleRuntime(); return this.settleRuntime.recoveryCleanupResult(...args); }

  finishPlacementSettle(...args) { return this.settleRuntime.finish(...args); }

  updatePlacementSettles(...args) { this.syncSettleRuntime(); return this.settleRuntime.update(...args); }

  async approachAndPlace(actorId,targetId,options={}) {
    const heldId=this.heldByAgent(actorId);
    const reservation=heldId||options.reservation?this.approachReservation(actorId,targetId,'place',options):null;
    if(reservation&&!reservation.acquired)return {status:'place-blocked',reason:reservation.reason,actorId,targetId,heldId,stillHeld:true,reservedBy:reservation.owner||null};
    try{return await this.performApproachAndPlace(actorId,targetId,options,reservation);}
    finally{if(!options.reservation)reservation?.release?.();}
  }

  async performApproachAndPlace(actorId, targetId, { surfaceId = null, speed, clearance = 0.03, expectedHeldId=null, owner=null, signal, requireSupportContact=false } = {},reservation=null,blockedPose=null) {
    const heldId = this.heldByAgent(actorId);
    if (!heldId) return {
      status:'place-blocked', reason:'NOT_HOLDING_OBJECT', actorId,targetId,heldId:null,
      requires:'approachAndPickup', stillHeld:false
    };
    if(expectedHeldId&&heldId!==expectedHeldId)return {status:'place-blocked',reason:'HELD_OBJECT_MISMATCH',actorId,targetId,heldId,stillHeld:true};
    this.assertSupports(heldId, 'place');
    const target = this.spatial.interactionRecord?.(targetId)||this.store.get(targetId);
    if (!target.manifest.surfaces?.length) throw Errors.placeUnavailable(actorId, targetId, 'TARGET_HAS_NO_SURFACE');
    if (!this.locomotion) throw Errors.placeUnavailable(actorId, targetId, 'LOCOMOTION_UNAVAILABLE');

    const ownership=this.approachOwnership(actorId,{owner,signal,reservation});
    const heldIdentity=this.entities?.get(heldId),supportIdentity=this.entities?.get(targetId);
    const supportRecord=this.store.has(targetId)?this.store.get(targetId):null;
    const heldRecord=this.store.has(heldId)?this.store.get(heldId):null;
    const current=()=>ownership.valid()&&(!supportRecord||(this.store.has(targetId)&&this.store.get(targetId)===supportRecord))&&(!heldRecord||(this.store.has(heldId)&&this.store.get(heldId)===heldRecord))&&
      (heldIdentity?.source!=='native'||nativePhysicalTarget(this.entities,this.physics,heldId)===heldIdentity)&&
      (supportIdentity?.source!=='native'||nativePhysicalTarget(this.entities,this.physics,targetId)===supportIdentity);
    const valid=()=>current()&&this.heldByAgent(actorId)===heldId;
    const cancelled=()=>({status:'place-blocked',reason:'ACTION_CANCELLED_OR_TARGET_REMOVED',actorId,targetId,heldId,stillHeld:this.heldByAgent(actorId)===heldId});
    if(!valid())return cancelled();
    let release = this.spatial.findFreeSpace(heldId,targetId,{surfaceId,clearance,ignore:[actorId]});
    if (!release) throw Errors.placeUnavailable(actorId,targetId,'NO_FREE_SURFACE_SPACE',{heldId,surfaceId});
    const anchor = this.holdAnchor(actorId);
    const releasePoint = xyz(release);
    const canReachRelease = (position) => {
      if(blockedPose && Math.hypot(position[0]-blockedPose[0],position[2]-blockedPose[2])<0.35)return false;
      const dx=releasePoint[0]-position[0], dz=releasePoint[2]-position[2];
      const yaw=Math.hypot(dx,dz) < 1e-8 ? 0 : Math.atan2(-dx,-dz);
      const predicted=this.holdPoseAt(position,yaw,anchor);
      return distanceVector(predicted.position,releasePoint) <= DEFAULT_INTERACTION_DISTANCE - INTERACTION_APPROACH_MARGIN;
    };
    const pose = await this.findInteractionPose(actorId,targetId,{
      ignoreIds:[heldId],standOff:this.carryStandOff(actorId,heldId),candidateFilter:canReachRelease,
      aimPoint:releasePoint,allowClearEndpoint:true
    });
    if(!valid())return cancelled();
    if (!pose && blockedPose) return null;
    if (!pose) throw Errors.placeUnavailable(actorId,targetId,'NO_INTERACTION_POSE',{heldId});

    const locomotion = await ownership.move('navigateToPose',pose,{speed});
    if (locomotion && locomotion.status !== 'arrived') return { status:'place-blocked', reason:'APPROACH_FAILED', actorId,targetId,heldId,pose,locomotion,stillHeld:true };
    if(!valid())return cancelled();
    const arrivalCorrection=await ownership.move('correctToPose',pose,{speed});
    if (arrivalCorrection && arrivalCorrection.status!=='arrived') return {
      status:'place-blocked',reason:'APPROACH_CORRECTION_FAILED',actorId,targetId,heldId,
      pose,locomotion,arrivalCorrection,stillHeld:true
    };

    if(!valid())return cancelled();
    release = this.spatial.findFreeSpace(heldId,targetId,{surfaceId,clearance,ignore:[actorId]});
    if (!release) return { status:'place-blocked', reason:'NO_FREE_SURFACE_SPACE_AFTER_APPROACH', actorId,targetId,heldId,locomotion,...(arrivalCorrection?{arrivalCorrection}:{}),stillHeld:true };
    const reach = this.interactionStatus(actorId,targetId,{ignoreIds:[heldId],aimPoint:xyz(release),allowClearEndpoint:true});
    if (!reach.interactable) return { status:'place-blocked', reason:reach.inRange ? 'LINE_OF_SIGHT_BLOCKED' : 'OUT_OF_RANGE', actorId,targetId,heldId,locomotion,...(arrivalCorrection?{arrivalCorrection}:{}),reach,stillHeld:true };
    const reorientation = this.reorientHeldToward(actorId,heldId,xyz(release));
    // The swept turn restored both poses. Keep the reservation and retry once
    // from a distinct reachable stance, without changing the release checks.
    if(!blockedPose && reorientation.reason==='CARRY_REORIENT_BLOCKED' && valid()){
      const from=this.physics.getPosition(actorId);
      if(from){
        const alternate=await this.performApproachAndPlace(actorId,targetId,
          {surfaceId,speed,clearance,expectedHeldId:heldId,owner,signal,requireSupportContact},reservation,[...from]);
        if(alternate)return {...alternate,previousAttempt:{reason:reorientation.reason,pose}};
        if(!valid())return cancelled();
      }
    }
    if (!reorientation.clear) return { status:'place-blocked', reason:'CARRY_REORIENT_BLOCKED', actorId,targetId,heldId,locomotion,...(arrivalCorrection?{arrivalCorrection}:{}),reach,reorientation,stillHeld:true };
    const originalPosition=this.physics.getPosition(heldId);
    const releaseDistance=originalPosition ? distanceVector(originalPosition,xyz(release)) : Infinity;
    if (releaseDistance>DEFAULT_INTERACTION_DISTANCE) return {
      status:'place-blocked',reason:'RELEASE_OUT_OF_RANGE',actorId,targetId,heldId,
      pose,locomotion,...(arrivalCorrection?{arrivalCorrection}:{}),reach,reorientation,
      heldPosition:originalPosition?[...originalPosition]:null,release:xyz(release),releaseDistance:Number(releaseDistance.toFixed(3)),stillHeld:true
    };
    const moved=this.transferHeldToRelease(actorId,heldId,release);
    if (!moved.clear) return {status:'place-blocked',reason:moved.reason==='HELD_BODY_UNAVAILABLE'?'HELD_BODY_UNAVAILABLE':'PLACE_TRANSFER_BLOCKED',actorId,targetId,heldId,transfer:moved.transfer,stillHeld:true};
    const transfer=moved.transfer;

    const selectedSurface = this.spatial.getSupportSurface(targetId,surfaceId)?.id || surfaceId;
    this.releaseHeld(heldId,'PLACE_RELEASE');
    const settled = await this.waitForPlacementSettle(heldId,targetId,selectedSurface,{requireSupportContact});
    if(!current())return cancelled();
    this.notifyObjectTransform(heldId, 'interaction.place');
    return {
      ...settled, actorId,targetId,heldId,pose,locomotion,...(arrivalCorrection?{arrivalCorrection}:{}),reach,reorientation,
      release:xyz(release).map((value)=>Number(value.toFixed(4))),
      transfer:transfer.map(({point,clear,code,blockedBy,toi})=>({point,clear,...(code?{code}:{}),...(blockedBy?{blockedBy}:{}),...(Number.isFinite(toi)?{toi}: {})})),
      stillHeld:false
    };
  }

  cleanupReleaseCandidates(...args) { this.syncRecoveryRuntime(); return this.recovery.cleanupReleaseCandidates(...args); }

  async findRecoveryCleanupPlan(...args) { this.syncRecoveryRuntime(); return this.recovery.findCleanupPlan(...args); }

  async cleanupRecoveryBlocker(actorId,targetId,{partName=null,action=null,blockerId=null,speed}={}) {
    let plan=await this.findRecoveryCleanupPlan(actorId,targetId,{partName,action,blockerId});
    if (plan.status!=='cleanup-proposed') return plan;
    let locomotion=null;
    if (plan.pose.status!=='current-pose') {
      locomotion=await this.locomotion.navigate(actorId,plan.pose.position,{speed});
      if (locomotion.status!=='arrived') return {status:'recovery-cleanup-blocked',reason:'APPROACH_FAILED',actorId,targetId,blockerId:plan.blockerId,plan,locomotion,stillHeld:true};
    }
    plan=await this.findRecoveryCleanupPlan(actorId,targetId,{partName:plan.partName,action:plan.action,blockerId:plan.blockerId});
    if (plan.status!=='cleanup-proposed' || plan.pose.status!=='current-pose') return {status:'recovery-cleanup-blocked',reason:'CLEANUP_PLAN_CHANGED',actorId,targetId,blockerId:blockerId || this.heldByAgent(actorId),plan,locomotion,stillHeld:true};
    const release=plan.release;
    const reorientation=this.reorientHeldToward(actorId,plan.blockerId,plan.release);
    if (!reorientation.clear) return {status:'recovery-cleanup-blocked',reason:'CARRY_REORIENT_BLOCKED',actorId,targetId,blockerId:plan.blockerId,plan,locomotion,reorientation,stillHeld:true};
    const heldPosition=this.physics.getPosition(plan.blockerId);
    const releaseDistance=heldPosition ? distanceVector(heldPosition,release) : Infinity;
    if (releaseDistance>DEFAULT_INTERACTION_DISTANCE) return {status:'recovery-cleanup-blocked',reason:'RELEASE_OUT_OF_RANGE',actorId,targetId,blockerId:plan.blockerId,plan,locomotion,reorientation,releaseDistance:Number(releaseDistance.toFixed(3)),stillHeld:true};
    const moved=this.transferHeldToRelease(actorId,plan.blockerId,release);
    if (!moved.clear) return {status:'recovery-cleanup-blocked',reason:moved.reason==='HELD_BODY_UNAVAILABLE'?'HELD_BODY_UNAVAILABLE':'CLEANUP_TRANSFER_BLOCKED',actorId,targetId,blockerId:plan.blockerId,plan,locomotion,reorientation,transfer:moved.transfer,stillHeld:true};
    const provenance=this.recoveryHeldStatus(actorId);
    this.releaseHeld(plan.blockerId,'RECOVERY_CLEANUP_RELEASE');
    const settled=await this.waitForRecoveryCleanupSettle(actorId,plan.blockerId,targetId,plan.partName,plan.action);
    return {
      ...settled,actorId,targetId,blockerId:plan.blockerId,plan,locomotion,reorientation,
      recovery:provenance,release:[...plan.release],
      transfer:moved.transfer.map(({point,clear,code,blockedBy,toi})=>({point,clear,...(code?{code}:{}),...(blockedBy?{blockedBy}:{}),...(Number.isFinite(toi)?{toi}:{})})),
      stillHeld:false
    };
  }

  async dropHeld(actorId, { timeout=4, stableDuration=.35 } = {}) {
    this.agentCoordinator?.assertAvailable(actorId);
    const id = this.heldByAgent(actorId);
    if (!id) return { status:'empty', actorId };
    this.agentCoordinator?.assertAvailable(id);
    this.assertSupports(id, 'drop');
    this.releaseHeld(id,'AGENT_DROP_RELEASE');
    return this.waitForObjectSettle(id,{kind:'drop',actorId,timeout,stableDuration});
  }

  carryStatus(...args) { return this.carry.carryStatus(...args); }

  /** The native registry and PhysicsSystem remain the owners; no shadow ObjectStore record. */
  nativeManipulationTarget(id) {
    const entity=nativePhysicalTarget(this.entities,this.physics,id);
    return entity?.metadata.manipulable===true&&entity.transformAuthority==='physics'?entity:null;
  }

  manipulationTarget(id) {
    if(this.store.has(id))return this.store.get(id);
    const native=nativePhysicalTarget(this.entities,this.physics,id);
    return native?.manifest?.nativeArticulation===true?native:this.nativeManipulationTarget(id);
  }

  manipulationTargetBounds(id) {
    if(this.store.has?.(id)!==false)return this.spatial.getBounds(id);
    const bounds=nativePhysicalTarget(this.entities,this.physics,id)?this.physics.manipulationBounds(id):null;
    if(!bounds)throw Errors.interactionUnavailable(null,id,'TARGET_PHYSICS_UNAVAILABLE');
    return bounds;
  }

  manipulationCapability(targetId, action, partName = null) {
    const no = reason => ({ available:false, reason });
    if (!['push','drag','rotate','slide','rotateJoint'].includes(action)) return no('ACTION_UNSUPPORTED');
    const record=this.manipulationTarget(targetId);
    if(!record)return no(this.entities?.get(targetId)?.source==='native'?'NATIVE_MANIPULATION_NOT_ENABLED':'OBJECT_NOT_FOUND');
    const native=record.source==='native'&&!this.store.has(targetId);
    if(native&&['slide','rotateJoint'].includes(action)&&record.manifest?.nativeArticulation!==true)return no('NATIVE_JOINT_UNSUPPORTED');
    if (!this.physics.hasCapability('rigid-body') || !this.physics.hasCapability('collision') || !this.physics.hasCapability('scene-query')) return no('PHYSICS_CAPABILITY_UNAVAILABLE');
    if(record.manifest?.source?.kind==='compiled' && assetAdmission(record.manifest).layers.runtime.status!=='ready') return no('RUNTIME_VERIFICATION_REQUIRED');
    if (this.isHeld(targetId)) return no('OBJECT_ALREADY_HELD');
    if (this.physicalTasks.has(targetId) || [...this.articulationTasks.values()].some(task => task.id === targetId)) return no('ACTION_IN_PROGRESS');
    const jointAction = ['slide','rotateJoint'].includes(action);
    const body = this.physics.manipulationBody(targetId, jointAction ? partName : undefined);
    if (!body.registered || !body.colliderCount) return no('TARGET_PHYSICS_UNAVAILABLE');
    if (body.body !== 'dynamic') return no('TARGET_NOT_DYNAMIC');
    if (action === 'rotate' && body.lockRotation.every(Boolean)) return no('ROTATION_LOCKED');
    if (['push','drag'].includes(action) && body.lockTranslation[0] && body.lockTranslation[2]) return no('TRANSLATION_LOCKED');
    if (jointAction) {
      const joint = record.manifest.parts?.[partName]?.joint;
      if (!body.joint || !this.physics.hasCapability('joints')) return no('PHYSICAL_JOINT_UNAVAILABLE');
      if (joint?.type !== (action === 'slide' ? 'prismatic' : 'revolute')) return no('JOINT_TYPE_MISMATCH');
    } else if (Object.keys(record.manifest?.parts || {}).length) return no('ARTICULATED_TARGET_UNSUPPORTED');
    return { available:true };
  }

  #jointAimOptions(targetId,partName,nativeJoint){
    const aimPoint=partName?this.physics.manipulationBody(targetId,partName,{contacts:true}).contactCandidates[0]?.center:null;
    return {aimPoint,...(nativeJoint?{aimPart:partName}:{})};
  }

  /** Read-only approach preflight uses the exact same joint aim and stance as execution. */
  async previewNativeJointApproach(actorId,targetId,action,partName){
    if(!this.store.has(actorId)||this.store.get(actorId).manifest.type!=='agent'||this.heldByAgent(actorId))return null;
    const record=this.manipulationTarget(targetId);
    if(record?.source!=='native'||!this.manipulationCapability(targetId,action,partName).available)return null;
    return this.findInteractionPose(actorId,targetId,{...this.#jointAimOptions(targetId,partName,true),
      stanceBounds:this.physics.manipulationBounds(targetId,partName)});
  }

  /** Contact proxy within the existing Agent reach model; no pose or velocity assignment. */
  async manipulate(actorId,targetId,action,args={}) {
    const reservation=this.agentCoordinator?.isAgent(actorId)?this.agentCoordinator.reserveTarget(actorId,targetId,'manipulate'):null;
    if(reservation&&!reservation.acquired)return {status:'physical-action-blocked',actorId,targetId,action,verified:false,physicsVerified:false,reason:reservation.reason,reservedBy:reservation.owner||null};
    try{return await this.performManipulate(actorId,targetId,action,args,reservation);}
    finally{reservation?.release?.();}
  }

  async performManipulate(actorId, targetId, action, args = {},reservation=null) {
    const blocked = reason => ({ status:'physical-action-blocked', actorId, targetId, action, verified:false, physicsVerified:false, reason });
    if (!this.store.has(actorId)) return blocked('ACTOR_NOT_FOUND');
    if (this.store.get(actorId).manifest.type !== 'agent') return blocked('ACTOR_NOT_AGENT');
    if (this.heldByAgent(actorId)) return blocked('HANDS_FULL');
    const capability = this.manipulationCapability(targetId, action, args.part);
    if (!capability.available) return blocked(capability.reason);
    const epoch = this.manipulationEpoch;
    const targetRecord=this.manipulationTarget(targetId);
    const bodyEntry=this.physics.entries.get(targetId);
    const currentTarget=()=> (!reservation||reservation.isCurrent())&&this.manipulationTarget(targetId)===targetRecord&&this.physics.entries.get(targetId)===bodyEntry;
    const linear = ['push','drag'].includes(action);
    const direction = linear ? normalizeVector(args.direction) : null;
    const validSide = position => {
      if (!linear) return true;
      const center = this.manipulationTargetBounds(targetId).center;
      const side = (center[0]-position[0])*direction[0] + (center[2]-position[2])*direction[2];
      return action === 'push' ? side > .05 : side < -.05;
    };
    const nativeJoint=targetRecord.source==='native'&&['slide','rotateJoint'].includes(action);
    const aimOptions=()=>this.#jointAimOptions(targetId,args.part,nativeJoint);
    const pose = await this.findInteractionPose(actorId, targetId, { candidateFilter:validSide,...aimOptions(),
      ...(nativeJoint?{stanceBounds:this.physics.manipulationBounds(targetId,args.part)}:{}) });
    if (epoch !== this.manipulationEpoch) return blocked('ACTION_CANCELLED');
    if(!currentTarget())return blocked('OBJECT_REMOVED');
    if (!pose) return blocked('NO_INTERACTION_POSE');
    const approach = await this.navigateToPose(actorId, pose, {});
    if (epoch !== this.manipulationEpoch||!currentTarget()) return blocked('ACTION_CANCELLED');
    if (approach && approach.status !== 'arrived') return blocked('APPROACH_FAILED');
    const accessReason = () => {
      if (!this.store.has(actorId) || !currentTarget()) return 'OBJECT_REMOVED';
      if(this.physics.manipulationBody(targetId,args.part||undefined).body!=='dynamic')return 'TARGET_NOT_DYNAMIC';
      if (this.isHeld(targetId)) return 'OBJECT_ALREADY_HELD';
      if (this.heldByAgent(actorId)) return 'HANDS_FULL';
      if (!this.physics.getPosition(actorId)) return 'ACTOR_PHYSICS_UNAVAILABLE';
      const contacts = this.physics.articulationContacts(targetId, args.part || '$root',{includeDescendants:nativeJoint});
      if (contacts.some(contact => contact.minDistance < -.03)) return 'COLLISION_PENETRATION';
      const reach = this.interactionStatus(actorId, targetId, aimOptions());
      return !reach.interactable ? reach.inRange ? 'OCCLUDED' : 'OUT_OF_REACH' : null;
    };
    const unavailable = accessReason();
    if (unavailable) return blocked(unavailable);
    if (['slide','rotateJoint'].includes(action)) {
      const state = this.physics.getArticulationState(targetId, args.part);
      if (!state) return blocked('JOINT_STATE_UNAVAILABLE');
      const target = args.target ?? state.coordinate + (args.distance ?? args.angle);
      if (state.limits && (target < state.limits[0] || target > state.limits[1])) return blocked('JOINT_LIMIT_EXCEEDED');
      // Only real solver joints were admitted above; transform-pose fallback is forbidden.
      if (!this.physics.setArticulationTarget(targetId, args.part, target)) return blocked('JOINT_MOTOR_UNAVAILABLE');
      // Old semantic labels must not survive an arbitrary numeric joint command.
      const record = targetRecord;
      if (record.state.parts) delete record.state.parts[args.part];
      if (record.state.partTargets) delete record.state.partTargets[args.part];
      const pending = this.waitForArticulationCompletion(targetId, args.part, action, target, { timeout:8 });
      const task = this.articulationTasks.get(`${targetId}:${args.part}`);
      if (task) { task.guard = accessReason; task.physicalOperation = true; }
      const completion = await pending;
      if(!currentTarget())return blocked('ACTION_CANCELLED');
      if (completion.status !== 'action-completed') this.physics.holdArticulationCurrent(targetId, args.part);
      const verified = completion.status === 'action-completed' && completion.targetReached && completion.settled;
      return { ...completion, actorId, targetId, action, verified, physicsVerified:verified, evidenceKind:'joint-motor', initialCoordinate:state.coordinate,
        contactEvidence:this.physics.articulationContacts(targetId,args.part,{includeDescendants:nativeJoint}) };
    }
    if (linear && !validSide(this.physics.getPosition(actorId))) return blocked('CONTACT_DIRECTION_UNREACHABLE');
    return new Promise(resolve => {
      const task = { actorId, targetId, action, args, direction, accessReason, resolve,currentTarget,
        initialPosition:[...this.physics.getPosition(targetId)], initialRotation:[...this.physics.getRotation(targetId)],
        axis:action === 'rotate' ? normalizeVector(args.axis) : null,
        mass:this.physics.manipulationBody(targetId).mass || 1, elapsed:0, stable:0, appliedSteps:0, maxEffort:0,
        samples:[], progress:0, error:linear ? args.distance : Math.abs(args.angle) };
      const size = this.manipulationTargetBounds(targetId).size;
      task.inertia = task.mass*(size[0]**2+size[1]**2+size[2]**2)/18;
      task.timer = setTimeout(() => this.finishPhysicalTask(task, 'SIMULATION_NOT_ADVANCING'), 12000);
      task.timer.unref?.();
      this.physicalTasks.set(targetId, task);
    });
  }

  finishPhysicalTask(task, reason = null) {
    if (this.physicalTasks.get(task.targetId) !== task) return;
    clearTimeout(task.timer); this.physicalTasks.delete(task.targetId);
    const verified = !reason && task.appliedSteps > 0;
    const contactEvidence = this.physics.articulationContacts(task.targetId, '$root');
    const report = { status:verified ? 'physical-action-completed' : 'physical-action-unverified', reason,
      actorId:task.actorId, targetId:task.targetId, action:task.action, verified, physicsVerified:verified,
      targetReached:verified, settled:verified, evidenceKind:task.action === 'rotate' ? 'rigid-body-torque' : 'rigid-body-force',
      initialPosition:[...task.initialPosition], finalPosition:this.physics.getPosition(task.targetId),
      progress:task.progress, error:task.error, elapsed:task.elapsed, appliedSteps:task.appliedSteps,
      maxEffort:task.maxEffort, contactPoint:task.contactPoint || null, contactEvidence };
    report.initialRotation = [...task.initialRotation];
    report.finalRotation = task.currentTarget?.() ? this.physics.getRotation(task.targetId) : null;
    report.graspVerified = false;
    this.notifyObjectTransform(task.targetId, 'interaction.physical');
    this.events.emit('interaction', report); task.resolve(report);
  }

  updatePhysicalTasks(dt) {
    for (const task of this.physicalTasks.values()) {
      task.elapsed += dt;
      const reason = task.accessReason();
      if (reason) { this.finishPhysicalTask(task, reason); continue; }
      const position = this.physics.getPosition(task.targetId);
      const motion = this.physics.getMotion(task.targetId);
      const rotate = task.action === 'rotate';
      let effort, applied, speed, deviated;
      if (rotate) {
        const currentRotation=this.physics.getRotation(task.targetId);
        const rotation = normalizeVector(multiplyQuaternion(currentRotation,inverseQuaternion(task.initialRotation)));
        task.progress = 2*Math.atan2(dotVector(rotation.slice(0,3),task.axis), rotation[3]);
        task.progress = Math.atan2(Math.sin(task.progress), Math.cos(task.progress));
        task.error = Math.atan2(Math.sin(task.args.angle-task.progress), Math.cos(task.args.angle-task.progress));
        const velocity = motion.angularVelocity;
        speed = Math.hypot(...velocity);
        const desired = Math.abs(task.error) < .05 ? 0 : clamp(task.error*2, -.6, .6);
        effort = clamp(task.inertia*(desired-dotVector(velocity,task.axis))*8, -task.args.maxTorque, task.args.maxTorque);
        const expected = multiplyQuaternion(axisQuaternion(task.axis,task.progress),task.initialRotation);
        deviated = distanceVector(position,task.initialPosition) > .15 || quaternionAngle(expected,currentRotation) > .15;
        applied = () => this.physics.applyTorque(task.targetId, task.axis.map(v=>v*effort));
      } else {
        const delta = subtractVector(position,task.initialPosition);
        task.progress = dotVector(delta,task.direction); task.error = task.args.distance-task.progress;
        const velocity = motion.linearVelocity;
        speed = Math.hypot(...velocity);
        const desired = Math.abs(task.error) < .04 ? 0 : clamp(task.error*2, -.45, .45);
        const friction = desired === 0 ? 0 : 9.81*.8*Math.sign(desired);
        effort = clamp(task.mass*(10*(desired-dotVector(velocity,task.direction))+friction), -task.args.maxForce, task.args.maxForce);
        deviated = Math.hypot(...addScaledVector(delta,task.direction,-task.progress)) > .15;
        const sign = task.action === 'push' ? -1 : 1;
        const contacts = this.physics.manipulationBody(task.targetId, undefined, {contacts:true}).contactCandidates.map(candidate => {
          const origin = addScaledVector(candidate.center,task.direction,sign*(candidate.radius+.05));
          return this.physics.raycast(origin,candidate.center,{excludeId:task.actorId});
        }).filter(hit => hit?.id === task.targetId);
        if (!contacts.length) { this.finishPhysicalTask(task,'CONTACT_POINT_UNAVAILABLE'); continue; }
        task.contactPoint = contacts[0].point;
        applied = () => this.physics.applyForce(task.targetId, task.direction.map(v=>v*effort), { point:task.contactPoint });
      }
      const reached = Math.abs(task.error) <= .05 && speed < .08;
      task.stable = reached ? task.stable+dt : 0;
      if (deviated) { this.finishPhysicalTask(task, 'MOTION_CONSTRAINT_VIOLATED'); continue; }
      if (this.physics.articulationContacts(task.targetId, '$root').some(contact => contact.minDistance < -.03)) { this.finishPhysicalTask(task, 'COLLISION_PENETRATION'); continue; }
      if (task.stable >= .25) { this.finishPhysicalTask(task); continue; }
      task.samples.push({ time:task.elapsed, progress:task.progress });
      while (task.samples.length > 2 && task.samples[1].time < task.elapsed-1.5) task.samples.shift();
      if (!reached && task.elapsed >= 1.6 && Math.abs(task.progress-task.samples[0].progress) < .005) { this.finishPhysicalTask(task, 'STALL'); continue; }
      if (task.elapsed >= 8) { this.finishPhysicalTask(task, 'TIMEOUT'); continue; }
      if (!applied()) { this.finishPhysicalTask(task, 'FORCE_APPLICATION_FAILED'); continue; }
      task.appliedSteps++; task.maxEffort = Math.max(task.maxEffort, Math.abs(effort));
    }
  }

  findPartForAction(...args) { return this.articulationRuntime.findPartForAction(...args); }

  cancelOwnedArticulation(id,partName,owner,reason) {
    return this.articulationRuntime.cancelOwned(id,partName,owner,reason);
  }

  setArticulationAction(id,action,options,reservation=null) {
    this.agentCoordinator?.assertAvailable(id,reservation);
    return this.articulationRuntime.execute(id,action,options);
  }

  update(dt) {
    this.updatePlacementSettles(dt);
    this.updateArticulationTasks(dt);
    this.carry.update();
    this.updatePhysicalTasks(dt);
    this.bodyController.update(dt);
  }
}
