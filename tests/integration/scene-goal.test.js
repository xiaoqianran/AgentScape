import {it,expect} from 'vitest';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {beginSceneGoal} from '../../application/scene/SceneGoal.js';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {managedHostWorld,bindManagedHost} from '../../application/scene/ManagedHostBindings.js';
import {mountScenePlanters,planterStateCodec} from '../../application/scene/ScenePlanters.js';
import {openCodeProject} from '../../application/native-scene/CodeProject.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {buildCodeProject} from '../../dev/build-code-project.mjs';
import {plant,valve} from '../../examples/planter-ecology/proof.mjs';

const step=(scene,count)=>{for(let i=0;i<count;i++)scene.step();};
const alternativeGate='secondary_gate';
const realGate='irrigation_gate';
const joint=(world,id=realGate)=>world.physics.getArticulationState(id,'tap')?.coordinate;
const openGate=async(scene,name='open')=>{
  const job=scene.interact({action:'invoke',actor:'workshop_keeper',target:realGate,source:'asset',name,partName:'tap',args:{}});
  for(let i=0;i<3600&&scene.getJob(job.id).status==='running';i++){
    scene.step();if(i%12===0)await yieldTurn();else await Promise.resolve();
  }
  return scene.waitJob(job.id);
};
const stopBlock={schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Service stop',type:'service_stop',body:'fixed',
  components:[{id:'Block',shape:'box',position:[0,1.25,0],size:[.8,.2,.8],color:'#cf9770',collision:true}],motions:[]};

it('verifies a new solver outcome, not a different object, a pre-existing pose, or a stalled move',async()=>{
  installHeadlessAssetIO();
  const project=await buildCodeProject({entry:'examples/light-water-workshop/world.js',
    id:'world_f3c26dca702b449db483a8e270fabd20',name:'Light & Water'});
  const host=await openCodeProject({project,authorized:true,autoStart:false});
  const {scene,world}=host;
  bindManagedHost(scene,world);
  const monitor=checks=>beginSceneGoal({scene,targets:[realGate],checks,sample:()=>({height:joint(world)})});
  const checks=[{id:'open',metric:'height',min:.4,max:.6}];
  const goal=monitor(checks);
  try{
    expect(goal.verify()).toMatchObject({status:'incomplete',verified:false,initiallySatisfied:false,satisfied:false});
    await scene.addModel({id:alternativeGate,asset:valve,level:'interactive',position:[4,0,.8]});
    expect(world.physics.setArticulationTarget(alternativeGate,'tap',.5)).toBe(true);
    step(scene,90);
    expect(joint(world,alternativeGate)).toBeGreaterThan(.4);
    expect(goal.verify()).toMatchObject({status:'incomplete',verified:false,satisfied:false});
    expect(await openGate(scene)).toMatchObject({status:'succeeded',result:{verification:{status:'verified'}}});
    const opened=goal.verify();
    expect(opened).toMatchObject({status:'achieved',verified:true,satisfied:true});
    expect(opened.final.tick).toBeGreaterThan(opened.baseline.tick);
    expect(opened.final.revision).toBeGreaterThanOrEqual(opened.baseline.revision);
    expect(opened.final.values.height).toBeGreaterThan(.4);
    const already=monitor(checks);
    expect(already.verify()).toMatchObject({status:'already-satisfied',verified:false,initiallySatisfied:true,satisfied:true});
    step(scene,30);
    expect(already.verify()).toMatchObject({status:'already-satisfied',verified:false,satisfied:true});
    expect(await openGate(scene,'close')).toMatchObject({status:'succeeded'});
    expect(already.verify()).toMatchObject({status:'incomplete',verified:false,initiallySatisfied:true,satisfied:false});
    already.dispose();
    await scene.addModel({id:'service_stop',asset:stopBlock,position:[-2.2,0,.3]});
    const blockedGoal=monitor(checks);
    const blocked=await openGate(scene);
    expect(blocked).toMatchObject({status:'failed',result:{value:{reason:'STALL'}}});
    expect(blockedGoal.verify()).toMatchObject({status:'incomplete',verified:false,satisfied:false});
    const missing=beginSceneGoal({scene,targets:['missing_gate'],checks,sample:()=>({height:.5})});
    expect(missing.verify()).toMatchObject({status:'unavailable',verified:false,satisfied:null,baseline:null});
    const asyncGoal=beginSceneGoal({scene,targets:[realGate],checks,sample:async()=>{throw Error('not synchronous');}});
    expect(asyncGoal.verify()).toMatchObject({status:'unavailable',reason:'SCENE_GOAL_SAMPLE_UNAVAILABLE'});
    await scene.remove({id:realGate});
    await scene.addModel({id:realGate,asset:valve,level:'interactive',position:[-2.2,0,.3]});
    expect(blockedGoal.verify()).toMatchObject({status:'unavailable',reason:'SCENE_GOAL_BINDING_CHANGED'});
  }finally{goal.dispose();host.close();}
},60000);

