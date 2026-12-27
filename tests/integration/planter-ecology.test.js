import {it,expect} from 'vitest';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {mountScenePlanters,planterStateCodec} from '../../application/scene/ScenePlanters.js';
import {mountSceneHeater} from '../../application/scene/SceneHeater.js';
import {compileSkillRecipe,runSkillRecipe} from '../../application/skills/SkillRecipe.js';
import {provePlanterEcology,plant,valve} from '../../examples/planter-ecology/proof.mjs';
import {managedHostWorld} from '../../application/scene/ManagedHostBindings.js';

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
    await world.setObjectActive('gate',false);await world.setObjectActive('gate',true);
    expect(mount.read().beds[0].irrigationEnabled).toBe(false);
    mount.setIrrigationEnabled('bed',true);
    await world.setObjectActive('tank',false);await world.setObjectActive('tank',true);
    expect(mount.read().beds[0].irrigationEnabled).toBe(false);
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