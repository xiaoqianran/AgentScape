import { it, expect } from 'vitest';
import * as THREE from 'three';
import { attach } from '../../sdk/engine/src/index.ts';

it('borrows host meshes and verifies real pickup and placement', async () => {
  const scene = new THREE.Scene();
  const core = attach(scene);
  expect(core.list()).toEqual([]);
  core.dispose();
  function box(x,y,z,px,py) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(x,y,z));
    mesh.position.set(px,py,0);
    scene.add(mesh);
    return mesh;
  }
  const ground = box(20,.2,20,0,-.1);
  const parcel = box(.26,.26,.26,.72,.13);
  const table = box(1.1,.8,1.1,3.1,.4);
  const world = await attach(scene, { camera: new THREE.PerspectiveCamera(),
    renderer: {render(){ throw Error('host owns rendering'); },extensions:{has:()=>false}}, walkableMesh:ground });
  async function finish(promise) {
    let done = false;
    promise.then(()=>{done=true},()=>{done=true});
    for(let i=0;i<2000 && !done;i++) {
      world.step();
      if(i%12===0) await new Promise(resolve=>setImmediate(resolve));
      else await Promise.resolve();
    }
    expect(done).toBe(true);
    return promise;
  }
  try {
    world.update(0);
    const binding = world.physics.add(parcel,{id:'parcel',body:'dynamic',mass:1,carryable:true,manipulable:true});
    world.register(table,{id:'desk',label:'Desk',physics:{body:'fixed'},
      surfaces:[{id:'top',localPosition:[0,.4,0],size:[1.1,1.1]}]});
    const visual = new THREE.Group();
    const worker = await world.agents.add(visual,{id:'worker',position:[0,0,0]});
    expect(world.get('worker')).toBe(visual);
    for(let i=0;i<30;i++) world.step();
    const actor = worker;
    expect(()=>actor.pickup(ground)).toThrow('NATIVE_OBJECT_NOT_BOUND');
    for (const job of [()=>actor.pickup(parcel),()=>actor.place(table,'top')]) {
      expect(await finish(job())).toMatchObject({status:'succeeded',result:{verification:{status:'verified'}}});
    }
    expect(parcel.position.y).toBeCloseTo(.93,1);
    binding.remove();
    expect(()=>actor.pickup(parcel)).toThrow('NATIVE_OBJECT_NOT_BOUND');
  } finally { world.dispose(); }
  expect(scene.children).toEqual([ground,parcel,table]);
});

import { physics } from '../../sdk/engine/src/physics.mjs';
it('installs the native engine only on demand and detaches it on uninstall', async () => {
  const scene = new THREE.Scene();
  const core = attach(scene);
  const plugin = physics({camera:new THREE.PerspectiveCamera(),renderer:{render(){},extensions:{has:()=>false}}});
  expect(scene.children).toHaveLength(0);
  const uninstall = core.use(plugin);
  const engine = await plugin.ready;
  expect(scene.children).toContain(engine.native.root);
  expect(uninstall()).toBe(true);
  expect(scene.children).toHaveLength(0);
  core.dispose();
});
it('cancels installation when the semantic world is disposed immediately', async () => {
  const scene = new THREE.Scene();
  const core = attach(scene);
  const plugin = physics({camera:new THREE.PerspectiveCamera(),renderer:{render(){},extensions:{has:()=>false}}});
  core.use(plugin);
  core.dispose();
  await expect(plugin.ready).rejects.toThrow('PHYSICS_PLUGIN_CANCELLED');
  expect(scene.children).toHaveLength(0);
});

