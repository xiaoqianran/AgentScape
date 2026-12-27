import {it,expect} from 'vitest';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {mountScenePlanters,planterStateCodec} from '../../application/scene/ScenePlanters.js';
import {mountSceneHeater} from '../../application/scene/SceneHeater.js';
import {compileSkillRecipe,runSkillRecipe} from '../../application/skills/SkillRecipe.js';
import {provePlanterEcology,plant,valve} from '../../examples/planter-ecology/proof.mjs';
import {managedHostWorld,bindManagedHost} from '../../application/scene/ManagedHostBindings.js';
import {createWorldRuntime,registerSceneRuntimeSkills} from '../../application/createWorldRuntime.js';
import {createSceneFacade} from '../../application/scene/SceneFacade.js';
import {createAssetModule} from '../../modules/asset/AssetModule.js';
import {createBlankWorld} from '../../modules/world/content/blankWorld.js';
import {PhysicsSystem} from '../../modules/world/runtime/systems/PhysicsSystem.js';
import {TransformPhysicsBackend} from '../../modules/physics/PhysicsBackend.js';

const open=({bundle,...options})=>bundle?openScenePackage(bundle,options):openScene(options);
it('reuses actual weather, shelter, thermal, valve and actor jobs for two independent water-balanced gardens',async()=>{
  installHeadlessAssetIO();
  const proof=await provePlanterEcology({open,mount:mountScenePlanters,codec:planterStateCodec,mountHeater:mountSceneHeater,compileSkillRecipe,runSkillRecipe});
  expect(proof).toMatchObject({coveredRainL:0,dryGrowth:0,restoredTankL:0,staleBindingBlocked:true});
  console.log('planter-ecology-proof',JSON.stringify(proof));
},90000);

