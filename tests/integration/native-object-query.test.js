import { expect, it } from 'vitest';
import * as THREE from 'three';
import { AgentScape, attach } from '../../sdk/engine/src/index.ts';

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

it('uses one entity identity for direct native mounts, borrowed objects and managed runtime roots', async()=>{
  const scene=new THREE.Scene(), borrowed=new THREE.Group(), direct=new THREE.Group(), mounted=new THREE.Group();
  scene.add(borrowed,direct);
  borrowed.position.x=1;direct.position.x=2;mounted.position.x=3;
  const world=await attach(scene,{camera:new THREE.PerspectiveCamera(),renderer:{render(){},extensions:{has:()=>false}}});
  try {
    const entry=world.register(borrowed,{id:'borrowed',tags:['cargo']});
    const directEntry=world.native.bindComponent({id:'direct',object:direct,tags:['cargo']});
    const mountedEntry=world.native.addComponent({id:'mounted',object:mounted});
    expect(world.get('direct')).toBe(direct);
    expect(world.getObject(mounted)).toBe(mounted);
    expect(world.find()).toEqual([borrowed,direct]);
    expect(world.find({tag:'cargo'})).toEqual([borrowed,direct]);
    expect(world.find({scope:'all'})).toEqual([borrowed,direct,mounted]);
    expect(world.nearest([3,0,0],{scope:'all'})).toBe(mounted);
    const managed=await world.addModel({id:'managed',asset:'builtin://cup',position:[4,1,0]});
    expect(managed.status).toBe('succeeded');
    const visual=world.get('managed');
    expect(visual?.isObject3D).toBe(true);
    expect(world.find({scope:'managed'})).toEqual([visual]);
    expect(world.find({scope:'all'})).toEqual([borrowed,direct,mounted,visual]);
    expect(()=>world.register(direct,{id:'another'})).toThrow('NATIVE_COMPONENT_CONFLICT');
    expect(()=>world.register(new THREE.Group(),{id:'foreign'})).toThrow('NATIVE_COMPONENT_NOT_IN_HOST_SCENE');
    const duplicate=new THREE.Group();scene.add(duplicate);
    expect(()=>world.register(duplicate,{id:'borrowed'})).toThrow('NATIVE_COMPONENT_CONFLICT');
    direct.removeFromParent();
    expect(world.get('direct')).toBeNull();expect(world.find()).toEqual([borrowed]);
    scene.add(direct);expect(world.getObject(direct)).toBe(direct);expect(world.find()).toContain(direct);
    world.native.root.add(direct); // crossing ownership must not masquerade as a borrowed root
    expect(world.get('direct')).toBeNull();expect(world.find({scope:'all'})).not.toContain(direct);
    scene.add(direct);
    expect(directEntry.remove()).toBe(true);expect(world.get('direct')).toBeNull();
    const renewed=world.register(direct,{id:'direct',tags:['renewed']});
    expect(directEntry.remove()).toBe(false);expect(world.get('direct')).toBe(direct);
    expect(world.find({tag:'cargo'})).toEqual([borrowed]);
    expect(world.find({tag:'renewed'})).toEqual([direct]);
    expect(renewed.remove()).toBe(true);expect(entry.remove()).toBe(true);
    expect(mountedEntry.remove()).toBe(true);expect(mounted.parent).toBeNull();
    expect(direct.parent).toBe(scene);expect(borrowed.parent).toBe(scene);
    expect((await world.remove({id:'managed'})).status).toBe('succeeded');
    expect(world.get('managed')).toBeNull();expect(world.find({scope:'all'})).toEqual([]);
  } finally {world.dispose();}
});

it('uses the same managed asset identity and real solver inspection through plain host and standalone developer entrypoints', async()=>{
  const host=new THREE.Scene(), attached=await attach(host,{camera:new THREE.PerspectiveCamera(),renderer:{render(){},extensions:{has:()=>false}}});
  const standalone=await AgentScape.open({environment:'monument-hall',autoStart:false});
  const model={id:'cup',asset:'builtin://cup',position:[2,3,1]};
  try {
    for(const scene of [attached,standalone]) {
      const result=await scene.addModel(model);
      expect(result.status).toBe('succeeded');
      expect(scene.inspectPhysics({id:'cup'})).toMatchObject({id:'cup',source:'solver',position:[2,3,1]});
      expect(scene.inspect('cup').id).toBe('cup');
    }
    expect(attached.getObject('cup')).toBe(attached.find({scope:'managed'})[0]);
    const projection=scene=>scene.inspect('cup').capabilities.map(({id,name,source})=>({id,name,source}));
    expect(projection(attached)).toEqual(projection(standalone));
    for(const scene of [attached,standalone]) {
      expect((await scene.remove({id:'cup'})).status).toBe('succeeded');
      expect(()=>scene.inspect('cup')).toThrow('OBJECT_NOT_FOUND');
    }
    expect(attached.getObject('cup')).toBeNull();
  } finally {standalone.close();attached.dispose();}
});

it('rejects a mount into another host or disconnected parent before registering anything',async()=>{
  const scene=new THREE.Scene(), foreign=new THREE.Scene(), loose=new THREE.Group(), object=new THREE.Group();
  scene.add(object);
  const world=await attach(scene,{camera:new THREE.PerspectiveCamera(),renderer:{render(){},extensions:{has:()=>false}}});
  try {
    for(const parent of [foreign,loose]){
      expect(()=>world.native.addComponent({id:'component',object,parent})).toThrow('NATIVE_COMPONENT_PARENT_INVALID');
      expect(object.parent).toBe(scene);
      expect(world.get('component')).toBeNull();
      expect(()=>world.inspect('component')).toThrow('OBJECT_NOT_FOUND');
    }
    const parent=new THREE.Group();scene.add(parent);
    const handle=world.native.addComponent({id:'component',object,parent});
    expect(world.get('component')).toBe(object);expect(object.parent).toBe(parent);
    expect(handle.remove()).toBe(true);expect(object.parent).toBeNull();
  } finally {world.dispose();}
});
