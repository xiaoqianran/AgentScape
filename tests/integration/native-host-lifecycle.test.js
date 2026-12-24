import { it, expect } from 'vitest';
import * as THREE from 'three';
import { attach } from '../../sdk/engine/src/index.ts';

function box(scene,size,point) {
  const object=new THREE.Mesh(new THREE.BoxGeometry(...size));
  object.position.fromArray(point);scene.add(object);return object;
}
const options=diagnostics=>({camera:new THREE.PerspectiveCamera(),renderer:{render(){},extensions:{has:()=>false}},onDiagnostic:d=>diagnostics.push(d)});

it('reconciles fixed host poses and expires detached or resized physics bindings without ghost colliders',async()=>{
  const scene=new THREE.Scene(), diagnostics=[];
  const fixed=box(scene,[2,1,2],[3,.5,0]), cargo=box(scene,[.4,.4,.4],[0,2,0]);
  const w=await attach(scene,options(diagnostics));
  try {
    const binding=w.physics.add(fixed,{id:'fixed',body:'fixed'});
    w.physics.add(cargo,{id:'cargo',body:'dynamic',mass:1});
    w.step();
    expect(w.raycast([3,2,0],[3,.1,0])?.id).toBe('fixed');
    fixed.position.x=6;
    w.step();
    expect(w.inspectPhysics({id:'fixed'}).position[0]).toBeCloseTo(6);
    expect(w.raycast([3,2,0],[3,.1,0])).toBeNull();
    expect(w.raycast([6,2,0],[6,.1,0])?.id).toBe('fixed');
    const parent=new THREE.Group();scene.add(parent);parent.attach(fixed);
    w.step();expect(w.getObject(fixed)).toBe(fixed);
    fixed.removeFromParent();
    expect(w.raycast([6,2,0],[6,.1,0])).toBeNull();
    expect(w.getObject('fixed')).toBeNull();
    expect(w.find()).not.toContain(fixed);
    expect(binding.remove()).toBe(false);
    expect(diagnostics).toContainEqual(expect.objectContaining({code:'NATIVE_BINDING_DETACHED',id:'fixed'}));
    scene.add(fixed);w.physics.add(fixed,{id:'fixed',body:'fixed'});
    w.step();expect(w.raycast([6,2,0],[6,.1,0])?.id).toBe('fixed');
    cargo.scale.setScalar(2);w.step();
    expect(w.getObject('cargo')).toBeNull();
    expect(cargo.parent).toBe(scene);expect(cargo.scale.x).toBe(2);
    expect(diagnostics).toContainEqual(expect.objectContaining({code:'NATIVE_PHYSICS_TRANSFORM_UNSUPPORTED',id:'cargo'}));
  } finally {w.dispose();}
});

it('isolates sync and async contact callback failures and still notifies other listeners',async()=>{
  const scene=new THREE.Scene(),diagnostics=[];
  const floor=box(scene,[10,.2,10],[0,-.1,0]), cargo=box(scene,[.4,.4,.4],[0,2,0]);
  const w=await attach(scene,options(diagnostics));
  try {
    w.physics.add(floor,{id:'floor',body:'fixed'});
    w.physics.add(cargo,{id:'cargo',body:'dynamic',mass:1});
    const seen=[];
    w.physics.onCollision(cargo,()=>{throw Error('sync fault');});
    w.physics.onCollision(cargo,async()=>{throw Error('async fault');});
    w.physics.onCollision(cargo,other=>seen.push(other));
    for(let n=0;n<180;n++)w.step();
    await Promise.resolve();await Promise.resolve();
    expect(seen).toContain(floor);
    expect(diagnostics.filter(d=>d.code==='NATIVE_COLLISION_LISTENER_FAILED')).toHaveLength(2);
  } finally {w.dispose();}
});

