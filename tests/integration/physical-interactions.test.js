import {setImmediate as yieldToEventLoop} from 'node:timers/promises';
import { it, expect, vi } from 'vitest';
import { createSession } from '../../application/createSession.js';
import { createMonumentHall } from '../../modules/world/content/monumentHall.js';
import * as THREE from 'three';

const boxRecipe = (mass = 1, body = 'dynamic') => ({ schema:'agentscape.asset-recipe', schemaVersion:1,
  id:`test/crate_${String(mass).replace('.', '_')}_${body}`, parts:[{ id:'body', geometry:{type:'box',size:[.4,.4,.4]}, position:[0,.2,0] }],
  capabilities:{level:'physical',physics:{body,mass,friction:.5,colliders:[{shape:'box',halfExtents:[.2,.2,.2],translation:[0,.2,0]}]}} });

async function setup(mass = 1) {
  const session = createSession(null, { environmentFactory:() => createMonumentHall({loadAssets:false}) });
  await session.world.init();
  await session.scene.addModel({id:'actor',asset:'builtin://agent',position:[0,0,0]});
  await session.scene.addModel({id:'new_crate',asset:boxRecipe(mass),position:[.65,0,0]});
  for (let n=0;n<30;n++) session.scene.step();
  return session;
}

async function finish(scene, job, limit = 1200) {
  for (let n=0;n<limit && scene.getJob(job.id).status === 'running';n++) {
    scene.step();
    if(n%12===0)await yieldToEventLoop(); else await Promise.resolve();
  }
  expect(scene.getJob(job.id).status).not.toBe('running');
  return scene.waitJob(job.id);
}

it.each([.5, 5])('discovers and pushes a previously unknown %s kg crate one meter using solver forces', async mass => {
  const {scene,world} = await setup(mass);
  try {
    const available = scene.inspect('new_crate',{actor:'actor'}).actions.find(action=>action.action==='push');
    expect(available).toMatchObject({available:true,parameters:{distance:{unit:'meter'}}});
    const pose = vi.spyOn(world.physics,'setPosition');
    const force = vi.spyOn(world.physics,'applyForce');
    const task = scene.interact({actor:'actor',target:'new_crate',action:'push',args:{direction:[1,0,0],distance:1}});
    const result = await finish(scene,task);
    expect(result, JSON.stringify(result)).toMatchObject({status:'succeeded',result:{verification:{status:'verified'},value:{physicsVerified:true,evidenceKind:'rigid-body-force',targetReached:true,settled:true}}});
    expect(result.result.value.progress).toBeCloseTo(1,1);
    expect(force).toHaveBeenCalled(); expect(pose).not.toHaveBeenCalled();
    expect(world.physics.getPosition('new_crate')[0]).toBeCloseTo(1.65,1);
    expect(world.physics.getMotion('new_crate').linearSpeed).toBeLessThan(.08);
  } finally {scene.close();world.dispose();}
}, 30_000);

it('reports a collision-blocked push as unverified and preserves actual partial motion', async () => {
  const {scene,world} = await setup();
  try {
    await scene.addModel({id:'wall',asset:boxRecipe(1,'fixed'),position:[1.5,0,0]});
    const result = await finish(scene,scene.interact({actor:'actor',target:'new_crate',action:'push',args:{direction:[1,0,0],distance:1}}));
    expect(result.status).toBe('failed');
    expect(result.result.value).toMatchObject({reason:'STALL',verified:false});
    expect(result.result.value.progress).toBeGreaterThan(.05);
    expect(world.physics.getPosition('new_crate')[0]).toBeLessThan(1.15);
  } finally {scene.close();world.dispose();}
});