it('keeps borrowed identities, collision subscriptions and host assets independent', async () => {
  expect(() => physics()).toThrow('NATIVE_BINDING_INVALID');
  const scene = new THREE.Scene(), core = attach(scene);
  const box = new THREE.Mesh(new THREE.BoxGeometry(.5,.5,.5));
  const floor = new THREE.Mesh(new THREE.BoxGeometry(10,.2,10));
  floor.position.y = -.1;
  box.position.y = 1;
  scene.add(box,floor);
  core.register(box,{id:'borrowed'});
  const plugin = physics({camera:new THREE.PerspectiveCamera(),renderer:{render(){},extensions:{has:()=>false}}});
  const uninstall = core.use(plugin);
  const engine = await plugin.ready;
  try {
    const binding = engine.physics.add(box,{type:'dynamic',mass:1,tags:['cargo']});
    engine.physics.add(floor,{id:'ground',body:'fixed'});
    expect(binding.id).toBe('borrowed');
    expect(core.getObject('ground')).toBe(floor);
    expect(engine.nearest([0,0,0],{tag:'cargo'})).toBe(box);
    expect(engine.within([0,0,0],2,{tag:'cargo'})).toEqual([box]);
    expect(() => engine.physics.teleport(floor,[1,2,3])).toThrow('BODY_NOT_DYNAMIC');
    expect(() => engine.physics.applyImpulse(box,[NaN,0,0])).toThrow('EXPECTED_FINITE_VEC3');
    engine.physics.teleport(box,[0,2,0]);
    engine.physics.setVelocity(box,[0,-1,0]);
    const hits = [];
    const off = engine.physics.onCollision(box, other => hits.push(other));
    for (let n=0;n<180;n++) engine.step();
    expect(hits).toContain(floor);
    expect(off()).toBe(true);
    expect(off()).toBe(false);
    expect(binding.remove()).toBe(true);
    expect(binding.remove()).toBe(false);
    expect(core.getObject('borrowed')).toBe(box);
    expect(engine.get('borrowed')).toBeNull();
    const loader = {async loadAsync(url){ return {scene:box,url}; }};
    expect((await engine.assetIO.generate(async ()=>'item.glb','crate',{loader})).scene).toBe(box);
    await expect(engine.assetIO.generate(async ()=>null,'bad')).rejects.toThrow('INVALID_ASSET');
  } finally {
    uninstall();
    expect(core.getObject('ground')).toBeNull();
    expect(core.getObject('borrowed')).toBe(box);
    core.dispose();
  }
});

it('syncs a parented avatar, supports actions and expires stale handles', async () => {
  const scene = new THREE.Scene(), parent = new THREE.Group(), visual = new THREE.Group();
  scene.add(parent);
  parent.position.x = 3;
  parent.rotation.y = .45;
  parent.add(visual);
  const floor = new THREE.Mesh(new THREE.BoxGeometry(20,.2,20));
  floor.position.y = -.1;
  scene.add(floor);
  const engine = await attach(scene,{camera:new THREE.PerspectiveCamera(),
    renderer:{render(){},extensions:{has:()=>false}},walkableMesh:floor});
  try {
    const agent = await engine.agents.add(visual,{id:'alice',position:[0,0,0],
      animations:[new THREE.AnimationClip('idle',1,[])]});
    expect(engine.getObject(visual)).toBe(visual);
    expect(engine.getObject('alice')).toBe(visual);
    expect(engine.unregister(visual)).toBe(false); // actors use their own remove()
    expect(agent.play('idle').isRunning()).toBe(true);
    engine.advance(1/60);
    expect(visual.parent).toBe(parent);
    expect(visual.getWorldPosition(new THREE.Vector3()).x).toBeCloseTo(0);
    expect(agent.tools()).toContain('pickup');
    expect(agent.observe().observations[0].actorId).toBe('alice');
    const forget = agent.actions.define('echo',({value})=>value);
    expect(agent.execute('echo',{value:3})).toBe(3);
    forget();
    expect(()=>agent.execute('echo')).toThrow('ACTION_UNSUPPORTED');
    expect((await agent.remove()).status).toBe('succeeded');
    expect(engine.getObject(visual)).toBeNull();
    expect(engine.getObject('alice')).toBeNull();
    expect(()=>agent.observe()).toThrow('ACTOR_BINDING_EXPIRED');
    expect(visual.parent).toBe(parent);
  } finally { engine.dispose(); }
});

it('does not return a stale actor visual after a managed removal or ID reuse', async () => {
  const scene = new THREE.Scene(), visual = new THREE.Group();
  scene.add(visual);
  const engine = await attach(scene,{camera:new THREE.PerspectiveCamera(),
    renderer:{render(){},extensions:{has:()=>false}}});
  try {
    await engine.agents.add(visual,{id:'reused',position:[0,0,0]});
    expect(engine.getObject('reused')).toBe(visual);
    expect(() => engine.register(visual,{id:'duplicate-visual'})).toThrow('NATIVE_COMPONENT_CONFLICT');
    expect((await engine.remove({id:'reused'})).status).toBe('succeeded');
    // No host frame or explicit actor-handle cleanup is necessary to reject stale lookup.
    expect(engine.getObject(visual)).toBeNull();
    expect(engine.getObject('reused')).toBeNull();
    expect((await engine.addModel({id:'reused',asset:'builtin://cup',position:[4,1,4]})).status).toBe('succeeded');
    const current = engine.getObject('reused');
    expect(current?.isObject3D).toBe(true);
    expect(current).not.toBe(visual);
    expect(engine.getObject(current)).toBe(current);
    expect(engine.getObject(visual)).toBeNull();
    const binding = engine.register(visual,{id:'new-native'});
    expect(engine.getObject(visual)).toBe(visual);
    expect(engine.getObject('new-native')).toBe(visual);
    engine.step();
    expect(visual.parent).toBe(scene);
    expect(binding.remove()).toBe(true);
  } finally {
    engine.dispose();
    expect(visual.parent).toBe(scene);
  }
});

