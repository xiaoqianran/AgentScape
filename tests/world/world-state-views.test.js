import { PartitionTracker } from '../../modules/world/runtime/spatial/PartitionTracker.js';
import { WorldPartition } from '../../modules/world/runtime/spatial/WorldPartition.js';
import { NavigationSystem } from '../../modules/world/runtime/systems/NavigationSystem.js';
import { it, expect, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { Scene, Group } from 'three';
import { WorldState } from '../../modules/world/runtime/WorldState.js';
import { createThreeView } from '../../modules/rendering/ThreeView.js';
import { SceneSerializer } from '../../modules/world/runtime/SceneSerializer.js';

const entity = () => ({id:'p',assetId:'piano',active:true,state:{key:42},
  transform:{position:[1,2,3],quaternion:[0,0,0,1],scale:[1,1,1]}});

it('runs the shared clock, Rapier, save and resume with three resolution forbidden', () => {
  const source = `
    import {registerHooks} from 'node:module';
    import assert from 'node:assert/strict';
    registerHooks({resolve(id,ctx,next) {
      if (id==='three'||id.startsWith('three/')) throw Error('Forbidden: '+id);
      return next(id,ctx);
    }});
    const {WorldRuntimeKernel}=await import('./modules/world/runtime/WorldRuntimeKernel.js');
    assert.equal(typeof WorldRuntimeKernel,'function');
    const {WorldState}=await import('./modules/world/runtime/WorldState.js');
    const {WorldTimeline}=await import('./modules/world/runtime/simulation/WorldTimeline.js');
    const {WorldPerception}=await import('./modules/world/runtime/WorldPerception.js');
    const {PartitionTracker}=await import('./modules/world/runtime/spatial/PartitionTracker.js');
    const {WorldPartition}=await import('./modules/world/runtime/spatial/WorldPartition.js');
    const {NavigationSystem}=await import('./modules/world/runtime/systems/NavigationSystem.js');
    const {RecastNavigationBackend}=await import('./modules/navigation/RecastNavigationBackend.js');
    const {RapierPhysicsBackend}=await import('./modules/physics/RapierPhysicsBackend.js');
    const {InteractionSystem}=await import('./modules/world/runtime/systems/InteractionSystem.js');
    const {SceneGraph}=await import('./modules/world/runtime/graph/SceneGraph.js');
    const {validateNativePhysics}=await import('./modules/world/runtime/NativePhysicsSnapshot.js');
    const {nativeColliderNavigationInputs}=await import('./modules/world/runtime/NativeNavigationGeometry.js');
    const interaction=new InteractionSystem({store:{},physics:{},spatial:{},events:{emit(){}}});
    const held=interaction.holdPoseAt([1,2,3],Math.PI/2,{translation:[0,0,-1]});
    assert.ok(Math.abs(held.position[0])<1e-10);
    assert.equal(held.position[1],2);
    assert.ok(Math.abs(held.position[2]-3)<1e-10);
    assert.equal(new SceneGraph({}).edges.size,0);
    assert.deepEqual(validateNativePhysics({schema:'agentscape.native-physics-state',schemaVersion:1,bodies:[]}).bodies,[]);
    const curved=await nativeColliderNavigationInputs([
      {shape:'cylinder',radius:.5,halfHeight:1},
      {shape:'capsule',radius:.5,halfHeight:1}
    ]);
    assert.deepEqual(curved.map(g=>Math.max(...g.positions.filter((_,i)=>i%3===1))),[1,1.5]);
    assert.deepEqual(curved.map(g=>Math.min(...g.positions.filter((_,i)=>i%3===1))),[-1,-1.5]);
    const physics=await new RapierPhysicsBackend().init(), sim=physics.createWorld();
    const body=physics.createBody(sim,{type:'dynamic',position:[1,2,3]});
    physics.createColliders(sim,body,[{shape:'box',halfExtents:[.1,.1,.1]}]);
    const world=new WorldState({step(w,dt){
      physics.step(sim,dt);
      const row=w.store.get('p');
      w.applyObjectTransform('p',{position:physics.bodyPose(body).position});
    }});
    world.store.add('p',${JSON.stringify(entity())});
    const actor={id:'actor',assetId:'actor',active:true,manifest:{type:'agent',actions:[]},state:{},
      transform:{position:[1,0,7],quaternion:[0,0,0,1],scale:[1,1,1]}};
    world.store.add('actor',actor);
    world.entities={get:()=>null};
    world.physics={raycast:()=>null};
    const timeline=new WorldTimeline(world);
    timeline.schedule(1,{kind:'sound',source:'p',category:'piano',radius:12,ticks:3});
    world.simulation.step();
    timeline.advance(1);
    assert.equal(timeline.observeSounds('actor')[0].category,'piano');
    const perception=new WorldPerception(world);
    assert.equal(perception.observe('actor').observations[0].id,'p');
    const tracker=new PartitionTracker(world.store,new WorldPartition());
    tracker.flush(); tracker.dispose();
    const navigation=new NavigationSystem({store:world.store,nativeEnvironmentColliders:[
      {shape:'box',halfExtents:[5,.1,5],translation:[0,-.1,0]}
    ],backend:new RecastNavigationBackend({staticWorker:false})});
    const path=await navigation.findPath([-3,0,-3],[3,0,3]);
    assert.equal(path.reachable,true);
    navigation.dispose();
    const before=world.simulation.snapshot();
    assert.ok(before.world[0].transform.position[1]<2);
    world.simulation.step();
    await world.simulation.restore(before);
    assert.equal(world.simulation.tick,1);
    assert.deepEqual(world.snapshot(),before.world);
    assert.equal(world.store.get('actor').manifest.type,'agent');
    world.dispose();physics.dispose(sim);
  `;
  execFileSync(process.execPath,['--input-type=module','-e',source]);
});

it('isolates two views, retries failed sync and remounts after disposal', () => {
  const world=new WorldState(), row=entity();
  world.store.add(row.id,row);
  const scene=new Scene(), release=vi.fn();
  const view=world.attachView(createThreeView({scene,renderer:{render:vi.fn()},instantiate:()=>new Group(),release}));
  const sync=vi.fn().mockImplementationOnce(()=>{throw Error('retry');});
  const other=world.attachView({sync,render:vi.fn()});
  view.render();
  expect(()=>other.render()).toThrow('retry');
  other.render();
  expect(sync.mock.calls[1][0].upsert[0]).toEqual(row);
  sync.mock.calls[1][0].upsert[0].state.key=55;
  expect(row.state.key).toBe(42);
  scene.children[0].position.x=90;
  expect([...new SceneSerializer().objects(world)][0].transform.position[0]).toBe(1);
  world.applyObjectTransform('p',{position:[4,2,3]});
  view.render();view.render();other.render();
  expect(scene.children[0].position.x).toBe(4);
  expect(sync).toHaveBeenCalledTimes(3);
  view.dispose();view.dispose();
  expect(release).toHaveBeenCalledTimes(1);
  expect(scene.children).toHaveLength(0);
  const replacement=world.attachView({sync,render:vi.fn()});
  replacement.render();
  expect(sync.mock.lastCall[0].upsert[0].transform.position[0]).toBe(4);
  world.store.delete('p'); other.render();
  expect(sync.mock.lastCall[0].removed).toEqual(['p']);
  world.dispose();
  expect(()=>replacement.render()).toThrow('VIEW_DISPOSED');
});

it('uses explicit navigation solids even without a visual mesh', async () => {
  const world=new WorldState();
  const row=entity();
  row.manifest={physics:{body:'fixed',colliders:[{shape:'box',halfExtents:[1,.5,1]}]}};
  row.transform.scale=[2,2,2];
  world.store.add(row.id,row);
  const backend={build:vi.fn(async()=>({success:false,code:'CAPTURED'}))};
  const navigation=new NavigationSystem({store:world.store,backend});
  await navigation.rebuild();
  const [{positions}]=backend.build.mock.calls[0][0];
  const ys=positions.filter((_,i)=>i%3===1);
  expect([Math.min(...ys),Math.max(...ys)]).toEqual([1,3]);
  world.dispose();
});

it('partition follows authoritative changes and ignores detached view poses', () => {
  const world=new WorldState(), row=entity();
  world.store.add('p',row);
  const partition=new WorldPartition({cellSize:4});
  const tracker=new PartitionTracker(world.store,partition);
  tracker.flush();
  expect(partition.queryRadius([1,2,3],.1)).toEqual(['p']);
  world.applyObjectTransform('p',{position:[21,2,3]});
  tracker.flush();
  expect(partition.queryRadius([1,2,3],.1)).toEqual([]);
  expect(partition.queryRadius([21,2,3],.1)).toEqual(['p']);
  tracker.dispose();world.dispose();
});