it('drags a dynamic chair through its declared colliders without a chair-specific Agent skill', async () => {
  const {scene,world} = await setup();
  try {
    await scene.remove({id:'new_crate'});
    const chair = world.assetModule.getManifest('chair');
    chair.physics.body = 'dynamic'; chair.physics.mass = 3;
    await world.assetModule.registerManifest(chair,{replace:true});
    await scene.addModel({id:'movable_chair',asset:'builtin://chair',position:[-.85,0,0]});
    for(let n=0;n<60;n++) scene.step();
    const result = await finish(scene,scene.interact({actor:'actor',target:'movable_chair',action:'drag',args:{direction:[1,0,0],distance:.3}}));
    expect(result,JSON.stringify(result)).toMatchObject({status:'succeeded',result:{value:{physicsVerified:true,action:'drag'}}});
    expect(result.result.value.progress).toBeCloseTo(.3,1);
  } finally {scene.close();world.dispose();}
});

async function addFixture(world, scene, manifest, factory, position) {
  await world.assetModule.registerManifest(manifest);
  world.assetModule.loader.registerFactory(manifest.id,factory);
  await scene.addModel({id:manifest.id,asset:`builtin://${manifest.id}`,position});
}

it('rotates a wheel with torque and verifies its actual orientation and rest state', async () => {
  const {scene,world} = await setup();
  try {
    await scene.remove({id:'new_crate'});
    await addFixture(world,scene,{id:'unseen_wheel',type:'wheel',source:{kind:'builtin'},actions:[],
      physics:{body:'dynamic',mass:2,lockTranslation:[true,true,true],lockRotation:[true,false,true],
        colliders:[{shape:'cylinder',radius:.3,halfHeight:.08}]}},
    ()=>new THREE.Mesh(new THREE.CylinderGeometry(.3,.3,.16),new THREE.MeshStandardMaterial()),[.85,.8,0]);
    const torque = vi.spyOn(world.physics,'applyTorque');
    const result = await finish(scene,scene.interact({actor:'actor',target:'unseen_wheel',action:'rotate',args:{axis:[0,1,0],angle:1}}));
    expect(result,JSON.stringify(result)).toMatchObject({status:'succeeded',result:{value:{evidenceKind:'rigid-body-torque',physicsVerified:true}}});
    expect(result.result.value.progress).toBeCloseTo(1,1); expect(torque).toHaveBeenCalled();
  } finally {scene.close();world.dispose();}
});

it.each(['prismatic','revolute'])('controls an unlabelled %s joint using limits and verifies solver completion', async jointType => {
  const {scene,world} = await setup();
  try {
    await scene.remove({id:'new_crate'});
    const manifest = {id:'unseen_drawer',type:'drawer',source:{kind:'builtin'},actions:[],
      physics:{body:'fixed',colliders:[{shape:'box',halfExtents:[.1,.1,.1],translation:[0,-.4,0]}]},
      parts:{drawer:{node:'Drawer',actions:[],targets:{},physics:{body:'dynamic',mass:1,colliders:[{shape:'box',halfExtents:[.2,.1,.2]}]},
        joint:{type:jointType,axis:jointType === 'prismatic' ? [0,0,1] : [0,1,0],limits:[0,.5],parentAnchor:[0,0,0],childAnchor:[0,0,0],motor:{stiffness:80,damping:12}}}}};
    await addFixture(world,scene,manifest,()=>{
      const root = new THREE.Group(), drawer = new THREE.Mesh(new THREE.BoxGeometry(.4,.2,.4),new THREE.MeshStandardMaterial());
      drawer.name='Drawer';root.add(drawer);return root;
    },[.85,.8,0]);
    const action = jointType === 'prismatic' ? 'slide' : 'rotateJoint';
    expect(scene.inspect('unseen_drawer',{actor:'actor'}).actions.find(entry=>entry.action===action).available).toBe(true);
    const result = await finish(scene,scene.interact({actor:'actor',target:'unseen_drawer',action,args:{part:'drawer',target:.3}}));
    expect(result,JSON.stringify(result)).toMatchObject({status:'succeeded',result:{value:{evidenceKind:'joint-motor',physicsVerified:true,coordinate:expect.any(Number)}}});
    expect(world.physics.getArticulationState('unseen_drawer','drawer').coordinate).toBeCloseTo(.3,1);
    // Numeric joint poses survive the existing history path without a semantic action label.
    expect(await world.history.undo()).toBeTruthy();
    expect(world.physics.getArticulationState('unseen_drawer','drawer').coordinate).toBeCloseTo(0,1);
    expect(await world.history.redo()).toBeTruthy();
    expect(world.physics.getArticulationState('unseen_drawer','drawer').coordinate).toBeCloseTo(.3,1);
    const invalid = await finish(scene,scene.interact({actor:'actor',target:'unseen_drawer',action,args:{part:'drawer',target:.7}}));
    expect(invalid).toMatchObject({status:'failed',result:{value:{reason:'JOINT_LIMIT_EXCEEDED'}}});
  } finally {scene.close();world.dispose();}
});