it.skipIf(!process.env.AGENTSCAPE_SCALE)('reports registration and query cost without claiming rendering FPS', async () => {
  const scene = new THREE.Scene();
  const engine = await attach(scene,{camera:new THREE.PerspectiveCamera(),
    renderer:{render(){},extensions:{has:()=>false}}});
  try {
    const start = performance.now();
    for (let i=0;i<10000;i++) {
      const object = new THREE.Group();
      object.position.set(i%100,0,Math.floor(i/100));
      scene.add(object);
      engine.register(object,{id:'item-'+i,tags:['item']});
    }
    const registered = performance.now();
    expect(engine.find({tag:'item'})).toHaveLength(10000);
    expect(engine.nearest([0,0,0])).toBe(engine.get('item-0'));
    console.log({registerMs:registered-start,queryMs:performance.now()-registered});
  } finally { engine.dispose(); }
},120000);

it('pauses borrowed actor visuals outside the host without writing foreign pose or animation',async()=>{
  const scene=new THREE.Scene(),foreign=new THREE.Scene(),visual=new THREE.Group();scene.add(visual);
  const geometry=new THREE.BoxGeometry(),material=new THREE.MeshBasicMaterial(),mesh=new THREE.Mesh(geometry,material);
  let disposed=0;geometry.addEventListener('dispose',()=>disposed++);material.addEventListener('dispose',()=>disposed++);
  visual.add(mesh);
  const world=await attach(scene,{camera:new THREE.PerspectiveCamera(),renderer:{render(){},extensions:{has:()=>false}}});
  try {
    const before=new Set();world.native.root.traverse(node=>before.add(node));
    const clip=new THREE.AnimationClip('pulse',1,[new THREE.NumberKeyframeTrack('.scale[x]',[0,1],[1,2])]);
    const actor=await world.agents.add(visual,{id:'foreign-avatar',position:[0,0,0],animations:[clip]});
    let proxy;world.native.root.traverse(node=>{if(!before.has(node)&&before.has(node.parent)&&!node.visible)proxy=node;});
    expect(proxy?.isObject3D).toBe(true);
    actor.play('pulse');world.step();
    const assertForeignVisual=()=>{
      expect(visual.position.toArray()).toEqual([7,8,9]);
      expect(visual.scale.x).toBe(42);
      expect(visual.visible).toBe(false);
      expect(world.get('foreign-avatar')).toBeNull();
      expect(world.find({scope:'managed'})).not.toContain(visual);
      expect(proxy.visible).toBe(true);
    };
    const move=parent=>{parent.add(visual);visual.position.set(7,8,9);visual.scale.x=42;visual.visible=false;};
    move(foreign);world.step();assertForeignVisual();
    expect(()=>actor.play('pulse')).toThrow('NATIVE_AGENT_VISUAL_DETACHED');assertForeignVisual();
    move(world.native.root);world.step();assertForeignVisual();
    scene.add(visual);world.step();
    expect(world.get('foreign-avatar')).toBe(visual);expect(proxy.visible).toBe(false);
    expect(visual.position.x).toBeCloseTo(0);expect(visual.visible).toBe(false);
    move(foreign);world.step();assertForeignVisual();
    expect((await actor.remove()).status).toBe('succeeded');
    expect(visual.parent).toBe(foreign);expect(visual.position.toArray()).toEqual([7,8,9]);expect(visual.scale.x).toBe(42);
    scene.add(visual);
    const closing=await world.agents.add(visual,{id:'closing-avatar',position:[0,0,0],animations:[clip]});
    closing.play('pulse');world.step();move(foreign);world.step();
  } finally {world.dispose();}
  expect(visual.parent).toBe(foreign);expect(visual.visible).toBe(false);expect(visual.scale.x).toBe(42);
  expect(visual.position.toArray()).toEqual([7,8,9]);
  expect(mesh.geometry).toBe(geometry);expect(mesh.material).toBe(material);expect(disposed).toBe(0);
  geometry.dispose();material.dispose();
});
