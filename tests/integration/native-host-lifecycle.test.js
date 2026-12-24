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
