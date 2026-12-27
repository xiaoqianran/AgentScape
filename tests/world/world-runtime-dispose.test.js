import * as THREE from 'three';
import { threeSceneHost } from '../../modules/world/runtime/ThreeSceneHost.js';
import { expect, it, vi } from 'vitest';
import { WorldRuntime } from '../../modules/world/runtime/WorldRuntime.js';

it('disposes objects without rebuilding semantic relations during teardown', () => {
  const object = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  const store = new Map([['a', { object }]]);
  const runtime = Object.assign(Object.create(WorldRuntime.prototype), {
    sceneHost:threeSceneHost,ready:true,
    store:{ list:()=>[...store], delete:(id)=>store.delete(id) },
    physics:{ removeObject:vi.fn(), dispose:vi.fn() },
    navigation:{ dispose:vi.fn() },
    interactions:{ cancelPending:vi.fn() },
    scene:{ remove:vi.fn(), traverse:(fn)=>{} },
    sceneGraph:{ reset:vi.fn(), update:vi.fn() },
    rendering:{ dispose:vi.fn() },
    events:{ clear:vi.fn() }
  });
  const navigationDispose = runtime.navigation.dispose;
  const renderingDispose=runtime.rendering.dispose;
  runtime.dispose();
  runtime.dispose();
  expect(runtime.interactions.cancelPending).toHaveBeenCalledWith('RUNTIME_DISPOSED');
  expect(runtime.sceneGraph.reset).toHaveBeenCalledOnce();
  expect(runtime.sceneGraph.update).not.toHaveBeenCalled();
  expect(runtime.physics.dispose).toHaveBeenCalledOnce();
  expect(navigationDispose).toHaveBeenCalledOnce();
  expect(runtime.navigation).toBeNull();
  expect(renderingDispose).toHaveBeenCalledOnce();
  expect(runtime.rendering).toBeNull();
  expect(runtime.ready).toBe(false);
  expect(runtime.disposed).toBe(true);
  expect(store.size).toBe(0);
});

it.each(['mutate','exclusiveMutation'])('does not commit a late %s after Runtime disposal',async method=>{
  const {createSession}=await import('../../application/createSession.js');
  const {createBlankWorld}=await import('../../modules/world/content/blankWorld.js');
  const {world,scene}=createSession(null,{environmentFactory:createBlankWorld});
  await world.init();
  let release,started;
  const gate=new Promise(resolve=>{release=resolve;});
  const entered=new Promise(resolve=>{started=resolve;});
  const revision=world.revision;
  const commit=vi.spyOn(world.history,'commit');
  const pending=world[method]('late-operation',async()=>{started();await gate;return {committed:true};});
  const outcome=pending.then(value=>({value}),error=>({error}));
  await entered;
  try {
    world.dispose();
    release();
    expect(await outcome).toMatchObject({error:{code:'WORLD_RUNTIME_DISPOSED'}});
    expect(commit).not.toHaveBeenCalled();
    expect(world.revision).toBe(revision);
    expect(world.faultCode).toBeUndefined();
    expect(world.mutationOwner).toBeNull();
    expect(world.history.pending).toBeNull();
    expect(world.store.size).toBe(0);
  } finally {release();await outcome;scene.close();world.dispose();}
});

it('cannot resurrect history or advance revision when an external undo finishes after disposal',async()=>{
  const {createSession}=await import('../../application/createSession.js');
  const {createBlankWorld}=await import('../../modules/world/content/blankWorld.js');
  const {world,scene}=createSession(null,{environmentFactory:createBlankWorld});
  await world.init();
  let release,started;
  const gate=new Promise(resolve=>{release=resolve;});
  const entered=new Promise(resolve=>{started=resolve;});
  world.history.recordExternal('external-edit',{value:0},{value:1},async()=>{started();await gate;});
  const revision=world.revision;
  const pending=world.history.undo().then(value=>({value}),error=>({error}));
  await entered;
  try {
    world.dispose();
    expect(world.history.status()).toMatchObject({undo:0,redo:0});
    release();
    expect(await pending).toMatchObject({error:{code:'WORLD_RUNTIME_DISPOSED'}});
    expect(world.history.status()).toMatchObject({undo:0,redo:0});
    expect(world.revision).toBe(revision);
    expect(world.history.applying).toBe(false);
    expect(world.mutationOwner).toBeNull();
  } finally {release();await pending;scene.close();world.dispose();}
});

it('releases delayed asset loads without rolling a disposed Runtime back into existence',async()=>{
  const {createSession}=await import('../../application/createSession.js');
  const {createBlankWorld}=await import('../../modules/world/content/blankWorld.js');
  const {world,scene}=createSession(null,{environmentFactory:createBlankWorld});
  await world.init();
  await scene.addModel({id:'probe',asset:'builtin://cup'});
  const snapshot=world.snapshot(),revision=world.revision;
  const assets=world.assetModule,original=assets.instantiate.bind(assets);
  const apply=vi.spyOn(world.serializer,'applyScene');
  let release,started;
  const gate=new Promise(resolve=>{release=resolve;});
  const entered=new Promise(resolve=>{started=resolve;});
  let lateObject;
  assets.instantiate=async(...args)=>{
    const value=await original(...args);lateObject=value.object;started();await gate;return value;
  };
  world.simulation.play();
  const pending=world.restore(snapshot).then(value=>({value}),error=>({error}));
  await entered;
  try {
    world.dispose();
    release();
    expect(await pending).toMatchObject({error:{code:'WORLD_RUNTIME_DISPOSED'}});
    expect(apply).toHaveBeenCalledOnce();
    expect(world.faultCode).toBeUndefined();
    expect(world.sceneGraph.batchDepth).toBe(0);
    expect(world.store.size).toBe(0);
    expect(lateObject.parent).toBeNull();
    expect(assets.loader.stats().references).toBe(0);
    expect(world.simulation.running).toBe(false);
    expect(world.revision).toBe(revision);
  } finally {release();await pending;assets.instantiate=original;scene.close();world.dispose();}
});

it('rejects a late batch result when its world is disposed',async()=>{
  const {createSession}=await import('../../application/createSession.js');
  const {createBlankWorld}=await import('../../modules/world/content/blankWorld.js');
  const {world,scene}=createSession(null,{environmentFactory:createBlankWorld});
  await world.init();
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  const pending=world.withEditBatch(async()=>{await gate;return {committed:true};});
  const outcome=pending.then(value=>({value}),error=>({error}));
  try {
    world.dispose();release();
    expect(await outcome).toMatchObject({error:{code:'WORLD_RUNTIME_DISPOSED'}});
    expect(world.mutationOwner).toBeNull();
  } finally {release();await outcome;scene.close();world.dispose();}
});