it('samples metered irrigation, rejects missing proof and requires a fresh grant after save/reopen',async()=>{
  installHeadlessAssetIO();
  const extensionCodecs=[planterStateCodec];
  const scene=await openScene({project:{schema:'agentscape.scene-project',schemaVersion:1,
    name:'Goal verification dry garden',environment:{type:'builtin',id:'monument-hall'},objects:[]},extensionCodecs});
  const config={beds:[{id:'bed',areaM2:1,capacityL:1,initialWaterL:.1,exposure:{type:'authored',exposed:true},
    irrigation:{valveId:'gate',partName:'tap',flowLps:.1}}],tank:{id:'tank',capacityL:1,initialWaterL:.3},
    model:{rainMmPerHour:0,evaporationMmPerHour:0,transpirationMmPerHour:0}};
  const goal=(s,m,deltaMin=.05)=>beginSceneGoal({scene:s,targets:['bed','tank','gate'],
    checks:[{id:'soil-in-range',metric:'soil',min:.12,max:.85},{id:'delivery',metric:'delivered',deltaMin}],
    sample:()=>{const {sampleAvailable,waterL,ledger}=m.read().beds[0];
      return sampleAvailable?{soil:waterL,delivered:ledger.irrigationL}:null;}});
  let mount,reopened,restored;
  try{
    expect(await scene.addModel({id:'bed',asset:plant('verify_bed'),position:[0,0,4]})).toMatchObject({status:'succeeded'});
    expect(await scene.addModel({id:'gate',asset:valve,level:'interactive',position:[-3,0,-4]})).toMatchObject({status:'succeeded'});
    expect(await scene.addModel({id:'tank',asset:'builtin://table',position:[4,0,4]})).toMatchObject({status:'succeeded'});
    mount=mountScenePlanters(scene,config);
    const monitor=goal(scene,mount);
    const world=managedHostWorld(scene);
    expect(world.physics.setArticulationTarget('gate','tap',.5)).toBe(true);
    step(scene,90);
    expect(mount.read().beds[0]).toMatchObject({irrigationEnabled:false,waterL:.1});
    expect(monitor.verify()).toMatchObject({status:'incomplete',verified:false});
    mount.setIrrigationEnabled('bed',true);step(scene,60);
    const reached=monitor.verify();
    expect(reached).toMatchObject({status:'achieved',verified:true,satisfied:true});
    expect(reached.final.values.delivered).toBeGreaterThan(.05);
    expect(mount.read().tank.waterL).toBeGreaterThan(.15);
    mount.quiesce();
    const saved=mount.snapshot();
    await scene.extensionState.set(planterStateCodec.id,saved,{required:true});
    reopened=await openScenePackage((await scene.save()).value,{extensionCodecs});
    restored=mountScenePlanters(reopened,{...config,snapshot:reopened.extensionState.get(planterStateCodec.id)});
    const newGoal=goal(reopened,restored);
    scene.close();
    expect(monitor.verify()).toMatchObject({status:'unavailable',verified:false,satisfied:null});
    step(reopened,90);
    expect(restored.read().beds[0]).toMatchObject({irrigationEnabled:false});
    expect(restored.read().tank.waterL).toBeCloseTo(saved.tank.waterL,9);
    expect(newGoal.verify()).toMatchObject({status:'incomplete',verified:false,satisfied:true});
    restored.setIrrigationEnabled('bed',true);step(reopened,180);
    expect(newGoal.verify()).toMatchObject({status:'achieved',verified:true,satisfied:true});
    expect(restored.read().tank.waterL).toBeCloseTo(0,9);
    const exhausted=goal(reopened,restored);
    step(reopened,90);
    expect(exhausted.verify()).toMatchObject({status:'incomplete',verified:false,satisfied:true});
    const unusable=beginSceneGoal({scene:reopened,targets:['bed'],checks:[{id:'sample',metric:'soil',min:0}],
      sample:()=>({soil:NaN})});
    expect(unusable.verify()).toMatchObject({status:'unavailable',reason:'SCENE_GOAL_SAMPLE_UNAVAILABLE'});
    console.log('SCENE_GOAL_PROOF',JSON.stringify({startingL:reached.baseline.values.soil,firstL:reached.final.values.soil,
      firstDeliveryL:reached.final.values.delivered,restoredGrantL:newGoal.verify().final.values.delivered,exhaustedTankL:restored.read().tank.waterL}));
  }finally{restored?.dispose();reopened?.close();mount?.dispose();scene.close();}
},60000);
