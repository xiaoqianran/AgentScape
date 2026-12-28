import {it,expect} from 'vitest';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {parseManagedCheckpoint,restoreCheckpointKey} from '../../application/scene/ManagedCheckpoint.js';
const project={schema:'agentscape.scene-project',schemaVersion:1,name:'Checkpoint',environment:{type:'builtin',id:'monument-hall'},objects:[]};
it('restores managed falling body velocity and tick into a fresh scene',async()=>{
 const world=await openScene({project});let fresh;
 try{
   await world.addModel({id:'fall',asset:'builtin://cup',position:[0,5,0]});for(let i=0;i<10;i++)world.step();
   const before=world.inspectPhysics({id:'fall'});const checkpoint=(await world.saveCheckpoint()).value;
   fresh=await openScenePackage(checkpoint.bundle);fresh[restoreCheckpointKey](await parseManagedCheckpoint(JSON.stringify(checkpoint)));
   expect(fresh.inspectPhysics({id:'fall'})).toMatchObject({tick:10,motion:before.motion,position:before.position});
   for(let i=0;i<5;i++){world.step();fresh.step();}
   expect(fresh.inspectPhysics({id:'fall'}).position[1]).toBeCloseTo(world.inspectPhysics({id:'fall'}).position[1],5);
   const corrupted=structuredClone(checkpoint);corrupted.bodies[0].linearVelocity[0]=42;
   await expect(parseManagedCheckpoint(corrupted)).rejects.toMatchObject({code:'CHECKPOINT_INTEGRITY_MISMATCH'});
 }finally{fresh?.close();world.close();}
});
import {createWorldRuntime,registerSceneRuntimeSkills} from '../../application/createWorldRuntime.js';
import {findProjectEnvironment} from '../../modules/world/content/environments.js';
import {createSceneFacade} from '../../application/scene/SceneFacade.js';
import {createAssetModule} from '../../modules/asset/AssetModule.js';
it('preserves nonzero angular velocity and resting sleep state using solver, rejects agent scope', async()=>{
 const factory=await findProjectEnvironment('monument-hall').load();
 const runtime=createWorldRuntime({assetModule:createAssetModule({volatile:true,manifestStore:null,libraryStore:null}),environmentFactory:options=>factory({loadAssets:false,...options})});
 registerSceneRuntimeSkills(runtime);
 const world=createSceneFacade(runtime,{ownsWorld:true});let fresh;
 try {
   await runtime.init();
   await world.addModel({id:'motion',asset:'builtin://cup',position:[0,5,0]});
   await world.addModel({id:'sleep',asset:'builtin://cup',position:[5,2,0]});
   runtime.physics.setMotion('motion',{linearVelocity:[.5,-1,.2],angularVelocity:[.3,.4,.5],wake:true});
   runtime.physics.backend.sleepBody(runtime.physics.entries.get('sleep').body);
   const beforeMotion=world.inspectPhysics({id:'motion'}),beforeSleep=world.inspectPhysics({id:'sleep'});
   expect(beforeMotion.motion.angularVelocity[1]).toBeGreaterThan(.3);
   expect(beforeSleep.motion.sleeping).toBe(true);
   const checkpoint=(await world.saveCheckpoint()).value;
   fresh=await openScenePackage(checkpoint.bundle);fresh[restoreCheckpointKey](await parseManagedCheckpoint(checkpoint));
   expect(fresh.inspectPhysics({id:'motion'}).motion).toEqual(beforeMotion.motion);
   expect(fresh.inspectPhysics({id:'sleep'}).motion.sleeping).toBe(true);
   await world.addModel({id:'npc',asset:'builtin://agent',position:[0,0,0]});
   await expect(world.saveCheckpoint()).rejects.toMatchObject({code:'CHECKPOINT_UNSUPPORTED_STATE'});
   expect(world.observe({limit:20}).total).toBe(3);
 }finally{fresh?.close();world.close();}
});
import {assetDigest,canonicalAssetJson} from '../../modules/asset/model/AssetInputContracts.js';
it('rejects contradictory sleeping velocities and invalid schema with stable code',async()=>{
 const w=await openScene({project});
 try{
  await w.addModel({id:'fall',asset:'builtin://cup',position:[0,5,0]});w.step();
  const cp=(await w.saveCheckpoint()).value;
  const contradictory=structuredClone(cp);contradictory.bodies[0].sleeping=true;
  const {integrity,...payload}=contradictory;
  contradictory.integrity=await assetDigest(new TextEncoder().encode(canonicalAssetJson(payload)));
  await expect(parseManagedCheckpoint(contradictory)).rejects.toMatchObject({code:'CHECKPOINT_SCHEMA_INVALID'});
  await expect(parseManagedCheckpoint({...cp,schemaVersion:2})).rejects.toMatchObject({code:'CHECKPOINT_SCHEMA_INVALID'});
  expect(w.getLifecycleState()).toBe('ready');
 }finally{w.close();}
});

it('binds the managed SDK wrapper internally to its sole runtime and invalidates it at close',async()=>{
 const {AgentScape}=await import('../../sdk/engine/src/index.ts');
 const {managedHostWorld}=await import('../../application/scene/ManagedHostBindings.js');
 const w=await AgentScape.open({project,autoStart:false});
 let fresh;
 try{
   const world=managedHostWorld(w);
   expect(w).not.toHaveProperty('world');expect(w).not.toHaveProperty('renderer');
   expect(w.verify([])).toMatchObject({verification:{status:'unverified'},value:{status:'world-incomplete',verifiedCount:0}});
   expect(w.verify()).toMatchObject({verification:{status:'verified'},value:{checks:[{kind:'world-valid',verified:true}]}});
   await w.addModel({id:'binding-cup',asset:'builtin://cup',position:[0,3,0]});
   expect(world.physics.getPosition('binding-cup')).toEqual(w.inspectPhysics({id:'binding-cup'}).position);
   fresh=await AgentScape.open({bundle:(await w.save()).value,autoStart:false});
   expect(managedHostWorld(fresh)).not.toBe(world);
   expect(managedHostWorld(fresh).physics.getPosition('binding-cup')).toEqual(w.inspectPhysics({id:'binding-cup'}).position);
   w.close();
   expect(()=>managedHostWorld(w)).toThrow('MANAGED_HOST_UNAVAILABLE');
   expect(world.disposed).toBe(true);
 }finally{fresh?.close();w.close();}
});
