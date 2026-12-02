import * as THREE from 'three';
import {describe,it,expect,vi} from 'vitest';
import {WorldRuntime} from '../../modules/world/runtime/WorldRuntime.js';
import {createAssetModule} from '../../modules/asset/AssetModule.js';
import {portalDefinitions} from '../../modules/world/runtime/WorldPortalSystem.js';
import {SkillRegistry} from '../../application/skills/SkillRegistry.js';
import {createSceneFacade} from '../../application/scene/SceneFacade.js';
import {registerAgentSkills} from '../../application/skills/packs/agentSkills.js';

async function createWorld({thirdIsland=false}={}){
  const world=new WorldRuntime({assetModule:createAssetModule({manifestStore:null,libraryStore:null}),environmentFactory:()=>{
    const root=new THREE.Group(),colliders=[];
    for(const x of (thirdIsland?[-6,6,18]:[-6,6])){
      const floor=new THREE.Mesh(new THREE.BoxGeometry(6,.2,8));
      floor.position.set(x,-.1,0);root.add(floor);
      colliders.push({shape:'box',halfExtents:[3,.1,4],translation:[x,-.1,0]});
    }
    return {id:'portal-islands',root,colliders,navigationColliders:colliders,
      portals:[{id:'east',entry:[-6,0,0],exit:[6,0,0]},{id:'west',entry:[6,0,0],exit:[-6,0,0]},
        {id:'void',entry:[-6,0,0],exit:[0,0,0]},...(thirdIsland?[{id:'far-east',entry:[7,0,0],exit:[18,0,0]}]:[])],
      dispose(){root.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});}};
  }});
  await world.init();return world;
}

describe('explicit world portals',()=>{
  it('validates bounded directed definitions and copies coordinate arrays',()=>{
    const environment={portals:[{id:'a',entry:[0,0,0],exit:[10,0,0]}]};
    const definitions=portalDefinitions(environment);definitions[0].entry[0]=2;
    expect(environment.portals[0].entry).toEqual([0,0,0]);
    expect(()=>portalDefinitions({portals:[...environment.portals,...environment.portals]})).toThrow();
    expect(()=>portalDefinitions({portals:[{id:'a',entry:[0,0,0],exit:[.1,0,0]}]})).toThrow();
  });
  it('traverses disconnected islands explicitly, commits a physical pose, and supports undo and redo',async()=>{
    const world=await createWorld();
    try{
      await world.spawn('agent',{id:'actor',position:[-6,.05,0]});
      world.stepSimulation(1/60);
      const ordinary=await world.navigation.findPath([-6,0,0],[6,0,0]);
      expect(ordinary.reachable).toBe(false);
      expect(world.queries.listPortals().map(p=>p.id)).toEqual(['east','west','void']);
      const registry=new SkillRegistry({runtime:world});
      registerAgentSkills((name,options,handler)=>registry.register({name,...options,handler}),world);
      expect((await registry.invoke('listPortals')).result.map(p=>p.id)).toEqual(['east','west','void']);
      expect((await registry.invoke('observeAgents',{actorIds:['actor']})).result.schema).toBe('agentscape.perception-batch.v1');
      const invocation=await registry.invoke('traversePortal',{actorId:'actor',portalId:'east'});
      expect(invocation.success).toBe(true);
      const result=invocation.result;
      expect(registry.executionPolicy('traversePortal',result).outcome).toMatchObject({state:'verified',verified:true});
      expect(registry.executionPolicy('traversePortal',{...result,physicsVerified:false}).outcome).toMatchObject({state:'unverified',verified:false});
      expect(registry.executionPolicy('traversePortal',{status:'portal-blocked',committed:false,reason:'PORTAL_EXIT_BLOCKED'}).outcome).toMatchObject({state:'blocked',verified:false});
      expect(result).toMatchObject({status:'portal-traversed',committed:true,walked:false,physicsVerified:true});
      expect(world.physics.getPosition('actor')[0]).toBeCloseTo(6,3);
      world.stepSimulation(1/60);
      expect(world.physics.getPosition('actor')[0]).toBeCloseTo(6,3);
      await world.history.undo();
      expect(world.physics.getPosition('actor')[0]).toBeCloseTo(-6,3);
      await world.history.redo();
      expect(world.physics.getPosition('actor')[0]).toBeCloseTo(6,3);
      const returned=await world.commands.traversePortal('actor','west');
      expect(returned).toMatchObject({status:'portal-traversed',walked:false});
      expect(world.physics.getPosition('actor')[0]).toBeCloseTo(-6,3);
    }finally{world.dispose();}
  },30000);

  it('blocks an occupied exit, off-mesh destination, remote entry and busy actor without moving the actor',async()=>{
    const world=await createWorld();
    try{
      await world.spawn('agent',{id:'actor',position:[-6,.05,0]});
      await world.spawn('agent',{id:'blocker',position:[6,.05,0]});
      world.stepSimulation(1/60);
      const original=world.physics.getPosition('actor');
      expect(await world.commands.traversePortal('actor','west')).toMatchObject({status:'portal-blocked',reason:'PORTAL_OUT_OF_REACH',committed:false});
      expect(await world.commands.traversePortal('actor','void')).toMatchObject({status:'portal-blocked',reason:'PORTAL_EXIT_OFF_NAVMESH',committed:false});
      expect(await world.commands.traversePortal('actor','east')).toMatchObject({status:'portal-blocked',reason:'PORTAL_EXIT_BLOCKED',committed:false});
      expect(world.physics.getPosition('actor')).toEqual(original);
      const lease=world.agents.reserveTarget('actor','blocker','interaction');
      expect(lease.acquired).toBe(true);
      expect(await world.commands.traversePortal('actor','east')).toMatchObject({status:'portal-blocked',reason:'TARGET_RESERVED',committed:false});
      lease.release();
      world.remove('blocker');world.stepSimulation(1/60);
      expect(await world.commands.traversePortal('actor','east')).toMatchObject({status:'portal-traversed'});
    }finally{world.dispose();}
  },30000);
});

