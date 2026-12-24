import { expect, it } from 'vitest';
import * as THREE from 'three';
import { attach } from '../../sdk/engine/src/index.ts';

it('queries live native world positions through parent edits, reparenting and mesh edits without stale handles', async () => {
  const scene = new THREE.Scene(), parent = new THREE.Group(), second = new THREE.Group();
  const geometry = new THREE.BoxGeometry(1,1,1), material = new THREE.MeshBasicMaterial();
  const mesh = new THREE.Mesh(geometry,material), group = new THREE.Group();
  scene.add(parent,second,group);
  parent.add(mesh);
  group.position.set(2,0,0);
  const engine = await attach(scene,{camera:new THREE.PerspectiveCamera(),
    renderer:{render(){throw Error('host owns rendering');},extensions:{has:()=>false}}});
  try {
    mesh.position.set(1,0,0);
    const handle = engine.register(mesh,{id:'box',tags:['cargo']});
    engine.register(group,{id:'group',tags:['scenery']});
    expect(engine.get('box')).toBe(mesh);
    expect(engine.getObject('box')).toBe(mesh);
    expect(engine.getObject(mesh)).toBe(mesh);
    const foreign = new THREE.Group(); foreign.uuid = mesh.uuid;
    expect(engine.getObject(foreign)).toBeNull();
    expect(engine.nearest([1,0,0])).toBe(mesh);
    expect(engine.within([1,0,0],.1,{tag:'cargo'})).toEqual([mesh]);
    parent.rotation.y = Math.PI/2;
    parent.position.x = 10;
    expect(engine.within([1,0,0],.1,{tag:'cargo'})).toEqual([]);
    expect(engine.within([10,0,-1],.01,{tag:'cargo'})).toEqual([mesh]);
    second.position.set(-3,0,0);
    second.add(mesh);
    mesh.position.set(0,1,0);
    expect(engine.nearest([-3,1,0])).toBe(mesh);
    expect(engine.find({tag:'cargo'})).toEqual([mesh]);
    expect(handle.remove()).toBe(true);
    expect(mesh.parent).toBe(second);
    expect(engine.get('box')).toBeNull();
    expect(engine.getObject(mesh)).toBeNull();
    expect(engine.unregister(mesh)).toBe(false);
    expect(engine.physics.remove('box')).toBe(false);
    expect(engine.nearest([-3,1,0],{tag:'cargo'})).toBeNull();
    const replacement=engine.register(mesh,{id:'box',tags:['reused']});
    expect(handle.remove()).toBe(false);
    expect(engine.get('box')).toBe(mesh);
    expect(engine.find({tag:'cargo'})).toEqual([]);
    expect(engine.find({tag:'reused'})).toEqual([mesh]);
    expect(replacement.object).toBe(mesh);
    expect(engine.unregister(mesh)).toBe(true);
    expect(engine.unregister('box')).toBe(false);
    expect(engine.getObject(mesh)).toBeNull();
    expect(mesh.parent).toBe(second);
  } finally {
    engine.dispose();
    expect(mesh.parent).toBe(second);
    expect(mesh.geometry).toBe(geometry);
    expect(mesh.material).toBe(material);
    expect(engine.get('box')).toBeNull();
    geometry.dispose();
    material.dispose();
  }
});
