import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';

import { createAssetModule } from '../../../modules/asset/AssetModule.js';
import { assetManifests } from '../../../modules/asset/registry/manifests/index.js';
import { createWorldRuntime } from '../../../application/createWorldRuntime.js';
import { ObjectStore } from '../../../modules/world/runtime/ObjectStore.js';
import { SpatialSystem } from '../../../modules/world/runtime/systems/SpatialSystem.js';
import { NavigationSystem } from '../../../modules/world/runtime/systems/NavigationSystem.js';
import { LocomotionSystem } from '../../../modules/world/runtime/systems/LocomotionSystem.js';
import { InteractionSystem } from '../../../modules/world/runtime/systems/InteractionSystem.js';
import { PhysicsSystem } from '../../../modules/world/runtime/systems/PhysicsSystem.js';
import { RapierPhysicsBackend } from '../../../modules/physics/RapierPhysicsBackend.js';
import { RecastNavigationBackend } from '../../../modules/navigation/RecastNavigationBackend.js';
import { SceneGraph } from '../../../modules/world/runtime/graph/SceneGraph.js';
import { CommandHistory } from '../../../modules/world/runtime/CommandHistory.js';
import { WorldValidator } from '../../../modules/world/verification/WorldValidator.js';
import { RepairEngine } from '../../../modules/world/verification/RepairEngine.js';
import { WorldBuilder } from '../../../modules/world/build/WorldBuilder.js';
import { createMonumentHall } from '../../../modules/world/content/monumentHall.js';
import { createRuinedCourtyard } from '../../../modules/world/content/ruinedCourtyard.js';
import { createGrandUrbanBlock } from '../../../modules/world/content/grandUrbanBlock.js';
import { SkillRegistry } from '../../../application/skills/SkillRegistry.js';
import { registerCoreSkills } from '../../../application/skills/registerCoreSkills.js';
import { AgentTools } from '../../../application/AgentTools.js';
import { ToolCallingAgent } from '../../../modules/agent/ToolCallingAgent.js';
import { disposeObject3D } from '../../../modules/rendering/disposeObject3D.js';

const round = (value, digits = 3) => Number(Number(value).toFixed(digits));
const now = () => performance.now();
const measure = async (fn) => {
  const started = now();
  const value = await fn();
  return { value, durationMs: round(now() - started, 1) };
};
const sleep = () => new Promise((resolve) => setTimeout(resolve, 0));

globalThis.ProgressEvent ||= class ProgressEvent {
  constructor(type, init = {}) { this.type = type; Object.assign(this, init); }
};
globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };

async function runGrandUrbanNavigation() {
  const scene = new THREE.Scene();
  const world = createGrandUrbanBlock({ scene, loadAssets:false });
  scene.add(world.root);
  const navigation = new NavigationSystem({
    store:new ObjectStore(),
    environmentRoots:[world.root],
    backend:new RecastNavigationBackend()
  });
  try {
    const boulevard = await navigation.findPath([0,0,-33],[0,0,33]);
    const diagonal = await navigation.findPath([-44,0,-31],[44,0,31]);
    assert.equal(boulevard.reachable, true, 'Grand Urban boulevard must be reachable');
    assert.equal(diagonal.reachable, true, 'Grand Urban diagonal must be reachable');
    assert.ok(boulevard.path.some(([x,,z]) => Math.abs(x) > 2.2 && Math.abs(z) < 4), 'Civic beacon must force a real detour');
    assert.ok(boulevard.cost > 66, 'Grand Urban boulevard cost must reflect the obstacle detour');
    assert.ok(diagonal.cost > 95, 'Grand Urban diagonal must remain a long-range route');
    const status = navigation.status();
    assert.equal(status.lastBuild?.meshCount, 19, 'Grand Urban navigation should compile 19 static meshes');
    return {
      reachable:true,
      boulevardCost:round(boulevard.cost),
      boulevardPoints:boulevard.path.length,
      diagonalCost:round(diagonal.cost),
      diagonalPoints:diagonal.path.length,
      navMeshCount:status.lastBuild?.meshCount,
      navBuildMs:round(status.lastBuild?.durationMs || 0, 1)
    };
  } finally {
    navigation.dispose();
    world.dispose();
    disposeObject3D(scene);
  }
}

