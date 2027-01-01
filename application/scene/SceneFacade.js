import { scenePose } from '../../modules/world/runtime/ObjectTransform.js';
import { bindManagedHost,releaseManagedHost } from './ManagedHostBindings.js';
import { createSceneEditService, spawnSceneModel } from './SceneEditService.js';
import { describeCapabilities, inspectCapabilities } from './CapabilityResolver.js';
import { createSceneJobController } from './SceneJobController.js';
import { createScenePersistence } from './ScenePersistence.js';
import { restoreCheckpointKey } from './ManagedCheckpoint.js';
import { sceneError, sceneInteractionSchema, scenePerceptionSchema } from './SceneContracts.js';
import { createSceneLifecycle } from './SceneLifecycle.js';
import { createSceneDisplays } from './SceneDisplays.js';
import { expectedSceneRevision, physicsInspectInput } from './SceneControlContracts.js';
import { SCENE_LEGACY_SKILLS } from './SceneSkillNames.js';
import * as z from 'zod/v4';
import { AudioListener, Quaternion, Vector3 } from 'three';
import { AudioSystem } from '../../modules/world/runtime/systems/AudioSystem.js';
import { planProjectActionRoute } from '../../modules/world/runtime/ActionRoute.js';
import { navigationRecoveryCandidate } from '../../modules/world/runtime/systems/NavigationSystem.js';
import { nativePhysicalTarget } from '../../modules/world/runtime/interaction/NativePhysicalTarget.js';
import { findProjectEnvironment } from '../../modules/world/content/environments.js';
import {projectEnvironmentDependency} from '../../modules/world/spec/EnvironmentProvider.js';
import {builtinEnvironmentPlugins} from './WorldIO.js';
import { StyleSystem } from '../../modules/rendering/style/StyleSystem.js';
import { compileWorldAcceptance, evaluateWorldAcceptance } from '../../modules/world/verification/WorldAcceptance.js';
import { AgentTools } from '../AgentTools.js';
import { parseSceneProject, sceneObjectIdSchema as id } from './SceneProject.js';

export { sceneError, sceneAgentModelSchema, sceneInteractionSchema } from './SceneContracts.js';
export { SCENE_LEGACY_SKILLS } from './SceneSkillNames.js';

const services = new WeakMap();
const facadeSkills = ['verifyScene', 'observeScene', 'interactScene', 'planSceneTask','diagnoseSceneNavigation'];