it('rejects missing proof without partial installation, freezes unavailable samples, and disarms actual retained bindings',async()=>{
  installHeadlessAssetIO();
  const scene=await open({project:{schema:'agentscape.scene-project',schemaVersion:1,name:'Planter admission',environment:{type:'builtin',id:'monument-hall'},objects:[]}});
  let mount;
  try{
    await scene.addModel({id:'bed',asset:plant('probe_bed'),position:[0,0,4]});
    await scene.addModel({id:'gate',asset:valve,level:'interactive',position:[-3,0,-4]});
    await scene.addModel({id:'tank',asset:'builtin://table',position:[4,0,4]});
    const bed={id:'bed',areaM2:1,capacityL:1,initialWaterL:.5,exposure:{type:'vertical-probe',localPosition:[0,.45,0]},
      irrigation:{valveId:'gate',partName:'tap',flowLps:.2}};
    const config={beds:[bed],tank:{id:'tank',capacityL:2,initialWaterL:1}};
    const world=managedHostWorld(scene),backend=world.physics.backend,hasCapability=backend.hasCapability;
    const revision=scene.getRevision();
    backend.hasCapability=function(cap){return cap==='scene-query'?false:hasCapability.call(this,cap);};
    try{expect(()=>mountScenePlanters(scene,config)).toThrow('PLANTER_QUERY_UNAVAILABLE');}
    finally{backend.hasCapability=hasCapability;}
    expect(()=>mountScenePlanters(scene,{...config,beds:[{...bed,irrigation:{...bed.irrigation,partName:'not_a_joint'}}]})).toThrow('PLANTER_VALVE_UNAVAILABLE');
    expect(()=>mountScenePlanters(scene,{...config,tank:null})).toThrow('PLANTER_TANK_REQUIRED');
    expect(scene.getRevision()).toBe(revision);
    mount=mountScenePlanters(scene,config);
    const initial=mount.snapshot();
    expect(()=>planterStateCodec.parse({...initial,armed:true})).toThrow();
    expect(()=>planterStateCodec.parse({...initial,beds:[initial.beds[0],initial.beds[0]]})).toThrow();
    for(const waterL of [-1,NaN,Infinity,.9])
      expect(()=>planterStateCodec.parse({...initial,beds:[{...initial.beds[0],waterL}]})).toThrow();
    expect(()=>planterStateCodec.parse({...initial,fixedDt:2})).toThrow();
    const forged={...initial.beds[0],ageTicks:1,waterL:.9,ledger:{...initial.beds[0].ledger,rainL:1e9,overflowL:1e9}};
    expect(()=>planterStateCodec.parse({...initial,beds:[forged]})).toThrow('PLANTER_LEDGER_UNREACHABLE');
    expect(()=>planterStateCodec.parse({...initial,beds:[{...forged,health:0}]})).toThrow('PLANTER_STATE_INVALID');
    expect(()=>planterStateCodec.parse({...initial,beds:[{...forged,ageTicks:Number.MAX_SAFE_INTEGER}]})).toThrow('PLANTER_WATER_BALANCE');
    expect(()=>planterStateCodec.parse({...initial,beds:[{...initial.beds[0],ageTicks:1,health:0}]})).toThrow('PLANTER_STATE_INVALID');
    expect(()=>planterStateCodec.parse({...initial,beds:[{...initial.beds[0],ageTicks:-1}]})).toThrow();
    backend.hasCapability=function(cap){return cap==='scene-query'?false:hasCapability.call(this,cap);};
    try{scene.step();expect(mount.read().beds[0]).toMatchObject({sampleAvailable:false,exposed:null,waterL:.5,ageTicks:0});}
    finally{backend.hasCapability=hasCapability;}
    const readThermal=world.thermal.readState;
    world.thermal.readState=function(key,...args){return key==='bed'?null:readThermal.call(this,key,...args);};
    try{scene.step();expect(mount.read().beds[0]).toMatchObject({sampleAvailable:false,temperatureC:null,waterL:.5,ageTicks:0});}
    finally{world.thermal.readState=readThermal;}
    expect(mount.snapshot()).toEqual(initial);

    mount.setIrrigationEnabled('bed',true);
    expect(mount.read().beds[0].irrigationEnabled).toBe(true);
    const readJoint=world.physics.getArticulationState;
    world.physics.getArticulationState=function(key,...args){return key==='gate'?null:readJoint.call(this,key,...args);};
    try{scene.step();expect(mount.read().beds[0]).toMatchObject({irrigationEnabled:false,valveFraction:null});}
    finally{world.physics.getArticulationState=readJoint;}
    expect(mount.read().beds[0]).toMatchObject({irrigationEnabled:false,valveFraction:0});
    mount.setIrrigationEnabled('bed',true); // exact unchanged handles may be re-approved
    // A visual pose deliberately out of sync with the actual closed solver
    // cannot supply water, even when the backend itself supports joints.
    const part=world.physics.entries.get('gate').parts.get('tap');
    part.node.position.y+=.5;part.node.updateMatrixWorld(true);
    expect(mount.read().beds[0]).toMatchObject({irrigationEnabled:false,valveFraction:null});
    expect(()=>mount.setIrrigationEnabled('bed',true)).toThrow('PLANTER_IRRIGATION_UNAVAILABLE');
    scene.step();
    expect(mount.read().beds[0]).toMatchObject({irrigationEnabled:false,valveFraction:0});
    mount.setIrrigationEnabled('bed',true);
    await world.setObjectActive('gate',false);await world.setObjectActive('gate',true);
    expect(mount.read().beds[0]).toMatchObject({irrigationEnabled:false,valveFraction:null});
    expect(()=>mount.setIrrigationEnabled('bed',true)).toThrow('PLANTER_IRRIGATION_UNAVAILABLE');
    expect(()=>mount.snapshot()).toThrow('PLANTER_CONFIG_STALE');
    mount.dispose();mount=mountScenePlanters(scene,config);
    mount.setIrrigationEnabled('bed',true);
    await world.setObjectActive('tank',false);await world.setObjectActive('tank',true);
    expect(mount.read().tank).toMatchObject({status:'retired',available:false});
    expect(mount.read().beds[0].irrigationEnabled).toBe(false);
    expect(()=>mount.setIrrigationEnabled('bed',true)).toThrow('PLANTER_IRRIGATION_UNAVAILABLE');
    expect(()=>mount.snapshot()).toThrow('PLANTER_CONFIG_STALE');
    mount.dispose();mount=mountScenePlanters(scene,config);
    // Actual solver replacement without changing ObjectStore or issuing a
    // streaming event is also a new valve incarnation.
    mount.setIrrigationEnabled('bed',true);
    const gate=world.store.get('gate'),oldEntry=world.physics.entries.get('gate');
    world.physics.removeObject('gate');scene.step();
    expect(mount.read().beds[0]).toMatchObject({irrigationEnabled:false,valveFraction:null});
    world.physics.addObject('gate',gate.manifest,gate.object);
    expect(world.store.get('gate')).toBe(gate);expect(world.physics.entries.get('gate')).not.toBe(oldEntry);
    expect(world.physics.setArticulationTarget('gate','tap',.5)).toBe(true);
    for(let i=0;i<30;i++)scene.step();
    expect(world.physics.getArticulationState('gate','tap').coordinate).toBeGreaterThan(.35);
    expect(mount.read().tank.waterL).toBe(1);
    expect(mount.read().beds[0]).toMatchObject({irrigationEnabled:false,valveFraction:null});
    expect(()=>mount.setIrrigationEnabled('bed',true)).toThrow('PLANTER_IRRIGATION_UNAVAILABLE');
    expect(()=>mount.snapshot()).toThrow('PLANTER_CONFIG_STALE');
    mount.dispose();mount=mountScenePlanters(scene,config);
    mount.setIrrigationEnabled('bed',true);
    await scene.remove({id:'gate'});await scene.addModel({id:'gate',asset:valve,level:'interactive',position:[-3,0,-4]});
    expect(mount.read().beds[0]).toMatchObject({irrigationEnabled:false,valveFraction:null});
    expect(()=>mount.setIrrigationEnabled('bed',true)).toThrow('PLANTER_IRRIGATION_UNAVAILABLE');
    expect(()=>mount.snapshot()).toThrow('PLANTER_CONFIG_STALE');
    mount.dispose();
    expect(()=>mountScenePlanters(scene,{...config,snapshot:{...initial,fixedDt:.5}})).toThrow('PLANTER_CONFIG_MISMATCH');
    mount=mountScenePlanters(scene,config);
    expect(mount.snapshot()).toEqual(initial);
    scene.close();expect(()=>mount.read()).toThrow('PLANTER_CLOSED');
  }finally{mount?.dispose();scene.close();}
},30000);