async function runRuinedCourtyardLocomotion() {
  const scene = new THREE.Scene();
  const world = createRuinedCourtyard({ scene, loadAssets:false });
  scene.add(world.root);
  const store = new ObjectStore();
  const physics = new PhysicsSystem({ backend:new RapierPhysicsBackend() });
  await physics.init();
  physics.addEnvironment(world.colliders,{id:world.id});
  const navigation = new NavigationSystem({
    store,physics,environmentRoots:[world.root],backend:new RecastNavigationBackend()
  });
  const locomotion = new LocomotionSystem({store,physics,navigation});
  const agentObject = new THREE.Group();
  agentObject.position.set(0,0,12); agentObject.updateMatrixWorld(true); scene.add(agentObject);
  const manifest = structuredClone(assetManifests.agent);
  store.add('agent_01',{id:'agent_01',assetId:'agent',object:agentObject,manifest,state:{}});
  physics.addObject('agent_01',manifest,agentObject);
  physics.step(1/60,store);
  try {
    const path = await navigation.findPath([0,0,12],[12,1.2,4.8]);
    assert.equal(path.reachable,true,'Ruined Courtyard east terrace must be reachable');
    let result = null;
    let error = null;
    locomotion.navigate('agent_01',[12,1.2,4.8],{speed:3,timeout:20}).then((value) => { result=value; }, (cause) => { error=cause; });
    for(let i=0;i<20 && !locomotion.tasks.has('agent_01');i++) await sleep();
    for(let i=0;i<1400 && !result && !error;i++) {
      locomotion.update(1/60);
      physics.step(1/60,store);
      if(i%24===0) await sleep();
    }
    if(error) throw error;
    assert.ok(result,'Ruined Courtyard locomotion must settle');
    assert.equal(result.status,'arrived');
    assert.ok(result.position[1] > 1.0,'Agent must physically climb onto the 1.2m terrace');
    return {
      status:result.status,
      finalPosition:result.position.map((v) => round(v)),
      routeCost:round(path.cost),
      routePoints:path.path.length,
      navBuildVersion:navigation.status().buildVersion
    };
  } finally {
    locomotion.cancelAll();
    navigation.dispose();
    physics.dispose();
    world.dispose();
    disposeObject3D(scene);
  }
}

async function createHeadlessMonumentRuntime() {
  const cabinetBytes = await readFile('public/assets/cabinet.glb');
  const manifests = structuredClone(assetManifests);
  manifests.cabinet.source = {
    kind:'glb',
    url:`data:model/gltf-binary;base64,${cabinetBytes.toString('base64')}`
  };
  const runtime = createWorldRuntime({
    environmentFactory:null,
    assetModule:createAssetModule({manifests})
  });
  await runtime.physics.init();
  runtime.scene = new THREE.Scene();
  runtime.rendering = {
    viewPose:()=>({position:[0,0,0],rotation:[0,0,0,1]}),
    cameraState:()=>({position:[0,0,0],target:[0,0,-1]}),
    applyCameraState:()=>true,update(){}
  };
  runtime.environment = createMonumentHall({scene:runtime.scene,loadAssets:false});
  runtime.scene.add(runtime.environment.root);
  runtime.environmentFloor = runtime.environment.floor;
  runtime.physics.addEnvironment(runtime.environment.colliders,{id:runtime.environment.id});
  runtime.spatial = new SpatialSystem({store:runtime.store,scene:runtime.scene});
  runtime.sceneGraph = new SceneGraph({store:runtime.store,spatial:runtime.spatial,events:runtime.events});
  runtime.history = new CommandHistory({apply:(scene) => runtime.restore(scene),events:runtime.events});
  runtime.validator = new WorldValidator(runtime);
  runtime.repair = new RepairEngine(runtime);
  runtime.navigation = new NavigationSystem({
    store:runtime.store,physics:runtime.physics,environmentRoots:[runtime.environment.root],events:runtime.events,
    backend:new RecastNavigationBackend()
  });
  runtime.locomotion = new LocomotionSystem({store:runtime.store,physics:runtime.physics,navigation:runtime.navigation,events:runtime.events});
  runtime.interactions = new InteractionSystem({
    store:runtime.store,physics:runtime.physics,spatial:runtime.spatial,navigation:runtime.navigation,locomotion:runtime.locomotion,events:runtime.events
  });
  const worldBuilder = new WorldBuilder(runtime);
  runtime.skills = registerCoreSkills(new SkillRegistry({policy:runtime.policy,trace:runtime.trace,runtime}),runtime,{worldBuilder});
  runtime.ruleRuntime.start();
  return {runtime,worldBuilder};
}