it('skips detached and non-finite visual positions; opts in to runtime root queries',async()=>{
  const scene=new THREE.Scene(),diagnostics=[];
  const valid=box(scene,[1,1,1],[2,0,0]),invalid=box(scene,[1,1,1],[1,0,0]),detached=box(scene,[1,1,1],[0,0,0]);
  const w=await attach(scene,options(diagnostics));
  try {
    w.register(valid,{id:'valid'});w.register(invalid,{id:'invalid'});w.register(detached,{id:'detached'});
    invalid.position.x=NaN;detached.removeFromParent();
    expect(w.find()).toEqual([valid]);
    expect(w.nearest([0,0,0])).toBe(valid);
    const avatar=new THREE.Group();await w.agents.add(avatar,{id:'worker',position:[0,0,0]});
    expect(w.find()).not.toContain(avatar);
    expect(w.find({scope:'managed'})).toContain(avatar);
    expect(w.nearest([0,0,0],{scope:'all'})).toBe(avatar);
    expect(w.getObject(detached)).toBeNull();
  } finally {w.dispose();}
});
it('quarantines before a detached collider can affect an in-flight task and never reports verified',async()=>{
  const scene=new THREE.Scene(),diagnostics=[];
  const floor=box(scene,[20,.2,20],[0,-.1,0]), fixed=box(scene,[1,1,1],[4,.5,0]);
  const w=await attach(scene,{...options(diagnostics),walkableMesh:floor});
  try {
    w.physics.add(fixed,{id:'blocker',body:'fixed'});
    const actor=await w.agents.add(new THREE.Group(),{id:'actor',position:[0,0,0]});
    const work=actor.navigateTo([7,0,0]);
    w.step(); fixed.removeFromParent();
    expect(()=>w.step()).toThrow('NATIVE_HOST_MUTATION_DURING_ACTION');
    expect(()=>w.raycast([4,2,0],[4,.1,0])).toThrow('PROJECT_RUNTIME_QUARANTINED');
    const receipt=await work;
    expect(receipt.status).not.toBe('succeeded');
    expect(receipt.result?.verification?.status).not.toBe('verified');
    expect(diagnostics).toContainEqual(expect.objectContaining({code:'NATIVE_HOST_MUTATION_DURING_ACTION',id:'blocker'}));
  } finally {w.dispose();}
});
it('expires changed relative mesh geometry and supports explicit idle rebuild',async()=>{
  const scene=new THREE.Scene(),diagnostics=[],root=new THREE.Group();scene.add(root);
  const child=box(root,[1,1,1],[3,.5,0]);
  const w=await attach(scene,options(diagnostics));
  try{
    let old=w.physics.add(root,{id:'group',body:'fixed'});w.step();
    expect(w.raycast([3,2,0],[3,.1,0])?.id).toBe('group');
    child.position.x=6;
    const fresh=w.physics.rebuild(root);
    expect(old.remove()).toBe(false);
    expect(fresh.object).toBe(root);
    expect(w.raycast([3,2,0],[3,.1,0])).toBeNull();
    expect(w.raycast([6,2,0],[6,.1,0])?.id).toBe('group');
    child.position.x=7;
    w.step();
    expect(w.raycast([6,2,0],[6,.1,0])).toBeNull();
    expect(w.getObject('group')).toBeNull();
    expect(diagnostics).toContainEqual(expect.objectContaining({code:'NATIVE_COLLIDER_GEOMETRY_CHANGED',id:'group'}));
    old=w.physics.add(root,{id:'group',body:'fixed'});
    child.removeFromParent();box(root,[1,1,1],[8,.5,0]); // same child count, changed identity
    expect(w.raycast([7,2,0],[7,.1,0])).toBeNull();
    expect(old.remove()).toBe(false);
    w.physics.add(root,{id:'group',body:'fixed'});
    root.children[0].geometry.getAttribute('position').needsUpdate=true;
    w.step();expect(w.getObject(root)).toBeNull();
  }finally{w.dispose();}
});