it('does not admit water delivery from the actual transform-only backend pose fallback',async()=>{
  installHeadlessAssetIO();
  const world=createWorldRuntime({assetModule:createAssetModule({volatile:true,manifestStore:null,libraryStore:null}),
    environmentFactory:()=>createBlankWorld({id:'render-planter-test'}),
    physicsFactory:()=>new PhysicsSystem({backend:new TransformPhysicsBackend()})});
  registerSceneRuntimeSkills(world);
  const scene=createSceneFacade(world,{ownsWorld:true});
  try{
    await world.init();bindManagedHost(scene,world);
    await world.spawn('table',{id:'bed',position:[0,0,3]});
    await world.spawn('table',{id:'tank',position:[4,0,3]});
    await world.spawn('house_door',{id:'gate',position:[0,0,-3]});
    expect(world.physics.solverEnabled).toBe(false);
    expect(world.physics.entries.get('gate').body).toBeNull();
    expect(world.physics.entries.get('gate').parts.get('door').joint).toBeNull();
    expect(world.physics.setArticulationTarget('gate','door',1.45)).toBe(true);
    expect(world.physics.getArticulationState('gate','door').coordinate).toBeCloseTo(1.45,6);
    const bed={id:'bed',capacityL:1,areaM2:1,exposure:{type:'authored',exposed:false},
      irrigation:{valveId:'gate',partName:'door',flowLps:1}};
    expect(()=>mountScenePlanters(scene,{beds:[bed],tank:{id:'tank',capacityL:1,initialWaterL:1}})).toThrow('PLANTER_TANK_UNAVAILABLE');
    // Rain-only authored gameplay content can still use transform-state; there
    // is no actual valve/tank solver or irrigation permission to fabricate.
    const mount=mountScenePlanters(scene,{beds:[{...bed,irrigation:null}]});
    try{for(let i=0;i<60;i++)scene.step();expect(mount.read().beds[0]).toMatchObject({waterL:0,growth:0,irrigationEnabled:false});}
    finally{mount.dispose();}
  }finally{scene.close();world.dispose();}
},30000);