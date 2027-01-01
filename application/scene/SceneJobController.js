import { recordInteractionEvidence,clearInteractionEvidenceForTarget } from '../../modules/world/verification/InteractionEvidence.js';
import { sceneError, sceneInteractionSchema,sceneActorRouteSchema, diagnostic } from './SceneContracts.js';
import { resolveCapability } from './CapabilityResolver.js';
import { legacyPhysicalRequest } from './SceneInteractionAdapters.js';
import { verifyInteractionResult } from '../../modules/world/runtime/interaction/InteractionContract.js';
import { createSceneActorActionBatch } from './SceneActorActionBatch.js';
import { actorMovementSchema, createSceneActorMovement } from './SceneActorMovement.js';
import { arrivalEvidence } from '../../modules/world/runtime/systems/LocomotionSystem.js';
import {RESIDENT_ARTICULATION,residentArticulationHints} from '../../modules/world/runtime/interaction/ResidentArticulationAccess.js';
import {RESIDENT_DEVICE,verifiedResidentDeviceResult} from '../../modules/world/runtime/interaction/ResidentDeviceAccess.js';

import {nativeSupportContacts} from '../../modules/world/runtime/interaction/NativePhysicalTarget.js';
import {RESIDENT_CARRY,carryBinding,residentCarryHints} from '../../modules/world/runtime/interaction/ResidentCarryAccess.js';