it('executes a new named asset action through the compiled-command Skill and the same verified Scene job',async()=>{
  const {scene,world}=await setup();
  try{
    await scene.remove({id:'new_crate'});
    const name='deployCanopy',target='canopy_fixture',partName='rail',actor='actor';
    const manifest={id:target,type:'prop',source:{kind:'builtin'},actions:[name,'stowCanopy'],
      physics:{body:'fixed',colliders:[{shape:'box',halfExtents:[.1,.1,.1],translation:[0,-.4,0]}]},
      parts:{[partName]:{node:'Rail',actions:[name,'stowCanopy'],targets:{[name]:.3,stowCanopy:0},
        physics:{body:'dynamic',mass:1,colliders:[{shape:'box',halfExtents:[.2,.1,.2]}]},
        joint:{type:'prismatic',axis:[0,0,1],limits:[0,.5],parentAnchor:[0,0,0],childAnchor:[0,0,0],motor:{stiffness:80,damping:12}}}}};
    await addFixture(world,scene,manifest,()=>{
      const root=new THREE.Group(),rail=new THREE.Mesh(new THREE.BoxGeometry(.4,.2,.4),new THREE.MeshStandardMaterial());
      rail.name='Rail';root.add(rail);return root;
    },[.85,.8,0]);
    const {compileInteractionIntent}=await import('../../modules/world/runtime/behavior/BehaviorCompiler.js');
    const base={id:'deploy',actorId:actor,targetId:target,capability:name,name,partName,args:{}};
    const cmd=compileInteractionIntent({...base,source:'asset'});
    expect(scene.inspect(target,{actor}).capabilities).toEqual(expect.arrayContaining([expect.objectContaining({name,source:'asset',partName})]));
    const run=async(command,profile='builder')=>{
      let result;
      const pending=world.skills.invoke('executeBehaviorCommand',{command},{profile,actor}).then(value=>{result=value;});
      for(let frame=0;frame<2500&&!result;frame++){
        scene.step();if(frame%12===0)await yieldToEventLoop();else await Promise.resolve();
      }
      expect(result).toBeDefined();await pending;return result;
    };
    expect(await run(cmd,'viewer')).toMatchObject({success:false,error:{code:'forbidden'}});
    expect(()=>scene.interactActor({action:'invoke',actor,target,name,source:'asset',partName,args:{}})).toThrow('ACTION_UNSUPPORTED');
    expect(await run(compileInteractionIntent({...base,capability:'nonexistent',name:'nonexistent',source:'asset'}))).toMatchObject({success:false,error:{code:'ACTION_UNSUPPORTED'}});
    const state=scene.registerStateMachine({id:target,attachTo:'runtime',initialState:{mode:'idle'},
      transitions:[{name,effects:[{field:'mode',op:'set',value:'logical'}]}]});
    // Without source or part both providers advertise the same name.
    const ambiguous=compileInteractionIntent({id:'ambiguous',actorId:actor,targetId:target,capability:name,name});
    expect(await run(ambiguous)).toMatchObject({success:false,error:{code:'ACTION_SOURCE_REQUIRED'}});
    const invalid=compileInteractionIntent({...base,source:'asset',args:{unknown:true}});
    expect(await run(invalid)).toMatchObject({success:false,error:{code:'ACTION_ARGUMENTS_UNSUPPORTED'}});
    expect(world.physics.getArticulationState(target,partName).coordinate).toBeCloseTo(0,1);
    const result=await run(JSON.parse(JSON.stringify(cmd)));
    expect(result,JSON.stringify(result)).toMatchObject({success:true,result:{status:'succeeded',verification:{status:'verified'},
      outcome:{physicsVerified:true},value:{targetReached:true,settled:true,evidenceKind:'joint-motor'}}});
    console.log('COMPILED_REGISTERED_ACTION',name,world.physics.getArticulationState(target,partName).coordinate);
    expect(world.physics.getArticulationState(target,partName).coordinate).toBeCloseTo(.3,1);
    const criteria=[{id:'proof',kind:'interaction-verified',targetId:target,capability:name,source:'asset',partName}];
    expect(scene.verify(criteria).verification.status).toBe('verified');
    expect(scene.verify([{...criteria[0],source:'project'}]).verification.status).toBe('unverified');
    const stow=compileInteractionIntent({...base,id:'stow',capability:'stowCanopy',name:'stowCanopy',source:'asset'});
    expect(await run(stow)).toMatchObject({success:true,result:{status:'succeeded',verification:{status:'verified'}}});
    await scene.addModel({id:'rail_stop',asset:boxRecipe(1,'fixed'),position:[.85,.6,.45]});
    const blocked=await run(cmd);
    expect(blocked,JSON.stringify(blocked)).toMatchObject({success:true,result:{status:'failed',verification:{status:'unverified'}}});
    console.log('COMPILED_REGISTERED_BLOCKED',blocked.result.value?.reason,world.physics.getArticulationState(target,partName).coordinate);
    expect(world.physics.getArticulationState(target,partName).coordinate).toBeLessThan(.25);
    expect(scene.verify(criteria).verification.status).toBe('unverified');
    expect(state).toBeTruthy();
  }finally{scene.close();world.dispose();}
},30000);