it('exposes declared links through SceneFacade and cooperatively cancels before portal publication',async()=>{
  const world=await createWorld();
  world.skills=new SkillRegistry({runtime:world});
  const scene=createSceneFacade(world);
  try{
    await world.spawn('agent',{id:'actor',position:[-6,.05,0]});
    world.stepSimulation(1/60);
    expect(scene.observe().portals).toEqual(scene.listPortals());
    expect(scene.observeAgents({actorIds:['actor']}).observations[0]).toMatchObject({actorId:'actor',status:'observed'});
    expect(()=>scene.observeAgents({actorIds:['actor','actor']})).toThrow();
    expect(()=>scene.interact({action:'portal',actor:'actor',portalId:'east',position:[6,0,0]})).toThrow();
    const original=world.navigation.findPath.bind(world.navigation);
    let release;
    const gate=new Promise(resolve=>{release=resolve;});
    const route=vi.spyOn(world.navigation,'findPath').mockImplementation(async(...args)=>{await gate;return original(...args);});
    const before=world.physics.getPosition('actor'),revision=scene.getRevision();
    const job=scene.interact({action:'portal',actor:'actor',portalId:'east'});
    expect(job.status).toBe('running');
    expect(()=>scene.interact({action:'portal',actor:'actor',portalId:'east'})).toThrow('SCENE_BUSY');
    expect(scene.cancelJob(job.id).cancellationRequested).toBe(true);
    release();
    expect(await scene.waitJob(job.id)).toMatchObject({status:'cancelled',result:{value:{committed:false,reason:'ACTION_CANCELLED'}}});
    expect(world.physics.getPosition('actor')).toEqual(before);
    expect(scene.getRevision()).toBe(revision);
    route.mockRestore();
    const next=scene.interact({action:'portal',actor:'actor',portalId:'east'});
    const completed=await scene.waitJob(next.id);
    expect(completed).toMatchObject({status:'succeeded',result:{verification:{status:'verified'},value:{movement:'portal',walked:false,physicsVerified:true}}});
    expect(scene.getRevision()).toBe(revision+1);
    expect(world.physics.getPosition('actor')[0]).toBeCloseTo(6,3);
  }finally{scene.close();world.dispose();}
},30000);

describe('read-only multi-portal route planning',()=>{
  it('plans a two-portal route on a real Recast snapshot without moving or recording history',async()=>{
    const world=await createWorld({thirdIsland:true});
    try{
      await world.spawn('agent',{id:'actor',position:[-7,.05,0]});
      world.stepSimulation(1/60);
      const start=world.physics.getPosition('actor'),history=world.history.status(),revision=world.revision;
      expect((await world.navigation.findPath(start,[19,0,0])).reachable).toBe(false);
      const registry=new SkillRegistry({runtime:world});
      registerAgentSkills((name,options,handler)=>registry.register({name,...options,handler}),world);
      const invocation=await registry.invoke('planPortalRoute',{actorId:'actor',position:[19,0,0]});
      expect(invocation.success).toBe(true);
      const result=invocation.result;
      expect(result).toMatchObject({status:'planned',reachable:true,executionVerified:false,portalCount:2,optimalWithinSnapshot:true});
      expect(result.legs.map(leg=>leg.kind)).toEqual(['walk','portal','walk','portal','walk']);
      expect(result.legs.filter(leg=>leg.kind==='portal').map(leg=>leg.portalId)).toEqual(['east','far-east']);
      expect(result.queryCount).toBeLessThanOrEqual(128);
      expect(world.physics.getPosition('actor')).toEqual(start);
      expect(world.history.status()).toEqual(history);expect(world.revision).toBe(revision);
      const local=await world.queries.planPortalRoute('actor',[-6,0,1]);
      expect(local).toMatchObject({reachable:true,portalCount:0});
      const limited=await world.queries.planPortalRoute('actor',[19,0,0],{maxQueries:1});
      expect(limited).toMatchObject({reachable:false,reason:'PORTAL_PLAN_BUDGET_EXHAUSTED',queryCount:1});
    }finally{world.dispose();}
  },30000);
  it('excludes occupied exits and off-mesh portal destinations from candidate routes',async()=>{
    const world=await createWorld();
    try{
      await world.spawn('agent',{id:'actor',position:[-6,.05,0]});
      await world.spawn('agent',{id:'blocker',position:[6,.05,0]});
      world.stepSimulation(1/60);
      const start=world.physics.getPosition('actor');
      expect(await world.queries.planPortalRoute('actor',[7,0,0])).toMatchObject({reachable:false,reason:'PORTAL_PLAN_NO_ROUTE'});
      expect(world.physics.getPosition('actor')).toEqual(start);
      world.remove('blocker');world.stepSimulation(1/60);
      expect(await world.queries.planPortalRoute('actor',[7,0,0])).toMatchObject({reachable:true,portalCount:1,executionVerified:false});
      const controller=new AbortController();controller.abort();
      expect(await world.queries.planPortalRoute('actor',[7,0,0],{signal:controller.signal})).toMatchObject({reachable:false,reason:'ACTION_CANCELLED',queryCount:0});
    }finally{world.dispose();}
  },30000);
});