it('rejects borrowed physics roots crossing into runtime-owned subtree without moving the host mesh',async()=>{
  const scene=new THREE.Scene(),diagnostics=[],fixed=box(scene,[1,1,1],[3,.5,0]);
  const w=await attach(scene,options(diagnostics));
  try{
    w.physics.add(fixed,{id:'fixed',body:'fixed'});
    w.native.root.attach(fixed);w.step();
    expect(fixed.parent).toBe(w.native.root);
    expect(w.getObject('fixed')).toBeNull();
    expect(w.raycast([3,2,0],[3,.1,0])).toBeNull();
    expect(diagnostics).toContainEqual(expect.objectContaining({code:'NATIVE_BINDING_OWNERSHIP_CHANGED',id:'fixed'}));
    scene.attach(fixed);
  }finally{w.dispose();}
  expect(fixed.parent).toBe(scene);
});

it('reconciles before snapshots, revisions and verification without stale native rows',async()=>{
  const scene=new THREE.Scene(),diagnostics=[],fixed=box(scene,[1,1,1],[3,.5,0]);
  const w=await attach(scene,options(diagnostics));
  try{
    w.physics.add(fixed,{id:'fixed',body:'fixed'});w.step();
    const revision=w.getRevision();
    fixed.position.x=6;
    expect(w.snapshot().nativePhysics.bodies[0].pose.position[0]).toBeCloseTo(6);
    expect(w.getRevision()).toBeGreaterThan(revision);
    fixed.removeFromParent();
    w.verify([{id:'valid',kind:'world-valid'}]);
    expect(w.snapshot().nativePhysics?.bodies||[]).toHaveLength(0);
    expect(diagnostics).toContainEqual(expect.objectContaining({code:'NATIVE_BINDING_DETACHED',id:'fixed'}));
  }finally{w.dispose();}
});

it('prevents synchronous reentrant steps from collision callbacks without skipping peers',async()=>{
  const scene=new THREE.Scene(),diagnostics=[],floor=box(scene,[10,.2,10],[0,-.1,0]),cargo=box(scene,[.4,.4,.4],[0,2,0]);
  const w=await attach(scene,options(diagnostics));
  try{
    w.physics.add(floor,{id:'floor',body:'fixed'});
    w.physics.add(cargo,{id:'cargo',body:'dynamic',mass:1});
    const ticks=[];
    w.physics.onCollision(cargo,()=>{ticks.push(w.native.timeline.tick);w.step();});
    w.physics.onCollision(cargo,()=>ticks.push(w.native.timeline.tick));
    for(let i=0;i<180;i++)w.step();
    expect(ticks).toHaveLength(2);expect(ticks[0]).toBe(ticks[1]);
    expect(w.native.timeline.tick).toBe(180);
    expect(diagnostics).toContainEqual(expect.objectContaining({code:'NATIVE_COLLISION_LISTENER_FAILED',error:expect.objectContaining({code:'NATIVE_FRAME_REENTRANT'})}));
  }finally{w.dispose();}
});
it('rebuild resets dynamic motion, refuses active work, and leaves a failed geometry rebuild unbound',async()=>{
  const scene=new THREE.Scene(),diagnostics=[],floor=box(scene,[20,.2,20],[0,-.1,0]),root=new THREE.Group();
  scene.add(root);root.position.set(0,1,0);const child=box(root,[.4,.4,.4],[0,0,0]);
  const w=await attach(scene,{...options(diagnostics),walkableMesh:floor});
  try{
    w.physics.add(root,{id:'crate',body:'dynamic',mass:1});
    w.physics.setVelocity(root,[1,0,0]);
    child.position.x=.1;
    w.physics.rebuild(root);
    expect(w.inspectPhysics({id:'crate'}).motion.linearSpeed).toBe(0);
    const worker=await w.agents.add(new THREE.Group(),{id:'worker',position:[0,0,3]});
    const move=worker.navigateTo([7,0,3]);w.step();
    expect(()=>w.physics.rebuild(root)).toThrow('SCENE_BUSY');
    worker.cancel();
    for(let i=0;i<10;i++){w.step();await new Promise(resolve=>setImmediate(resolve));}
    await move;
    child.removeFromParent();
    expect(()=>w.physics.rebuild(root)).toThrow('NATIVE_PHYSICS_GEOMETRY_EMPTY');
    expect(w.getObject('crate')).toBeNull();
    expect(root.parent).toBe(scene);
  }finally{w.dispose();}
});