it('cancels an active force task without teleporting or continuing to apply forces', async () => {
  const {scene,world} = await setup();
  try {
    const force = vi.spyOn(world.physics,'applyForce');
    const task = scene.interact({actor:'actor',target:'new_crate',action:'push',args:{direction:[1,0,0],distance:1}});
    for(let n=0;n<45;n++) { scene.step();await Promise.resolve(); }
    expect(force).toHaveBeenCalled();
    expect(scene.inspect('new_crate').pending).toBe(true);
    const position = world.physics.getPosition('new_crate')[0];
    scene.cancelJob(task.id);
    const count = force.mock.calls.length;
    const result = await finish(scene,task);
    expect(result).toMatchObject({status:'cancelled',result:{verification:{status:'unverified'}}});
    expect(force.mock.calls.length).toBe(count);
    expect(world.physics.getPosition('new_crate')[0]).toBeGreaterThanOrEqual(position-.01);
    expect(world.interactions.physicalTasks.size).toBe(0);
  } finally {scene.close();world.dispose();}
});

it('rejects invalid inputs and never enables force actions for fixed or held objects', async () => {
  const {scene,world} = await setup();
  try {
    for (const args of [{direction:[0,0,0],distance:1},{direction:[0,1,0],distance:1},{direction:[1,0,0],distance:-1},{direction:[1,0,0],distance:1,maxForce:Infinity}]) {
      expect(()=>scene.interact({actor:'actor',target:'new_crate',action:'push',args})).toThrow();
    }
    await scene.addModel({id:'fixed_chair',asset:'builtin://chair',position:[2,0,0]});
    expect(scene.inspect('fixed_chair').actions.find(entry=>entry.action==='push')).toMatchObject({available:false,reason:'TARGET_NOT_DYNAMIC'});
    const result = await finish(scene,scene.interact({actor:'actor',target:'fixed_chair',action:'push',args:{direction:[1,0,0],distance:1}}));
    expect(result).toMatchObject({status:'failed',result:{value:{reason:'TARGET_NOT_DYNAMIC'}}});
  } finally {scene.close();world.dispose();}
});