async function driveAgent(promise,runtime,max=12000) {
  let done=false,result,error;
  promise.then((value) => {done=true;result=value;}, (cause) => {done=true;error=cause;});
  for(let i=0;i<max && !done;i++) {
    runtime.locomotion.update(1/60);
    runtime.physics.step(1/60,runtime.store);
    runtime.interactions.update(1/60,runtime.rendering.viewPose());
    runtime.sceneGraph.update();
    if(i%12===0) await sleep(); else await Promise.resolve();
  }
  if(error) throw error;
  assert.equal(done,true,'Agent task must settle within deterministic frame budget');
  return result;
}

const taskAcceptanceCriteria = [
  {id:'world-valid',kind:'world-valid'},
  {id:'agent-exists',kind:'object-exists',targetId:'agent_01'},
  {id:'cabinet-open-verified',kind:'interaction-verified',targetId:'cabinet_01',capability:'OPEN'},
  {id:'cup-pickup-verified',kind:'interaction-verified',targetId:'cup_01',capability:'PICKUP'},
  {id:'cup-place-verified',kind:'interaction-verified',targetId:'table_01',capability:'PLACE'},
  {id:'cup-on-table',kind:'relation-exists',subject:'cup_01',predicate:'ON',object:'table_01',surfaceId:'top'},
  {id:'no-unresolved',kind:'no-unresolved'}
];
const persistedWorldCriteria = [
  {id:'world-valid',kind:'world-valid'},
  {id:'agent-exists',kind:'object-exists',targetId:'agent_01'},
  {id:'cabinet-exists',kind:'object-exists',targetId:'cabinet_01'},
  {id:'cup-exists',kind:'object-exists',targetId:'cup_01'},
  {id:'table-exists',kind:'object-exists',targetId:'table_01'},
  {id:'cup-on-table',kind:'relation-exists',subject:'cup_01',predicate:'ON',object:'table_01',surfaceId:'top'},
  {id:'no-unresolved',kind:'no-unresolved'}
];