/** One application service per existing Runtime. No entity or asset cache. */
export function createSceneFacade(world, { ownsWorld = false, name = 'Untitled World', codeExecutor = null, codeGLTFLoader = undefined, lifecycle = null, nativeEditables = null, hasPurposeRecipe, plugins } = {}) {
  if (world.disposed) throw sceneError('SCENE_CLOSED');
  if (services.has(world)) return services.get(world);
  lifecycle ||= createSceneLifecycle(world);
  let selectedActor = null;
  const tools = new AgentTools(world, { profile: 'builder', source: 'scene-api' });
  const styles = new StyleSystem({ scene: world.scene, events: world.events, getRenderer: () => world.rendering?.renderer, getCamera: () => world.rendering?.camera });
  world.styleSystem=styles;
  world.rendering?.attachStyleSystem?.(styles);
  const { assertOpen, assertIdle, exclusive, result } = lifecycle;
  const displays=createSceneDisplays(world,assertOpen);
  const edit = createSceneEditService(world, { exclusive, assertOpen, assertIdle, getRevision: lifecycle.getRevision, result, codeExecutor, codeGLTFLoader, nativeEditables, hasPurposeRecipe });
  const jobController = createSceneJobController(world, { tools, assertOpen, assertIdle, setBusy: lifecycle.setBusy, quarantine:lifecycle.quarantine, actors: () => facade.actors(), onProjectAction: () => { lifecycle.incrementRevision(); }, result });
  const persistence = createScenePersistence(world, { name, styles, assertIdle, exclusive, result, managed:ownsWorld, plugins });
  const withListingCapabilities = (listing, actor) => ({ ...listing,
    entities:listing.entities.map(entry => {
      const combined = (world.store.has(entry.id) || world.entities?.get(entry.id)?.source==='native') && world.projectCapabilities.has(entry.id)
        ? inspectCapabilities(world, entry.id, {actor}) : null;
      return { ...entry, capabilities:combined?.capabilities || describeCapabilities(entry),
        ...(combined?.providers ? {
          providers:combined.providers, state:combined.state,
          stateProviders:combined.stateProviders, stateConflicts:combined.stateConflicts
        } : {}),
        ...(combined?.physics?{physics:combined.physics,actions:combined.actions}:{}),
        ...(world.thermal.has(entry.id) ? {simulation:world.thermal.inspect(entry.id)} : {}) };
    }) });
  const navigationStart = actor => {
    const record = world.store.has(actor) ? world.store.get(actor) : null;
    if (record?.manifest?.type !== 'agent') throw sceneError('ACTOR_NOT_AGENT');
    const start = record.active !== false && world.physics.getPosition(actor);
    if (!start) throw sceneError('ACTOR_PHYSICS_UNAVAILABLE');
    if (!world.navigation) throw sceneError('NAVIGATION_UNAVAILABLE');
    return start;
  };
  let activeView = null, activePlugin = null;
  const facade = {
    getLifecycleState: lifecycle.getState,
    attachDisplay: options=>displays.attach(options),
    getRevision() { assertOpen(); return lifecycle.getRevision(); },
    captureProjectState(capture) { return exclusive(capture); },
    registerEntity(definition) { assertOpen(); world.assertWritable(); return world.projectCapabilities.registerEntity(definition); },
    registerAction(definition) { assertOpen(); world.assertWritable(); return world.projectCapabilities.registerAction(definition); },
    // Trusted local host API. Audio is created only by an explicit browser user gesture.
    async enableSpatialAudio(target,options={}) {
      assertIdle(); world.assertWritable();
      const record=world.store.get(target);
      if(!record || record.active===false)throw sceneError('AUDIO_ENTITY_NOT_FOUND');
      const camera=world.rendering?.camera;
      if(!camera)throw sceneError('AUDIO_RENDERING_REQUIRED');
      if(!world.audio){
        const listener=new AudioListener();
        camera.add(listener);
        try{world.audio=new AudioSystem({entities:world.entities,listener});}
        catch(error){listener.removeFromParent();throw error;}
        world.events.on('world.disposing',()=>listener.removeFromParent());
      }
      await world.audio.context.resume();
      assertOpen(); world.assertWritable();
      if(world.store.get(target)!==record || record.active===false)throw sceneError('AUDIO_ENTITY_CHANGED');
      const audio=world.audio,owned=!audio.emitters.has(target);
      if(owned)audio.registerEmitter(target,record.object,options);
      let released=false;
      const release=()=>{if(released)return;released=true;
        if(owned && audio.emitters.get(target)?.object===record.object)audio.unregisterEmitter(target);
      };
      return {audio,listener:audio.listener,object:record.object,release};
    },
    subscribeSimulationStep(listener) {
      assertOpen();
      const remove=world.simulation.subscribeStep(listener);
      const release=world.events.on('world.disposing',remove);
      return ()=>{remove();release();};
    },
    registerStateMachine(definition) { assertOpen(); world.assertWritable(); return world.projectCapabilities.registerStateMachine(definition); },
    actors() {
      assertOpen();
      const agents=world.store.list().filter(([,record])=>record.manifest?.type==='agent').map(([id])=>({id,position:world.physics.getPosition(id)}));
      return {agents,selected:agents.some(agent=>agent.id===selectedActor)?selectedActor:agents.length===1?agents[0].id:null};
    },
    listPortals(){assertOpen();return world.queries?.listPortals?.()||[];},
    observeAgents(input){assertOpen();const {actorIds,...options}=scenePerceptionSchema.parse(input);return world.queries.observeAgents(actorIds,options);},
    selectActor(actor) {
      assertIdle();id.parse(actor);
      if(!facade.actors().agents.some(agent=>agent.id===actor))throw sceneError('ACTOR_NOT_AGENT');
      selectedActor=actor;world.events.emit('scene.actor.selected',{actor});return facade.actors();
    },
    async previewNavigation(input) {
      const {actor,position}=z.object({actor:id,position:z.tuple([z.number().finite(),z.number().finite(),z.number().finite()])}).strict().parse(input);
      return exclusive(async()=>{
        const start=navigationStart(actor);
        const revision=lifecycle.getRevision();
        const route=await world.navigation.findPath(start,position);
        return {...route,actor,position,revision};
      });
    },
    async diagnoseNavigation(input){
      const {actor,position}=z.object({actor:id,position:z.tuple([z.number().finite(),z.number().finite(),z.number().finite()])}).strict().parse(input);
      return exclusive(async()=>{
        const start=navigationStart(actor);
        const revision=lifecycle.getRevision();
        const diagnosis=await world.navigation.suggestActions(start,position);
        const candidates=[];
        for(const candidate of diagnosis.candidates){
          const source=candidate.source||'asset';
          const capability=inspectCapabilities(world,candidate.objectId,{actor})?.capabilities.find(c=>
            c.name===candidate.action&&c.partName===candidate.partName&&c.source===source);
          let actorEligibility={eligible:Boolean(capability&&(capability.available===true||capability.canApproach)),
            reason:capability?.reason||(!capability?'ACTION_UNSUPPORTED':null),approachChecked:false};
          if(source==='native-physics'&&actorEligibility.eligible&&navigationRecoveryCandidate(candidate)){
            const pose=await world.interactions.previewNativeJointApproach(actor,candidate.objectId,candidate.action,candidate.partName);
            actorEligibility={eligible:Boolean(pose),reason:pose?null:'NO_INTERACTION_POSE',approachChecked:true,
              ...(pose?{pose:{position:pose.position,routeCost:pose.routeCost}}:{})};
          }
          candidates.push({...candidate,actorEligibility});
        }
        const chosen=candidates.find(c=>navigationRecoveryCandidate(c)&&c.actorEligibility.eligible);
        const interaction=chosen?{action:'invoke',actor,target:chosen.objectId,source:chosen.source||'asset',name:chosen.action,
          partName:chosen.partName,args:chosen.source==='native-physics'?{target:chosen.target}:{}}:null;
        const actionRoute=world.projectCapabilities.hasNavigationLinks()?await planProjectActionRoute(world,actor,position):null;
        return {...diagnosis,actor,position,revision,candidates,...(actionRoute?{actionRoute}:{}),status:chosen?'action-candidate':diagnosis.status==='action-candidate'?'blocked':diagnosis.status,
          recommendation:interaction?{interaction,provisional:true,then:{actor,position},
            ...(chosen.counterfactual.progress?{progress:chosen.counterfactual.progress}:{}),
            instruction:chosen.counterfactual.progress
              ?'This action may extend the reachable route, but the destination remains blocked. Execute only for the authorized goal; verify the actual joint action, re-observe and diagnose again.'
              :'Execute the discovered action for the authorized task goal; re-observe and re-query the real route after execution.'}:null};
      });
    },
    inspectPhysics(input) {
      const {id}=physicsInspectInput.parse(input);
      assertIdle();
      const {store,entities,physics}=world;
      const managed=store.has(id) ? store.get(id) : null;
      const native=entities?.get(id)?.source==='native';
      if(!managed&&!native) throw sceneError('OBJECT_NOT_FOUND');
      if(managed?.active===false) throw sceneError('OBJECT_INACTIVE');
      if(native&&!nativePhysicalTarget(entities,physics,id)) throw sceneError('PHYSICS_TARGET_UNAVAILABLE');
      const visual=managed?.manifest.capabilityLevel==='visual' ? managed.object : null;
      const position=physics.getPosition(id) ?? visual?.getWorldPosition(new Vector3()).toArray();
      const quaternion=physics.getRotation(id) ?? visual?.getWorldQuaternion(new Quaternion()).toArray();
      if(!position||!quaternion) throw sceneError('PHYSICS_TARGET_UNAVAILABLE');
      const {registered,body,colliderCount}=physics.manipulationBody(id);
      // A transform-only entry has a pose but no solver motion. Never present
      // synthesized zeros as evidence of sleeping or immobility.
      const motion=registered ? physics.getMotion(id) : null;
      return {id,revision:lifecycle.getRevision(),tick:world.simulation.tick,
        source:registered?'solver':'transform-state',bodyType:body,colliderCount,position,quaternion,motion};
    },
    inspect(target, options = {}) {
      assertOpen(); z.string().min(1).max(256).parse(target);
      const { actor } = z.object({ actor: id.optional() }).strict().parse(options);
      const inspection = inspectCapabilities(world, target, { actor });
      if (!inspection) throw sceneError('OBJECT_NOT_FOUND');
      return inspection;
    },
    // Local editor projection. Full MCP observation retains its existing schema
    // and semantics; UI discovery does not need the graph or live affordances.
    editorView() {
      assertOpen();
      const project=world.projectCapabilities.catalog();
      return {
        project:{...project,entities:project.entities.map(entry=>({
          ...entry,capabilities:describeCapabilities(entry),
          physics:Boolean(nativePhysicalTarget(world.entities,world.physics,entry.id))
        }))},
        objects:Array.from(world.store.entries(),([id,record])=>({
          id,label:record.manifest.label||id,
          transform:scenePose(record)
        })),
        ...(nativeEditables?{nativeEditables:nativeEditables.list()}:{}),
        actors:facade.actors(),portals:facade.listPortals(),history:world.history.status()
      };
    },
    observe(options = {}) {
      const { actor, offset, limit } = z.object({ actor: id.optional(),
        offset: z.number().int().nonnegative().default(0), limit: z.number().int().min(1).max(1000).optional()
      }).strict().parse(options);
      assertOpen();
      // Explicit object pages do not derive the global graph or affordances.
      if (limit != null) {
        const page = world.store.page({ offset, limit });
        return { schema: 'agentscape.scene-object-page', schemaVersion: 1, revision: lifecycle.getRevision(),
          total: world.store.size, offset, nextOffset: page.nextOffset,
          objects: page.entries.map(([key, record]) => ({ ...world.observation.object(key), state: structuredClone(record.state),
            transform:scenePose(record),
            physicsRegistered: Boolean(world.physics.getPosition(key)),
            ...(world.thermal.has(key) ? {simulation:world.thermal.inspect(key)} : {}) })) };
      }
      if (offset) throw sceneError('PAGE_LIMIT_REQUIRED');
      world.sceneGraph.update();
      const native = world.queries?.listEnvironmentInteractables?.({actorId:actor,radius:20});
      return { schema: 'agentscape.scene-observation', schemaVersion: 1, revision: lifecycle.getRevision(),
        ...(world.presentation?.cloudWeather?{cloudDisplay:world.rendering?.authoredCloudDisplay?.()??'not-rendered'}:{}),
        style: styles.export(), presentation:world.presentation?.snapshot()||null, actors:facade.actors(), portals:facade.listPortals(), affordances: withListingCapabilities(world.affordances.list({ actorId: actor, limit: 100 }), actor),
        project: withListingCapabilities(world.projectCapabilities.list({ actor }), actor),
        ...(nativeEditables ? {nativeEditables:nativeEditables.list()} : {}),
        history:world.history.status(),
        // Native interaction points are not Asset entities. Expose their stable
        // IDs and explicitly provisional evidence without claiming physics verification.
        nativeInteractions: {
          count:native?.items?.length || 0,
          items:(native?.items || []).slice(0,100),
          truncated:(native?.items?.length || 0)>100
        },
        objects: world.store.list().map(([key, record]) => ({ ...world.observation.object(key), state: structuredClone(record.state),
          transform:scenePose(record),
          physicsRegistered: Boolean(world.physics.getPosition(key)),
          ...(world.thermal.has(key)?{simulation:world.thermal.inspect(key)}:{}) })), relations: structuredClone(world.sceneGraph.list()) };
    },
    async thermalExperiment(input){
      const runtimeId=z.string().min(1).max(256);
      const experiment=z.discriminatedUnion('operation',[
        z.object({operation:z.literal('list')}).strict(),
        z.object({operation:z.literal('inspect'),targetId:runtimeId}).strict(),
        z.object({operation:z.literal('series'),targetId:runtimeId,
          nodeId:id.optional(),limit:z.number().int().min(1).max(600).default(240)}).strict(),
        z.object({operation:z.literal('setPower'),targetId:runtimeId,
          nodeId:id.optional(),powerW:z.number().finite().min(-1e9).max(1e9)}).strict(),
        z.object({operation:z.literal('run'),durationSec:z.number().positive().max(10)}).strict()
      ]).parse(input);
      assertOpen();
      const thermal=world.thermal;
      if(!thermal)throw sceneError('THERMAL_SYSTEM_UNAVAILABLE');
      if(experiment.operation==='list')return result('thermal.list',thermal.list());
      if(experiment.operation==='inspect'){
        const observation=thermal.inspect(experiment.targetId);
        if(!observation)throw sceneError('THERMAL_ENTITY_NOT_FOUND');
        return result('thermal.inspect',observation);
      }
      if(experiment.operation==='series')
        return result('thermal.series',thermal.series(experiment.targetId,experiment));
      return exclusive(async()=>{
        if(experiment.operation==='setPower'){
          const state=thermal.setHeatPower(experiment.targetId,experiment.powerW,{
            nodeId:experiment.nodeId
          });
          lifecycle.incrementRevision();
          world.events.emit('thermal.experiment',{operation:'setPower',targetId:experiment.targetId});
          return result('thermal.setPower',state);
        }
        if(!thermal.list().length)throw sceneError('THERMAL_ENTITIES_UNAVAILABLE');
        const wasRunning=world.simulation.running;
        world.simulation.pause();
        const frames=Math.ceil(experiment.durationSec*60);
        try {
          for(let frame=0;frame<frames;frame++)world.simulation.step();
        } finally {if(wasRunning)world.simulation.play();}
        lifecycle.incrementRevision();
        world.events.emit('thermal.experiment',{operation:'run',frames});
        return result('thermal.run',{
          elapsedSec:frames/60,frames,entities:thermal.list()
        });
      });
    },
    npc: (input,options) => edit.npc(input,options),
    commerce: (input,options) => edit.commerce(input,options),
    keyframes: (input,options) => edit.keyframes(input,options),
    subscribeKeyframes(listener){
      assertOpen();
      if(typeof listener!=='function')throw new TypeError('Expected keyframe listener');
      const stops=['timeline.keyframes.changed','scene.restored','simulation.reset','environment.replaced'].map(event=>world.events.on(event,listener));
      return ()=>stops.forEach(stop=>stop());
    },
    prefab: input => edit.prefab(input),
    apply: input => edit.apply(input),
    transformTransaction: input => edit.transformTransaction(input),
    /** One history timeline for code-owned native edits and managed entities. */
    history(input = {operation:'status'}) {
      const args=z.object({
        operation:z.enum(['status','undo','redo']).default('status'),
        expectedRevision:z.number().int().nonnegative().optional()
      }).strict().parse(input);
      assertOpen();
      if(args.operation==='status')return result('history.status',world.history.status());
      return exclusive(async()=>{
        if(args.expectedRevision!=null && args.expectedRevision!==lifecycle.getRevision())
          throw sceneError('REVISION_CONFLICT');
        const command=await world.history[args.operation]();
        const history=world.history.status();
        return result('history.'+args.operation,{applied:Boolean(command),
          label:command?.label||null,history,...(!command&&history.lastSkipped?{skipped:history.lastSkipped}:{})});
      });
    },
    // Compatibility entry for audited legacy adapters; public SDK types expose
    // intent-level methods. The same service lock and Runtime own execution.
    executeSkill(name, args, caller = null) {
      if (!SCENE_LEGACY_SKILLS.includes(name)) throw sceneError('SKILL_FORBIDDEN');
      // Only in-process adapters supply caller metadata, never model tool arguments.
      return exclusive(() => caller
        ? new AgentTools(world, {profile:caller.profile,actor:caller.actor,source:caller.source}).call(name, args, caller.context)
        : tools.call(name, args));
    },
    prepareAsset: input => edit.prepareAsset(input),
    screenAsset: input => edit.screenAsset(input),
    addModel: (input, options) => edit.addModel(input, options),
    setTransform: input => edit.setTransform(input),
    remove: input => edit.remove(input),
    replaceAsset: input => edit.replaceAsset(input),
    interact(input, {expectedRevision} = {}) {
      if(expectedRevision!==undefined) {
        expectedSceneRevision.parse(expectedRevision);
        if(expectedRevision!==facade.getRevision()) throw sceneError('REVISION_CONFLICT');
      }
      return jobController.interact(input);
    },
    interactActor: (input, admission) => jobController.interactActor(input, admission),
    // In-process only. Handles and movement ownership never cross the Scene tool protocol.
    startActorMovement: input => jobController.startActorMovement(input),
    getJob: key => jobController.getJob(key),
    waitJob: key => jobController.waitJob(key),
    cancelJob: key => jobController.cancelJob(key),
    verify(criteria = [{ id: 'valid', kind: 'world-valid' }]) {
      assertIdle(); const evidence = evaluateWorldAcceptance(world, compileWorldAcceptance(criteria));
      return result('verify', evidence, { verification: { status: evidence.status === 'world-accepted' ? 'verified' : 'unverified', evidence } });
    },
    extensionState:persistence.extensionState,
    snapshot: () => persistence.snapshot(),
    saveBudget: () => persistence.saveBudget(),
    saveCheckpoint: () => persistence.saveCheckpoint(),
    [restoreCheckpointKey]: checkpoint => persistence[restoreCheckpointKey](checkpoint),
    save: options => persistence.save(options),
    saveArchive: options => persistence.saveArchive(options),
    saveArchiveTo: (writer,options) => persistence.saveArchiveTo(writer,options),
    exportWorld: (storage, writer, options) => persistence.exportWorld(storage, writer, options),
    prepareWorld: (storage, root, options) => persistence.prepareWorld(storage, root, options),
    importWorld: (storage, source, options) => persistence.importWorld(storage, source, options),
    restoreSnapshot: (snapshot, options) => persistence.restoreSnapshot(snapshot, options),
    setStyle: (input, options) => persistence.setStyle(input, options),
    importProject: (input, options) => persistence.importProject(input, options),
    setView(plugin = null) {
      assertOpen();
      if (activePlugin === plugin) return;
      const next = plugin ? world.attachView(plugin) : null;
      const previous = activeView;
      activeView = next;
      activePlugin = plugin;
      previous?.dispose();
    },
    frame(timestamp) {
      assertOpen();
      jobController.cancelPending();
      world.simulation.pump(timestamp);
      if (activeView) activeView.render(timestamp);
      else world.rendering?.render(timestamp);
    },
    step() { assertOpen(); jobController.cancelPending(); return world.simulation.step(); },
    close() {
      if (!lifecycle.close()) return;
      releaseManagedHost(facade);
      services.delete(world);
      const previous = activeView; activeView = activePlugin = null;
      jobController.dispose();
      displays.dispose();
      for (const name of facadeSkills) world.skills?.unregister?.(name);
      edit.dispose();
      styles.dispose();
      if(world.styleSystem===styles) world.styleSystem=null;
      if (world.rendering?.styleSystem === styles) world.rendering.attachStyleSystem(null);
      codeExecutor?.close();
      try { previous?.dispose(); } finally { if (ownsWorld) world.dispose(); }
    }
  };
  services.set(world, facade);
  world.skills?.register({name:'verifyScene',description:'Verify explicit postconditions against the live Runtime, including current relations and environment device states.',permissions:['world.read','physics.read'],required:['criteria'],properties:{criteria:{type:'array',minItems:1,maxItems:32}},
    handler:({criteria})=>{if(!Array.isArray(criteria)||!criteria.length||criteria.length>32)throw sceneError('INVALID_CRITERIA');return facade.verify(criteria).value;}});
  // Agent planning uses these same observations, jobs and verifier, with no shadow scene.
  world.skills?.register({name:'observeScene',description:'Observe all live objects, spatial relations and affordances from the shared Scene API. Use actor for reach checks; canApproach is a planning hint, not current availability.',permissions:['world.read','physics.read'],required:[],properties:{actor:{type:'string'}},
    handler:({actor},execution)=>facade.observe({actor:actor || execution.context.actor || undefined})});
  world.skills?.register({name:'diagnoseSceneNavigation',description:'Read-only navigation diagnosis from the current actor solver pose to a known world position. If declared project traversal links exist, actionRoute contains a provisional multi-leg route; verify one leg and re-query. For a blocked route, test registered joint target poses against current geometry and return an actor-eligible provisional interaction, if any. A partial-route-progress recommendation advances toward the destination but does not claim the complete route is reachable. Use interactScene with the current unsatisfied goalId to execute it, then diagnose again; a hypothetical route never verifies a real action.',permissions:['world.read','spatial.read','physics.read'],required:['actor','position'],
    properties:{actor:{type:'string'},position:{type:'array',items:{type:'number'},minItems:3,maxItems:3}},handler:input=>facade.diagnoseNavigation(input)});
  world.skills?.register({name:'interactScene',description:'Execute one discovered Scene interaction and await its verified Job result. For goal-driven tasks declare planSceneTask first and supply goalId. Environment actions automatically approach a reachable unoccluded pose.',permissions:['world.write','physics.read','spatial.read'],required:['interaction'],properties:{interaction:z.toJSONSchema(sceneInteractionSchema,{io:'input'}),goalId:{type:'string'}},mutates:true,manualMutation:true,batchable:false,
    handler:async({interaction},execution)=>{
      if(execution.context.signal?.aborted)throw sceneError('TASK_CANCELLED');
      const job=facade.interact(interaction),cancel=()=>facade.cancelJob(job.id);
      execution.context.signal?.addEventListener('abort',cancel,{once:true});
      if(execution.context.signal?.aborted)cancel();
      try{return (await facade.waitJob(job.id)).result;}finally{execution.context.signal?.removeEventListener('abort',cancel);}
    }});
  world.skills?.register({name:'planSceneTask',description:'Declare immutable verifiable task goals, not an action script. Criteria are live relation-exists, state-equals, object-exists or interaction-verified checks; objectAnyOf allows equivalent observed supports. Targets may be observed entities or declared object-exists goals in the same plan. Optional dependencies order subgoals. Every action is replanned from fresh Scene observation.',permissions:['world.read'],required:['criteria'],properties:{criteria:{type:'array',minItems:1,maxItems:32,items:{type:'object'}},dependencies:{type:'object'}},
    handler:({criteria,dependencies={}})=>{
      if(!Array.isArray(criteria)||!criteria.length||criteria.length>32)throw sceneError('TASK_GOALS_INVALID');
      const graph=compileWorldAcceptance(criteria),ids=new Set(graph.checks.map(check=>check.id));
      const declared=new Set(graph.checks.filter(check=>check.kind==='object-exists'&&check.targetId).map(check=>check.targetId));
      for(const check of graph.checks) {
        if(!['relation-exists','state-equals','object-exists','interaction-verified'].includes(check.kind))throw sceneError('TASK_GOAL_KIND_UNSUPPORTED');
        for(const ref of [check.targetId,check.subject,check.object,...(check.objectAnyOf || [])].filter(Boolean))if(!declared.has(ref)&&!world.store.has(ref)&&!world.affordances.get(ref)&&!world.projectCapabilities.has(ref))throw sceneError('TASK_GOAL_TARGET_UNKNOWN');
      }
      if(!dependencies || typeof dependencies!=='object' || Array.isArray(dependencies))throw sceneError('TASK_DEPENDENCIES_INVALID');
      const visiting=new Set(),done=new Set();
      const visit=key=>{if(visiting.has(key))throw sceneError('TASK_DEPENDENCY_CYCLE');if(done.has(key))return;visiting.add(key);
        const parents=dependencies[key] || [];if(!Array.isArray(parents)||parents.some(parent=>!ids.has(parent)))throw sceneError('TASK_DEPENDENCIES_INVALID');
        for(const parent of parents)visit(parent);visiting.delete(key);done.add(key);};
      for(const key of Object.keys(dependencies))if(!ids.has(key))throw sceneError('TASK_DEPENDENCIES_INVALID');
      for(const key of ids)visit(key);
      return {status:'scene-task-plan',criteria:graph.checks,dependencies:structuredClone(dependencies)};
    }});
  return facade;
}