/** Manages asynchronous Scene actions through one cancellable Job lifecycle. */
export function createSceneJobController(world, { tools, assertIdle, assertOpen, setBusy, quarantine, actors, onProjectAction = () => {}, result }) {
  const jobs = new Map();
  const busyJobs=new Set();
  const setJobBusy=(job,value)=>{if(value)busyJobs.add(job);else busyJobs.delete(job);setBusy(busyJobs.size>0);};
  const actorBatch=createSceneActorActionBatch(world,{assertIdle,assertOpen});
  let closed = false;
  // Historical Scene commands remain supported; capability invocation is
  // dispatched by executor, with arbitrary articulated names read from manifests.
  const physicalActions = new Set(['push', 'drag', 'rotate', 'slide', 'rotateJoint']);
  const cancelPending = () => {
    if ([...jobs.values()].some(job => job.status === 'running' && job.cancelled && !job.controller && !job.cooperativeCancel)) {
      world.interactions?.cancelPending('SCENE_CANCELLED');
      world.locomotion?.cancelAll('SCENE_CANCELLED');
      world.affordances?.cancel('SCENE_CANCELLED');
    }
  };

  const controller = {
    interact(input) {
      const args = sceneInteractionSchema.parse(input);
      assertIdle();
      if (args.action === 'portal') return startPortalAction(args);
      if (args.action === 'custom') return startProjectAction(args);
      if (args.action === 'invoke') return startInvocation(args);
      return startLegacyAction(args);
    },
    startActorMovement(input) {
      const args = {action:'navigate', ...actorMovementSchema.parse(input)};
      assertOpen();
      if (world.interactions.heldByAgent(args.actor)) throw sceneError('AGENT_HANDS_FULL');
      return startActorJob(args, {revisable:true});
    },
    interactActor(input, {capabilities=[],expectedAssetId,expectedDeviceBinding,expectedCarryTarget,expectedCarryHeld}={}) {
      const request=input?.action==='navigate_route'?sceneActorRouteSchema.parse(input):sceneInteractionSchema.parse(input);
      if(request.action==='invoke'&&request.source==='asset'){
        if(!capabilities.includes(RESIDENT_ARTICULATION)||!request.actor||!request.partName||Object.keys(request.args).length)
          throw sceneError('ACTION_UNSUPPORTED');
        const record=world.store.has(request.target)?world.store.get(request.target):null;
        const authorize=()=>{
          if(!record||!world.store.has(request.target)||world.store.get(request.target)!==record||
            record.assetId!==expectedAssetId||!residentArticulationHints(record).some(h=>h.name===request.name&&h.partName===request.partName)||
            !world.physics?.getArticulationState(request.target,request.partName))
            throw sceneError('ROLE_TARGET_UNAVAILABLE');
          if(!world.agents?.canSee(request.actor,request.target,{view:'actor'})?.visible)
            throw sceneError('ROLE_TARGET_UNAVAILABLE');
        };
        assertIdle(); authorize();
        // Same physical executor as owner; no path into attached Project read callbacks.
        return startPhysicalCapability(request,{source:'asset',partName:request.partName},{authorize});
      }
      if(request.action==='invoke'&&request.source==='project'&&expectedDeviceBinding){
        if(!capabilities.includes(RESIDENT_DEVICE)||!request.actor||request.partName)throw sceneError('ACTION_UNSUPPORTED');
        const authorize=()=>{
          if(!world.agents?.canSee(request.actor,request.target,{view:'actor'})?.visible)
            throw sceneError('ROLE_TARGET_UNAVAILABLE');
          return world.projectCapabilities.authorizeResidentDevice(request,expectedDeviceBinding);
        };
        assertIdle(); const policy=authorize();
        return startProjectAction(request,{requireVerification:true,authorize,verify:value=>verifiedResidentDeviceResult(policy,value)});
      }
      if(request.action==='invoke'&&request.source==='project'&&['sit','stand'].includes(request.name)){
        if(!request.actor||request.partName||Object.keys(request.args).length||!world.projectCapabilities.allowsActorAction(request.target,request.name,request.actor))throw sceneError('ACTION_UNSUPPORTED');
        if(request.name==='sit'&&!world.agents?.canSee(request.actor,request.target,{view:'actor'})?.visible)throw sceneError('ROLE_TARGET_UNAVAILABLE');
        assertIdle();
        const {capability}=resolveCapability(world,request);
        if(capability.executor!=='project-action')throw sceneError('ACTION_UNSUPPORTED');
        return startProjectAction(request,{requireVerification:true});
      }
      let args=request;
      if(request.action==='invoke'&&request.source==='native-physics'&&['pickup','place'].includes(request.name)){
        const {capability}=resolveCapability(world,request);
        if(capability.source!=='native-physics')throw sceneError('ACTION_UNSUPPORTED');
        args=legacyPhysicalRequest(request);
      }
      if(!['navigate','navigate_route','pickup','place'].includes(args.action)||!args.actor)throw sceneError('ACTION_UNSUPPORTED');
      const heldId=world.interactions.heldByAgent(args.actor);
      const managed=id=>id&&world.entities?.get(id)?.source!=='native';
      const recordFor=(id,binding)=>{
        if(!managed(id)&&binding==null)return null;
        const record=managed(id)&&world.store.has(id)&&world.store.get(id);
        if(!capabilities.includes(RESIDENT_CARRY)||!record||record.active===false||carryBinding(record)!==binding)
          throw sceneError('ROLE_TARGET_UNAVAILABLE');
        return record;
      };
      const targetRecord=recordFor(args.target,expectedCarryTarget),heldRecord=recordFor(heldId,expectedCarryHeld);
      const current=(id,record)=>!record||(world.store.has(id)&&world.store.get(id)===record&&record.active!==false);
      const stillCurrent=()=>current(args.target,targetRecord)&&current(heldId,heldRecord);
      if(targetRecord){
        if(!world.agents.canSee(args.actor,args.target,{view:'actor'}).visible||
          !residentCarryHints(world,args.actor,args.target,targetRecord).some(h=>h.name===args.action&&
            (args.action!=='place'||h.surfaceIds.includes(args.surfaceId))))throw sceneError('ROLE_TARGET_UNAVAILABLE');
      }
      const source=targetRecord||heldRecord?'managed-physics':'native-physics';
      return startActorJob(args, {heldId, stillCurrent, source});
    },
    getJob(key) {
      const job = getJob(key);
      if(closed || world.disposed || job.status!=='quarantined')assertOpen();
      return structuredClone({ id: job.id, status: job.status, result: job.result });
    },
    async waitJob(key) {
      const job = getJob(key);
      if(closed || world.disposed || job.status!=='quarantined')assertOpen();
      await job.promise;
      return controller.getJob(key);
    },
    cancelJob(key) {
      assertOpen();
      const job = getJob(key);
      requestCancel(job);
      return { id: job.id, status: job.status, cancellationRequested: Boolean(job.cancelled) };
    }
  };

  function startActorJob(args, {heldId, stillCurrent, source, revisable = false}) {
    const route = args.action === 'navigate_route', navigation = route || args.action === 'navigate';
    const admission = actorBatch.admit(args);
    try {
      const movement = revisable ? createSceneActorMovement(world, args, admission) : null;
      const current = movement?.isCurrent ?? stillCurrent;
      const started = startJob({
        immediate:true, cooperativeCancel:true, cancelAction:admission.cancel,
        execute:job => admission.run(options => {
          if (!current()) return {status:'unverified', verified:false};
          if (movement) return world.locomotion.follow(args.actor, movement.goal, options);
          const scoped = {...options, deferEvidence:true, evidenceSource:source};
          if (route) return executeNavigationRoute(args, heldId, job, scoped);
          if (navigation && !heldId) return world.locomotion.navigate(args.actor, args.position, options);
          return executePhysicalCarry(args, heldId, job, scoped);
        }, value => {
          if (current()) recheckActorBatch(route ? {...args, action:'navigate'} : args, heldId, job, value);
          else Object.assign(value, {status:'unverified', verified:false, physicsVerified:false, targetReached:false});
        }),
        settle:(value, job) => {
          // Cancellation may win before the first route is even requested.
          if (movement && value.revision == null) Object.assign(value, movement.goal.receipt());
          const verified = !job.cancelled && (navigation && !heldId
            ? value.status === 'arrived' && value.targetReached === true : value.verified === true);
          if (verified && (args.target || heldId)) recordInteractionEvidence(world, {
            targetId:navigation ? heldId : args.target, capability:navigation ? 'CARRY' : args.action.toUpperCase(),
            verified, source, commandId:job.id, result:value
          });
          return {status:verified ? 'succeeded' : 'failed', verification:{status:verified ? 'verified' : 'unverified', evidence:value},
            outcome:{state:verified ? 'verified' : 'failed', verified, physicsVerified:verified && value.physicsVerified === true}};
        }
      });
      return movement ? movement.bind(started.id, controller.cancelJob, getJob(started.id).promise) : started;
    } catch (error) {
      admission.release();
      throw error;
    }
  }

  function clearTimers(job) {
    clearTimeout(job.graceTimer);
    clearTimeout(job.timer);
  }

  // Terminalize before aborting: callbacks may reenter the Scene.
  // A closed/quarantined world cannot publish a late verification receipt.
  function terminate(job, status, code) {
    if (job.status !== 'running') return;
    job.cancelled = true;
    job.status = status;
    clearTimers(job);
    job.result = result('interact', null, { status, mutation:'unknown',
      verification:{status:'unverified'}, diagnostics:[{code}] });
    setJobBusy(job,false);
    job.cancelAction?.();
    job.controller?.abort();
    job.releaseWaiter();
  }

  function terminateRunning(status, code) {
    for (const job of jobs.values()) terminate(job, status, code);
  }

  function requestCancel(job) {
    if (job.status !== 'running') return;
    if (closed || world.disposed) return terminate(job, 'cancelled', 'SCENE_CLOSED');
    if (world.faultCode) return terminate(job, 'quarantined', 'PROJECT_RUNTIME_QUARANTINED');
    if(job.cancelAction&&job.cancelAction()===false)return;
    job.cancelled = true;
    job.controller?.abort();
    if (job.controller && !job.graceTimer && job.status === 'running') {
      job.graceTimer = setTimeout(() => {
        if (job.status !== 'running') return;
        quarantine?.();
        terminate(job, 'quarantined', 'PROJECT_RUNTIME_QUARANTINED');
      }, 250);
      job.graceTimer.unref?.();
    }
    if (!job.controller && !job.cooperativeCancel) cancelPending();
  }

  function startPortalAction({actor,portalId}){
    return startJob({immediate:true,cooperativeCancel:true,commitWinsCancellation:true,
      execute:job=>world.commands.traversePortal(actor,portalId,{isCancelled:()=>job.cancelled}),
      settle:(value,job)=>{
        const outcome=tools.executionPolicy('traversePortal',value).outcome;
        const verified=!job.cancelled&&outcome.verified===true;
        return {status:verified?'succeeded':'failed',verification:{status:verified?'verified':'unverified',evidence:value},outcome:{...outcome,verified,physicsVerified:verified&&value.physicsVerified===true}};
      }
    });
  }

  // The historical intent-based API continues to use its existing runtime
  // commands, actor checks, policy and verification semantics unchanged.
  function startLegacyAction(args) {
    const nativeAction = args.action === 'activate';
    if (nativeAction && !actors().agents.some(agent => agent.id === args.actor)) throw sceneError('ACTOR_NOT_AGENT');
    if (nativeAction && !world.environment?.interactions?.some(item =>
      item.id === args.target && typeof item.activate === 'function')) throw sceneError('INTERACTION_UNAVAILABLE');
    const contract = 'target' in args ? world.affordances?.get?.(args.target) : null;
    const worldAction = Boolean(contract) && !nativeAction;
    if (worldAction && !contract.actions.includes(args.action)) throw sceneError('ACTION_UNSUPPORTED');
    if (!contract && ['turn_on', 'turn_off', 'pull_out', 'return', 'write'].includes(args.action)) throw sceneError('ACTION_UNSUPPORTED');

    const [skill, params] = args.action === 'navigate' ? ['navigateTo', { id:args.actor, end:args.position }]
      : args.action === 'pickup' ? ['approachAndPickup', { actorId:args.actor, targetId:args.target }]
      : args.action === 'place' ? ['approachAndPlace', { actorId:args.actor, supportId:args.target, surfaceId:args.surfaceId }]
      : ['approachAndInteract', { actorId:args.actor, targetId:args.target, action:args.action, partName:args.partName }];
    const physical = physicalActions.has(args.action);
    const nativePhysical=physical&&world.entities?.get(args.target)?.source==='native';
    const heldId=world.interactions?.heldByAgent?.(args.actor);
    const nativeTarget=world.entities?.get(args.target)?.source==='native';
    const nativeHeld=world.entities?.get(heldId)?.source==='native';
    const nativeCarry=(args.action==='pickup'&&nativeTarget)||
      (args.action==='place'&&(nativeTarget||nativeHeld))||
      (['navigate','drop'].includes(args.action)&&nativeHeld);
    if(args.action==='drop'&&!nativeCarry)throw sceneError('ACTION_UNSUPPORTED');
    if(nativeCarry)return startNativeCarry(args,heldId);

    return startJob({
      immediate: true, // Keep legacy tools.call synchronous for existing integrations.
      execute: job => nativeAction ? world.mutate('scene:native-activate', () =>
        world.commands.activateEnvironmentInteraction(args.target, { actorId:args.actor, requireReach:true }))
        : worldAction ? world.mutate('scene:world-action:' + args.action, () =>
          world.commands.executeAffordance({
            targetId:args.target, actorId:args.actor, action:args.action, args:args.args || {}
          }, { approach:true }))
        : nativePhysical ? nativeMutation('scene:native-physics:'+args.action,async()=>{
          clearInteractionEvidenceForTarget(world,args.target,{source:'native-physics',capability:args.action,partName:args.args?.part});
          const value=await world.interactions.manipulate(args.actor,args.target,args.action,args.args);
          if(!job.cancelled&&value.verified)recordInteractionEvidence(world,{targetId:args.target,
            capability:args.action.toUpperCase(),verified:true,source:'native-physics',commandId:job.id,result:value,partName:args.args?.part});
          return {...value,source:'native-physics'};
        }) : physical ? world.mutate('scene:' + args.action, async () => {
          const value = await world.interactions.manipulate(args.actor, args.target, args.action, args.args);
          recordInteractionEvidence(world, {
            targetId:args.target, capability:args.action.toUpperCase(), verified:value.verified,
            source:'scene-api', commandId:job.id, result:value
          });
          return value;
        }) : tools.call(skill, params),
      settle: (value, job) => {
        const activated = nativeAction && value.status === 'environment-interaction-activated';
        const outcome = nativeAction
          ? { state:value.verified === true ? 'verified' : activated ? 'unverified' : 'failed', verified:value.verified === true, physicsVerified:false }
          : worldAction
          ? { state:value.status === 'world-action-completed' && value.verified === true ? 'verified' : 'failed', verified:value.status === 'world-action-completed' && value.verified === true, physicsVerified:false }
          : physical ? { state:!job.cancelled&&value.verified ? 'verified' : 'failed', verified:!job.cancelled&&value.verified === true,
            ...(nativePhysical?{physicsVerified:!job.cancelled&&value.physicsVerified===true}:{}) }
          : tools.executionPolicy(skill, value).outcome;
        return {
          status:outcome.verified || activated ? 'succeeded' : 'failed',
          verification:{ status:!job.cancelled && outcome.verified ? 'verified' : 'unverified', evidence:value },
          outcome
        };
      }
    });
  }

  async function nativeMutation(label,execute){
    const before=world.history.undoStack.at(-1);
    try{
      const value=await world.mutate(label,execute);
      const recorded=world.history.undoStack.at(-1)!==before;
      return {...value,historyRecorded:recorded};
    }finally{
      if(world.history.undoStack.at(-1)===before)onProjectAction();
    }
  }

  async function executePhysicalCarry(args,heldId,job,options={}){
    const {actor,target,action}=args;
    const receiptTarget=action==='navigate'?heldId:target;
    const receiptCapability=action==='navigate'?'CARRY':action.toUpperCase();
    const source=options.evidenceSource??'native-physics';
    clearInteractionEvidenceForTarget(world,receiptTarget,{source,capability:receiptCapability});
    if(job.cancelled)return {status:'cancelled',verified:false};
    let value,verified=false,physicsVerified=false;
    if(action==='pickup'){
      value=await world.interactions.approachAndPickup(actor,target,options);
      verified=value.status==='held'&&world.interactions.heldByAgent(actor)===target&&world.physics.manipulationBody(target).body==='kinematic';
    }else if(action==='navigate'){
      value=await world.locomotion.navigate(actor,args.position,options);
      const carry=world.interactions.carryStatus(actor);
      const anchor=world.physics.anchorPose(actor,world.interactions.holdAnchor(actor));
      const position=world.physics.getPosition(heldId);
      const anchorError=anchor&&position?Math.hypot(...position.map((n,i)=>n-anchor.position[i])):null;
      verified=value.status==='arrived'&&value.targetReached===true&&carry.targetId===heldId&&anchorError!=null&&anchorError<=.12;
      value={...value,actorId:actor,heldId,carry,anchorError,evidenceKind:'kinematic-anchor'};
    }else if(action==='place'){
      value=await world.interactions.approachAndPlace(actor,target,{...options,surfaceId:args.surfaceId,requireSupportContact:true});
      verified=value.status==='placed'&&value.settled===true&&value.supportVerified===true&&value.support?.contactVerified===true;
      physicsVerified=verified;
    }else if(action==='drop'){
      if(heldId!==target)throw sceneError('NOT_HOLDING_OBJECT');
      value=await world.interactions.dropHeld(actor);
      verified=value.status==='dropped'&&value.released===true&&value.settled===true;
      physicsVerified=verified;
    }
    verified=verified&&!job.cancelled;physicsVerified=physicsVerified&&verified;
    const evidenceKind=action==='place'?'solver-contact+spatial-geometry':action==='drop'?'dynamic-settle':'kinematic-anchor';
    const result={...value,evidenceKind,verified,physicsVerified,graspVerified:false,source};
    if(verified&&!options.deferEvidence)recordInteractionEvidence(world,{targetId:receiptTarget,capability:receiptCapability,
      verified,source,commandId:job.id,result});
    return result;
  }

  // A sequence is one bounded job and one movement owner, not early success
  // receipts. Every leg is replanned from the measured current pose.
  async function executeNavigationRoute(args,heldId,job,options){
    const legs=[],deadline=world.simulation.tick+2700;
    const stop=(reason,last={})=>({...last,status:'blocked',verified:false,physicsVerified:false,reason,legs,completedLegs:legs.filter(l=>l.verified).length,requestedLegs:args.positions.length});
    for(const position of args.positions){
      if(job.cancelled||options.signal.aborted)return stop('ACTION_CANCELLED');
      const remaining=(deadline-world.simulation.tick)/60;
      if(remaining<=0)return stop('ROUTE_TIMEOUT');
      const opts={...options,timeout:remaining,deferEvidence:true};
      const value=heldId?await executePhysicalCarry({action:'navigate',actor:args.actor,position},heldId,job,opts)
        :await world.locomotion.navigate(args.actor,position,opts);
      const verified=!job.cancelled&&(heldId?value.verified===true:value.status==='arrived'&&value.targetReached===true);
      legs.push({target:position,status:value.status,verified,position:value.position??null,targetReached:value.targetReached===true,projectedReached:value.projectedReached===true,projectedTarget:value.projectedTarget??null,arrivalTolerance:value.arrivalTolerance,...(value.reason?{reason:value.reason}:{})});
      if(!verified)return stop(value.reason||'ROUTE_LEG_FAILED',value);
    }
    const last=legs.at(-1);
    return {status:'arrived',targetReached:true,verified:true,physicsVerified:false,target:last.target,position:last.position,projectedReached:last.projectedReached,projectedTarget:last.projectedTarget,arrivalTolerance:last.arrivalTolerance,actorId:args.actor,heldId,
      ...(heldId?{evidenceKind:'kinematic-anchor',graspVerified:false}:{}),legs,completedLegs:legs.length,requestedLegs:args.positions.length};
  }

  // A peer may still be moving after this member finished. Validate the
  // committed shared state, not only an earlier member's completion sample.
  function recheckActorBatch(args,heldId,job,value){
    if(job.cancelled)return;
    const {actor,target,action}=args;
    let valid=true;
    if(action==='navigate'&&value.status==='arrived'){
      const position=world.physics.getPosition(actor),end=value.position;
      const requested=value.target||args.position||value.legs?.at(-1)?.target;
      const evidence=arrivalEvidence(position,requested,{end:{snapped:value.projectedTarget}},value.arrivalTolerance?.horizontal);
      // Still require the original cohort displacement guard, but do not
      // let it widen the requested target's allowed arrival error.
      valid=evidence.targetReached&&Boolean(position&&end&&Math.hypot(position[0]-end[0],position[2]-end[2])<=.22&&Math.abs(position[1]-end[1])<=.42);
      Object.assign(value,evidence,{position:position?.map(n=>Number(n.toFixed(4)))||null});
      if(heldId&&valid){
        const held=world.physics.getPosition(heldId),anchor=world.physics.anchorPose(actor,world.interactions.holdAnchor(actor));
        valid=world.interactions.heldByAgent(actor)===heldId&&Boolean(held&&anchor&&Math.hypot(...held.map((n,i)=>n-anchor.position[i]))<=.12);
      }
    }else if(action==='pickup'&&value.verified){
      valid=world.interactions.heldByAgent(actor)===target&&world.physics.manipulationBody(target)?.body==='kinematic';
    }else if(action==='place'&&value.verified){
      valid=!world.interactions.heldByAgent(actor)&&world.semantic.relation({subject:heldId,predicate:'ON',object:target,surfaceId:args.surfaceId||value.support?.surfaceId}).truth==='true'&&nativeSupportContacts(world.physics,heldId,target).length>0;
    }
    if(!valid){
      value.verified=false;value.physicsVerified=false;value.status='unverified';value.reason='COHORT_POSTCONDITION_CHANGED';
      if(action==='navigate')value.targetReached=false;
    }
  }

  function startNativeCarry(args,heldId){
    return startJob({execute:job=>nativeMutation('scene:native-carry:'+args.action,()=>executePhysicalCarry(args,heldId,job)),
      settle:(value,job)=>{
        const verified=!job.cancelled&&value.verified===true;
        return {status:verified?'succeeded':'failed',verification:{status:verified?'verified':'unverified',evidence:value},
          outcome:{state:verified?'verified':'failed',verified,physicsVerified:verified&&value.physicsVerified===true}};
      }
    });
  }

  // Each capability declares an executor; only the legacy adapter translates
  // historical action names. New Code Project, environment and joint names
  // never need a new branch in the Scene dispatcher.
  const invocationExecutors = new Map([
    ['project-action', request => startProjectAction(request)],
    ['world-action', request => {
      if (!request.actor) throw sceneError('ACTOR_REQUIRED');
      return startRuntimeCapability({ ...request, source:'environment' }, () =>
        world.commands.executeAffordance({
          targetId:request.target, actorId:request.actor, action:request.name, args:request.args
        }, { approach:true }),
        value => value?.status === 'world-action-completed' && value.verified === true);
    }],
    ['interaction', (request, capability) => startPhysicalCapability(request, capability)]
  ]);

  function startInvocation(request) {
    const { capability } = resolveCapability(world, request);
    const executor = invocationExecutors.get(capability.executor);
    if (!executor) throw sceneError('ACTION_EXECUTOR_UNAVAILABLE');
    return executor(request, capability);
  }

  function startPhysicalCapability(request, capability, {authorize}={}) {
    const { target, name, actor, args = {} } = request;
    if (!actor) throw sceneError('ACTOR_REQUIRED');
    if(capability.source==='native-physics'){
      if(capability.partName&&args.part&&args.part!==capability.partName)throw sceneError('ACTION_PART_MISMATCH');
      return controller.interact(legacyPhysicalRequest({...request,partName:capability.partName||request.partName}));
    }
    const record = world.store.get(target);
    // Contract membership, not the verb, identifies a physically articulated
    // action. This includes open/close and previously unknown semantic verbs.
    const contract = capability.partName && world.interactions.interactionContracts(record).contracts.find(item =>
      item.action === name && item.target.partName === capability.partName);
    if (!contract) return controller.interact(legacyPhysicalRequest(request));
    if (Object.keys(args).length) throw sceneError('ACTION_ARGUMENTS_UNSUPPORTED');
    return startRuntimeCapability({ ...request, source:'asset' }, async () => {
      authorize?.(); // Recheck at the world mutation boundary.
      // This accepted attempt supersedes a previous proof of this same action.
      // A failed motor retry cannot be accepted using an earlier successful receipt.
      clearInteractionEvidenceForTarget(world,target,{source:'physical-articulation',capability:name,partName:capability.partName});
      const value = await world.commands.approachAndInteract(actor, target, name, { partName:capability.partName });
      const verified = verifyInteractionResult(contract, { ...value, part:value.partName }).verified;
      return { ...value, verified, physicsVerified:verified, evidenceKind:'joint-motor' };
    }, value => value?.verified === true);
  }

  function startRuntimeCapability({ target, name, source }, execute, verify) {
    return startJob({
      execute: () => world.mutate('scene:invoke:' + name, execute),
      settle: (value, job) => {
        const verified = !job.cancelled && verify(value) === true;
        if (verified) recordInteractionEvidence(world, {
          targetId:target, capability:name.toUpperCase(), verified:true,
          source: source === 'asset' ? 'physical-articulation' : 'environment',
          partName:source === 'asset' ? value.partName : null,
          commandId:job.id, result:value
        });
        return {
          status:verified ? 'succeeded' : 'failed',
          verification:{ status:verified ? 'verified' : 'unverified', evidence:value },
          outcome:{ state:verified ? 'verified' : 'failed', verified,
            physicsVerified:source === 'asset' && verified && value.physicsVerified === true }
        };
      }
    });
  }

  function startProjectAction(args,{requireVerification=false,authorize,verify}={}) {
    return startJob({
      abortable:true,
      timeoutMs:world.projectCapabilities.timeoutFor(args.target, args.name),
      execute:job => {
        if(authorize){
          authorize();
          clearInteractionEvidenceForTarget(world,args.target,{source:'project-defined',capability:args.name});
        }
        return world.projectCapabilities.execute(args, { signal:job.controller.signal });
      },
      settle:(value, job) => {
        const verified = !job.cancelled && value.verified && (!verify||verify(value));
        if (verified) recordInteractionEvidence(world, {
          targetId:args.target, capability:args.name.toUpperCase(), verified:true,
          source:'project-defined', commandId:job.id, result:value
        });
        onProjectAction();
        return {
          status:requireVerification&&!verified?'failed':'succeeded',
          verification:{ status:verified ? 'verified' : 'unverified', evidence:value.evidence },
          outcome:{ state:job.cancelled ? 'unverified' : verified ? 'verified' : value.verificationRequested ? 'unverified' : 'accepted',
            verified, physicsVerified:false }
        };
      }
    });
  }

  function startJob({ execute, settle, timeoutMs = 60_000, abortable = false, immediate = false, cooperativeCancel=false,commitWinsCancellation=false,cancelAction=null }) {
    if (jobs.size >= 128) {
      const terminal = [...jobs].find(([, item]) => item.status !== 'running');
      if (terminal) jobs.delete(terminal[0]);
      else throw sceneError('JOB_LIMIT');
    }
    const job = { id:'job_' + crypto.randomUUID(), status:'running', result:null,cooperativeCancel,cancelAction };
    if (abortable) job.controller = new AbortController();
    const terminated = new Promise(resolve => { job.releaseWaiter = resolve; });
    jobs.set(job.id, job);
    setJobBusy(job,true);
    let pending;
    try {
      pending = immediate ? Promise.resolve(execute(job)) : Promise.resolve().then(() => execute(job));
    } catch (error) {
      pending = Promise.reject(error);
    }
    const completionPromise = pending.then(value => {
      if(job.status!=='running')return;
      // Cancellation cannot undo an already committed atomic portal action.
      if(commitWinsCancellation&&value?.committed===true)job.cancelled=false;
      const completion = settle(value, job);
      job.status = job.cancelled ? 'cancelled' : completion.status;
      job.result = result('interact', value, { ...completion, status:job.status });
    }).catch(error => {
      if(job.status!=='running')return;
      if(error?.projectMutation)onProjectAction();
      job.status = job.cancelled ? 'cancelled' : 'failed';
      job.result = result('interact', error?.projectMutation || null, {
        status:job.status, ...(error?.projectMutation ? {mutation:error.projectMutation.mutation} : {}),
        ...(abortable ? { verification:{ status:'unverified', evidence:null } } : {}),
        diagnostics:[diagnostic(error)]
      });
    }).finally(() => {
      clearTimers(job);
      setJobBusy(job,false);
    });
    job.promise = Promise.race([completionPromise, terminated]);
    if (timeoutMs != null && job.status === 'running') {
      job.timer = setTimeout(() => requestCancel(job), timeoutMs);
      job.timer.unref?.();
    }
    return { id:job.id, status:job.status };
  }

  function getJob(key) {
    const job = jobs.get(key);
    if (!job) throw sceneError('JOB_NOT_FOUND');
    return job;
  }
  const stopDisposing = world.events?.on('world.disposing', () => dispose());
  const stopQuarantined = world.events?.on('world.quarantined', () => terminateRunning('quarantined', 'PROJECT_RUNTIME_QUARANTINED'));
  function dispose() {
    if (closed) return;
    closed = true;
    stopDisposing?.();
    stopQuarantined?.();
    terminateRunning('cancelled', 'SCENE_CLOSED');
  }
  return { ...controller, cancelPending, dispose };
}