async function runEmbodiedWorldTask() {
  const {runtime,worldBuilder} = await createHeadlessMonumentRuntime();
  const tools = new AgentTools(runtime,{profile:'builder',actor:'agent_01'});
  try {
    const worldIR = {
      schema:'agentscape.world-ir',schemaVersion:1,
      revision:{id:'viability-monument-r1',reason:'offline deterministic world viability benchmark'},
      provenance:{source:'world-viability',createdBy:'AgentScape',evidenceRefs:[]},
      intent:{name:'Monument Hall Viability Task',description:'Open cabinet, pick up cup, carry it across the hall, and place it on the table.'},
      policy:{generation:{generate:false},physics:{fallbackPolicy:'deny'}},
      entities:[
        {id:'agent_01',asset:{assetId:'agent'},transform:{position:[0,0,9]},capabilityIntent:[],initialState:{}},
        {id:'cabinet_01',asset:{assetId:'cabinet'},transform:{position:[-5.2,0,3.9]},capabilityIntent:['OPEN'],initialState:{}},
        {id:'cup_01',asset:{assetId:'cup'},capabilityIntent:['PICKUP'],initialState:{}},
        {id:'table_01',asset:{assetId:'table'},transform:{position:[5.2,0,4.2]},capabilityIntent:[],initialState:{}}
      ],
      spatial:{relations:[{subject:'cup_01',predicate:'INSIDE',object:'cabinet_01',receptacleId:'interior'}],constraints:[]},
      interactions:[
        {id:'open-cabinet',actorId:'agent_01',targetId:'cabinet_01',capability:'OPEN'},
        {id:'pickup-cup',actorId:'agent_01',targetId:'cup_01',capability:'PICKUP'},
        {id:'place-cup',actorId:'agent_01',supportId:'table_01',capability:'PLACE'}
      ],
      rules:[],acceptance:[]
    };

    const blocked = structuredClone(worldIR);
    blocked.revision.id = 'door-clearance';
    blocked.entities = blocked.entities.slice(0, 2);
    blocked.entities[1].transform.position = [.45, 0, -2.21];
    blocked.entities.push({ id:'chair_01', asset:{ assetId:'chair' }, capabilityIntent:[], initialState:{} });
    blocked.spatial.relations = [];
    blocked.interactions = [];
    const joint = structuredClone(blocked);
    joint.revision.id = 'joint-door-clearance';
    joint.entities.push({ ...joint.entities[1], id:'cabinet_02', transform:{ position:[-2.4, 0, -2.21] } });
    for (const [i, position] of [[2, [-1.43, .01, 1.7]], [3, [1.43, .01, 1.7]], [4, [2.6, .01, -.71]]]) {
      joint.entities.push({ ...joint.entities[2], id:'chair_0' + i, transform:{ position } });
    }
    joint.entities.push({ ...joint.entities[2], id:'chair_05' });
    const jointBuild = await worldBuilder.run(joint);
    const jointRepair = jointBuild.admission.layout.motionRepair;
    assert.equal(jointBuild.admission.status, 'ready');
    assert.equal(jointRepair.status, 'applied');
    assert.deepEqual(jointRepair.moves.map(move => move.id), ['chair_01', 'chair_05']);
    assert.equal(jointRepair.totalDistance, 1);
    for (const { id, to } of jointRepair.moves) {
      assert.deepEqual(runtime.store.get(id).object.position.toArray(), to);
      assert.deepEqual(jointBuild.pipeline.state.artifacts.assets.find(asset => asset.id === id).position, to);
    }
    for (const entity of joint.entities.filter(item => item.id.startsWith('chair') && item.transform)) {
      assert.deepEqual(runtime.store.get(entity.id).object.position.toArray(), entity.transform.position);
    }
    const pinned = structuredClone(blocked);
    pinned.revision.id = 'door-clearance-pinned';
    pinned.entities[2].transform = { position:[0, .01, 0] };
    const pinnedBuild = await worldBuilder.run(pinned);
    assert.equal(pinnedBuild.admission.layout.status, 'provisional');
    assert.equal(pinnedBuild.admission.layout.motionRepair, undefined);
    assert.equal(runtime.physics.getPosition('chair_01')[0], 0);

    // Inject only a route failure. Placement, collision and restoration still use Rapier.
    const findPath = runtime.navigation.findPath;
    let routeAttempts = 0;
    try {
      runtime.navigation.findPath = async () => {
        routeAttempts++;
        return { reachable:false };
      };
      const jointFailure = await worldBuilder.run(structuredClone(joint));
      const rollback = jointFailure.admission.layout.motionRepair;
      assert.ok(routeAttempts > 0);
      assert.equal(jointFailure.admission.status, 'provisional');
      assert.equal(rollback.moves.length, 2);
      for (const { id, from } of rollback.moves) {
        assert.deepEqual(runtime.store.get(id).object.position.toArray(), from);
        assert.ok(new THREE.Vector3(...runtime.physics.getPosition(id)).distanceTo(new THREE.Vector3(...from)) < 1e-5);
      }
      routeAttempts = 0;
      const failed = await worldBuilder.run(structuredClone(blocked));
      const exhausted = failed.admission.layout.motionRepair;
      assert.ok(routeAttempts > 0);
      assert.equal(exhausted.status, 'exhausted');
      assert.equal(failed.admission.layout.status, 'provisional');
      assert.deepEqual(runtime.store.get('chair_01').object.position.toArray(), exhausted.from);
      assert.ok(new THREE.Vector3(...runtime.physics.getPosition('chair_01')).distanceTo(new THREE.Vector3(...exhausted.from)) < 1e-5);
    } finally {
      runtime.navigation.findPath = findPath;
    }

    const trial = await worldBuilder.run(blocked);
    const motionRepair = trial.admission.layout.motionRepair;
    assert.equal(motionRepair?.status, 'applied');
    assert.equal(motionRepair.id, 'chair_01');
    assert.equal(trial.admission.status, 'ready');
    assert.notDeepEqual(motionRepair.from, motionRepair.to);
    assert.ok(runtime.store.get('chair_01').object.position.distanceTo(new THREE.Vector3(...motionRepair.to)) < 1e-5);
    assert.ok(new THREE.Vector3(...runtime.physics.getPosition('chair_01')).distanceTo(new THREE.Vector3(...motionRepair.to)) < 1e-5);
    assert.ok(trial.admission.layout.placements.find(item => item.id === 'cabinet_01').motionChecks.every(check => check.passed));

    const build = await worldBuilder.run(worldIR);
    const pipeline = build.pipeline;
    assert.equal(pipeline.state.reports.worldAdmission.status,'ready',`World admission incomplete: ${JSON.stringify(pipeline.state.reports.worldAdmission)}`);
    assert.equal(pipeline.state.artifacts.behaviorBundle.behaviorGraph.commands.length,3,'WorldIR must compile all three interaction commands');
    assert.equal(runtime.store.list().length,4,'World pipeline must instantiate four runtime objects');
    runtime.sceneGraph.changed(); runtime.sceneGraph.update();
    assert.equal(runtime.sceneGraph.list({subject:'cup_01',predicate:'INSIDE',object:'cabinet_01'}).length,1,'Cup must begin inside cabinet interior');
    const initialPath = await runtime.navigation.findPath(runtime.physics.getPosition('agent_01'),runtime.physics.getPosition('cabinet_01'));
    assert.equal(initialPath.reachable,true,'Agent must be able to reach the cabinet in Monument Hall');
    assert.ok(initialPath.path.length > 1,'Agent navigation must produce a real path');

    const sequence = [
      ['approachAndInteract',{actorId:'agent_01',targetId:'cabinet_01',action:'open'}],
      ['approachAndPickup',{actorId:'agent_01',targetId:'cup_01'}],
      ['approachAndPlace',{actorId:'agent_01',supportId:'table_01',surfaceId:'top'}],
      ['evaluateWorldAcceptance',{criteria:taskAcceptanceCriteria}]
    ];
    const gateway = {
      isConfigured:() => true,
      async complete({messages}) {
        const completed = messages.filter((message) => message.role === 'tool').length;
        const next = sequence[completed];
        return next
          ? {message:'',toolCalls:[{id:`viability_${completed}`,name:next[0],args:next[1]}]}
          : {message:'world viability task verified',toolCalls:[]};
      }
    };
    const agent = new ToolCallingAgent({tools,gateway,maxSteps:8});
    const agentStart = runtime.physics.getPosition('agent_01');
    const result = await driveAgent(agent.run('打开 cabinet_01，拿起 cup_01，把它带到 table_01 并放到 top，然后用世界验收标准证明任务完成。'),runtime);
    const agentEnd = runtime.physics.getPosition('agent_01');

    assert.equal(result.taskStatus,'completed',JSON.stringify(result));
    assert.equal(result.acceptanceBundle?.result?.status,'world-accepted','Agent task acceptance must be world-accepted');
    assert.equal(runtime.store.get('cabinet_01').state.parts?.door,'open','Cabinet door must be promoted to verified open state');
    assert.equal(runtime.store.get('cup_01').state.heldBy,undefined,'Cup must no longer be held after placement');
    assert.equal(runtime.interactions.carryStatus('agent_01').status,'empty','Agent hands must be empty after placement');
    runtime.sceneGraph.changed(); runtime.sceneGraph.update();
    const support = runtime.spatial.supportGeometry('cup_01','table_01',{surfaceId:'top'});
    assert.equal(support.supported,true,'Cup must satisfy table.top support geometry');
    assert.ok(runtime.history.status().undo >= 3,'Verified Agent mutations must be recorded in transactional history');
    const acceptedSnapshot = runtime.serialize({name:'Viability Accepted Snapshot'});
    assert.equal(acceptedSnapshot.objects.length,4,'Accepted scene snapshot must contain all runtime objects');
    assert.equal(acceptedSnapshot.verification?.acceptanceEvidence?.result?.status,'world-accepted','Scene snapshot must carry acceptance evidence');

    await runtime.mutate('viability:inject-drift',() => runtime.interactions.move('cup_01',[0,0,0]));
    runtime.sceneGraph.changed(); runtime.sceneGraph.update();
    const driftReplay = await tools.call('replayWorldAcceptance');
    assert.equal(driftReplay.status,'world-incomplete','Acceptance replay must detect post-acceptance world drift');
    assert.ok(driftReplay.checks.some((check) => check.id === 'cup-on-table' && check.verified === false),'Drift must specifically break cup-on-table evidence');
    await runtime.restore(acceptedSnapshot);
    for(let i=0;i<180;i++) {
      runtime.physics.step(1/60,runtime.store);
      runtime.interactions.update(1/60,runtime.rendering.viewPose());
      if(i%30===0) await sleep();
    }
    runtime.sceneGraph.changed(); runtime.sceneGraph.update();

    const historicalReplay = await tools.call('replayWorldAcceptance');
    assert.equal(historicalReplay.status,'world-incomplete','Restored interaction evidence must remain historical until re-executed');
    assert.ok(historicalReplay.checks.some((check) => check.reason === 'INTERACTION_NOT_VERIFIED'),'Restore must not forge fresh interaction evidence');

    const persistedAcceptance = await tools.call('evaluateWorldAcceptance',{criteria:persistedWorldCriteria});
    assert.equal(persistedAcceptance.status,'world-accepted','Restored physical world state must independently pass persistent-state acceptance');
    const restoredSupport = runtime.spatial.supportGeometry('cup_01','table_01',{surfaceId:'top'});
    assert.equal(restoredSupport.supported,true,'Restored cup must still satisfy table.top support geometry');

    const executed = runtime.trace.list({type:'agent.sequence'}).map((entry) => entry.payload).filter((entry) => entry.executed === true);
    const mutationOutcomes = executed.filter((entry) => ['approachAndInteract','approachAndPickup','approachAndPlace'].includes(entry.tool));
    assert.deepEqual(mutationOutcomes.map((entry) => [entry.tool,entry.outcome.state]),[
      ['approachAndInteract','verified'],
      ['approachAndPickup','verified'],
      ['approachAndPlace','verified']
    ]);

    return {
      environment:runtime.environment.id,
      motionRepair, jointRepair,
      worldAdmission:pipeline.state.reports.worldAdmission.status,
      motionChecks:pipeline.state.reports.layoutAdmission.placements.find(item => item.id === 'cabinet_01').motionChecks,
      worldAdmissionReasons:pipeline.state.reports.worldAdmission.reasons,
      behaviorCommands:pipeline.state.artifacts.behaviorBundle.behaviorGraph.commands.map((command) => command.capability),
      initialNavigation:{reachable:true,cost:round(initialPath.cost),points:initialPath.path.length},
      agentTravel:round(Math.hypot(agentEnd[0]-agentStart[0],agentEnd[2]-agentStart[2])),
      mutationOutcomes:mutationOutcomes.map((entry) => ({tool:entry.tool,state:entry.outcome.state,status:entry.outcome.status || null})),
      taskAcceptance:{status:result.acceptanceBundle.result.status,verified:result.acceptanceBundle.result.verifiedCount,failed:result.acceptanceBundle.result.failedCount},
      supportAfterPlace:{supported:support.supported,gap:support.gap},
      history:runtime.history.status(),
      driftReplay:{status:driftReplay.status,failed:driftReplay.failedCount,changed:driftReplay.replay?.changedCriteria || []},
      restoredHistoricalReplay:{status:historicalReplay.status,failed:historicalReplay.failedCount},
      restoredPersistentAcceptance:{status:persistedAcceptance.status,verified:persistedAcceptance.verifiedCount,failed:persistedAcceptance.failedCount}
    };
  } finally {
    runtime.ruleRuntime.stop();
    runtime.locomotion?.cancelAll?.();
    runtime.navigation?.dispose?.();
    runtime.physics?.dispose?.();
    runtime.environment?.dispose?.();
    disposeObject3D(runtime.scene);
  }
}