/** @param {{project?: any, container?: HTMLElement|null, assetModule?: any, assetBaseUrl?: string|null, codeExecutor?: any, codeGLTFLoader?: any, hasPurposeRecipe?:(reference:{recipe:string,version:string})=>boolean, plugins?:import('./WorldDocument.js').EnvironmentPlugins, rendererMode?: 'auto'|'webgpu'|'webgl2'|'webgl-legacy', pixelRatioScale?: number, extensionCodecs?: any[]}} options */
export async function openScene({ project, extensionCodecs = [], partition = null, container = null, assetModule = null, assetBaseUrl = null, codeExecutor = null, codeGLTFLoader, rendererMode = 'auto', pixelRatioScale = 1, hasPurposeRecipe, plugins = builtinEnvironmentPlugins() } = {}) {
  const definition = parseSceneProject(project);
  const descriptor=projectEnvironmentDependency(definition.environment);
  // The document can only name an already installed environment. Check exact
  // support before creating a Runtime, loading models or invoking a factory.
  plugins.assertAvailable(descriptor);
  if(definition.environment.type==='builtin'&&findProjectEnvironment(definition.environment.id)?.cabin&&typeof document==='undefined')
    throw sceneError('ENVIRONMENT_REQUIRES_BROWSER');
  const {createWorldRuntime,registerSceneRuntimeSkills}=await import('../createWorldRuntime.js');
  let assets=assetModule;
  if(!assets){
    const [{createAssetModule},{assetManifests}]=await Promise.all([
      import('../../modules/asset/AssetModule.js'),
      import('../../modules/asset/registry/manifests/index.js')
    ]);
    // Keep the four lightweight defaults; admit only registered builtin assets explicitly named by the project.
    const requested=definition.objects.map(item=>item.asset).filter(asset=>asset.startsWith('builtin://')).map(asset=>asset.slice(10)).filter(key=>Object.hasOwn(assetManifests,key)&&assetManifests[key].source.kind==='builtin');
    const selected=[...new Set(['agent','cup','table','chair',...requested])];
    assets=createAssetModule({assetBaseUrl,volatile:true,manifests:Object.fromEntries(selected.map(key=>[key,structuredClone(assetManifests[key])])),manifestStore:null,libraryStore:null});
  }
  const environmentFactory = options => plugins.create(descriptor,{loadAssets:false,...options});
  const world = createWorldRuntime({ assetModule: assets, environmentFactory, partition, extensionCodecs });
  if (container) {
    const {RenderingSystem}=await import('../../modules/world/runtime/systems/RenderingSystem.js');
    world.attachRendering(new RenderingSystem({container,scene:world.scene,events:world.events,rendererMode,pixelRatioScale}));
  }
  registerSceneRuntimeSkills(world);
  const scene = createSceneFacade(world, { ownsWorld: true, name: definition.name, codeExecutor, codeGLTFLoader, hasPurposeRecipe, plugins });
  try {
    await world.init();
    // Project objects form the initial world, loaded in one history transaction.
    if (definition.objects.length) {
      await world.mutate('scene:openProject', async () => {
        for (const model of definition.objects) await spawnSceneModel(world, model);
      });
    }
    if (definition.presentation) world.presentation.replace(definition.presentation);
    if (definition.style) await scene.setStyle(definition.style);
    const camera = world.environment?.camera;
    world.rendering?.applyCameraState({
      position: camera?.position || [10, 10, 16],
      target: camera?.target || [0, 0.8, 3]
    });
    world.simulation.play();
    bindManagedHost(scene,world);
    return scene;
  } catch (error) { if (world.sceneGraph) world.dispose(); else { world.rendering?.dispose(); world.physics.dispose(); } throw error; }
}