const report = {
  schema:'agentscape.world-viability',schemaVersion:1,
  mode:'offline-deterministic',
  stages:{}
};

const urban = await measure(runGrandUrbanNavigation);
report.stages.grandUrbanNavigation = {...urban.value,durationMs:urban.durationMs};
const ruins = await measure(runRuinedCourtyardLocomotion);
report.stages.ruinedCourtyardLocomotion = {...ruins.value,durationMs:ruins.durationMs};
const embodied = await measure(runEmbodiedWorldTask);
report.stages.embodiedTask = {...embodied.value,durationMs:embodied.durationMs};
report.status = 'passed';
report.verdict = 'runtime-world-usable';
report.scope = {
  verified:[
    'curated-world navmesh at city scale',
    'real character-controller traversal over elevation',
    'canonical WorldIR compile/admission with INSIDE receptacle placement',
    'real cabinet GLB shell + executable interior receptacle + articulated door',
    'Agent navigation + OPEN + PICKUP from cabinet interior + CARRY + PLACE',
    'Rapier settle + ON support relation',
    'world-level acceptance evidence',
    'transactional mutation history',
    'drift detection',
    'scene serialize/restore with Physics-world rebuild + persistent-state revalidation'
  ],
  notVerifiedOnline:[
    'live modal-provider 2D/3D generation',
    'live external LLM/VLM planning'
  ],
  knownSemanticGap:[
    'Door clearance uses sampled poses with other scene colliders held static.'
  ]
};

console.log(JSON.stringify(report,null,2));
