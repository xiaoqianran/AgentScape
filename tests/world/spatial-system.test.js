import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { describe, expect, it, vi } from 'vitest';
import { ObjectStore } from '../../modules/world/runtime/ObjectStore.js';
import { WorldValidator } from '../../modules/world/verification/WorldValidator.js';
import { SceneGraph } from '../../modules/world/runtime/graph/SceneGraph.js';
import { SpatialSystem } from '../../modules/world/runtime/systems/SpatialSystem.js';

function boxObject(size, position = [0,0,0]) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshBasicMaterial());
  mesh.position.fromArray(position);
  return mesh;
}

describe('SpatialSystem', () => {
  it('returns bounds and nearby objects', () => {
    const store = new ObjectStore();
    const a = boxObject([1,1,1], [0,0.5,0]); a.userData.instanceId = 'a';
    const b = boxObject([1,1,1], [1.5,0.5,0]); b.userData.instanceId = 'b';
    store.add('a', { id:'a', assetId:'box', object:a, manifest:{actions:[]} });
    store.add('b', { id:'b', assetId:'box', object:b, manifest:{actions:[]} });
    const spatial = new SpatialSystem({ store });
    expect(spatial.getBounds('a').size).toEqual([1,1,1]);
    expect(spatial.findNearby('a', 2)[0].id).toBe('b');
  });

  it('detects overlap', () => {
    const store = new ObjectStore();
    const a = boxObject([1,1,1], [0,0.5,0]); a.userData.instanceId = 'a';
    const b = boxObject([1,1,1], [0.3,0.5,0]); b.userData.instanceId = 'b';
    store.add('a', { id:'a', assetId:'box', object:a, manifest:{actions:[]} });
    store.add('b', { id:'b', assetId:'box', object:b, manifest:{actions:[]} });
    const spatial = new SpatialSystem({ store });
    expect(spatial.overlappingIds('a')).toContain('b');
  });

  it('does not let a negative overlap margin enlarge bounds', () => {
    const store = new ObjectStore();
    const a = boxObject([1,1,1], [0,0.5,0]);
    const b = boxObject([1,1,1], [1.1,0.5,0]);
    store.add('a', { id:'a', assetId:'box', object:a, manifest:{actions:[]} });
    store.add('b', { id:'b', assetId:'box', object:b, manifest:{actions:[]} });
    const spatial = new SpatialSystem({ store });
    expect(spatial.overlappingIds('a', { margin:-0.2 })).not.toContain('b');
  });

  it('finds overlap-free support space on a surface without mutating the object', () => {
    const store = new ObjectStore();
    const table = boxObject([2.4,0.2,1.2], [0,1,0]); table.userData.instanceId = 'table';
    const cup = boxObject([0.3,0.3,0.3], [0,2,0]); cup.userData.instanceId = 'cup';
    const blocker = boxObject([0.5,0.5,0.5], [0,1.45,0]); blocker.userData.instanceId = 'blocker';
    store.add('table', { id:'table', assetId:'table', object:table, manifest:{actions:[], surfaces:[{id:'top', localPosition:[0,0.2,0], size:[2.2,1.0]}]} });
    store.add('cup', { id:'cup', assetId:'cup', object:cup, manifest:{actions:['place']} });
    store.add('blocker', { id:'blocker', assetId:'box', object:blocker, manifest:{actions:[]} });
    const spatial = new SpatialSystem({ store });
    const before = cup.position.toArray();
    const point = spatial.findFreeSpace('cup', 'table', { clearance: 0.02, grid: 5 });
    expect(point).not.toBeNull();
    expect(point.y).toBeCloseTo(1.37, 2);
    expect(cup.position.toArray()).toEqual(before);
    cup.position.copy(point);
    expect(spatial.overlappingIds('cup', { ignore:['table'] })).not.toContain('blocker');
  });

  it('reuses one short-lived bounds snapshot across bounds and collision queries', () => {
    const store = new ObjectStore();
    const a = boxObject([1,1,1], [0,0.5,0]);
    const b = boxObject([1,1,1], [0.3,0.5,0]);
    store.add('a', { id:'a', assetId:'box', object:a, manifest:{actions:[]} });
    store.add('b', { id:'b', assetId:'box', object:b, manifest:{actions:[]} });
    const spatial = new SpatialSystem({ store });
    const aUpdate = vi.spyOn(a, 'updateWorldMatrix');
    const bUpdate = vi.spyOn(b, 'updateWorldMatrix');
    const snapshot = spatial.snapshot();

    expect(spatial.getBounds('a', snapshot).size).toEqual([1,1,1]);
    expect(spatial.overlappingIds('a', { snapshot })).toContain('b');
    expect(aUpdate).toHaveBeenCalledTimes(1);
    expect(bUpdate).toHaveBeenCalledTimes(1);
  });


  it('returns each overlap pair once from a shared snapshot', () => {
    const store = new ObjectStore();
    const a = boxObject([1,1,1], [0,0.5,0]);
    const b = boxObject([1,1,1], [0.3,0.5,0]);
    const c = boxObject([1,1,1], [4,0.5,0]);
    for (const [id, object] of [['a',a],['b',b],['c',c]]) store.add(id, { id, assetId:'box', object, manifest:{actions:[]} });
    const spatial = new SpatialSystem({ store });
    expect(spatial.overlapPairs({ snapshot:spatial.snapshot() })).toEqual([['a','b']]);
  });

  it('reuses static-object bounds while searching multiple placement candidates', () => {
    const store = new ObjectStore();
    const table = boxObject([2.4,0.2,1.2], [0,1,0]);
    const cup = boxObject([0.3,0.3,0.3], [0,2,0]);
    const blocker = boxObject([0.5,0.5,0.5], [0,1.45,0]);
    store.add('table', { id:'table', assetId:'table', object:table, manifest:{actions:[], surfaces:[{id:'top', localPosition:[0,0.2,0], size:[2.2,1.0]}]} });
    store.add('cup', { id:'cup', assetId:'cup', object:cup, manifest:{actions:['place']} });
    store.add('blocker', { id:'blocker', assetId:'box', object:blocker, manifest:{actions:[]} });
    const spatial = new SpatialSystem({ store });
    const blockerUpdate = vi.spyOn(blocker, 'updateWorldMatrix');
    expect(spatial.findFreeSpace('cup', 'table', { clearance:0.02, grid:5 })).not.toBeNull();
    expect(blockerUpdate).toHaveBeenCalledTimes(1);
  });


  it('uses one explicit support-geometry contract for ON derivation', () => {
    const store=new ObjectStore(); const scene=new THREE.Scene();
    const table=new THREE.Group(); table.position.set(0,0,0); table.updateMatrixWorld(true); scene.add(table);
    const top=new THREE.Mesh(new THREE.BoxGeometry(2.2,.2,1)); top.position.y=1; table.add(top); table.updateMatrixWorld(true);
    store.add('table',{id:'table',assetId:'table',object:table,manifest:{actions:[],surfaces:[{id:'top',localPosition:[0,1.1,0],size:[2.2,1]}]}});
    const cup=new THREE.Mesh(new THREE.BoxGeometry(.2,.2,.2)); cup.position.set(0,1.2,0); cup.updateMatrixWorld(true); scene.add(cup);
    store.add('cup',{id:'cup',assetId:'cup',object:cup,manifest:{actions:[]}});
    const spatial=new SpatialSystem({store});
    expect(spatial.supportGeometry('cup','table',{surfaceId:'top'})).toMatchObject({supported:true,surfaceId:'top',withinX:true,withinZ:true,evidence:'spatial-geometry'});
    cup.position.set(2,1.2,0); cup.updateMatrixWorld(true);
    expect(spatial.supportGeometry('cup','table',{surfaceId:'top'}).supported).toBe(false);
  });

  it('does not report ON when an object is slightly below the declared support surface', () => {
    const store=new ObjectStore(); const scene=new THREE.Scene();
    const table=new THREE.Group(); table.updateMatrixWorld(true); scene.add(table);
    const top=new THREE.Mesh(new THREE.BoxGeometry(2.2,.2,1)); top.position.set(0,1,0); table.add(top);
    table.updateMatrixWorld(true);
    store.add('table',{id:'table',assetId:'table',object:table,manifest:{actions:[],surfaces:[{id:'top',localPosition:[0,1.1,0],size:[2.2,1]}]}});
    const cup=new THREE.Mesh(new THREE.BoxGeometry(.2,.2,.2)); cup.position.set(0,1.15,0); cup.updateMatrixWorld(true); scene.add(cup);
    store.add('cup',{id:'cup',assetId:'cup',object:cup,manifest:{actions:[]}});
    const spatial=new SpatialSystem({store});
    expect(spatial.supportGeometry('cup','table',{surfaceId:'top'})).toMatchObject({supported:false,aboveSurface:false,withinX:true,withinZ:true,evidence:'spatial-geometry'});
  });

  it.each([Math.PI/2,Math.PI/4])('uses the rotated local support footprint and free-space grid (%s rad)',yaw=>{
    const store=new ObjectStore();
    const table=boxObject([2.4,.2,1],[0,1,0]);table.rotation.y=yaw;
    const world=(x,z)=>[x*Math.cos(yaw)+z*Math.sin(yaw),1.2,-x*Math.sin(yaw)+z*Math.cos(yaw)];
    const cup=boxObject([.2,.2,.2],world(.9,0));
    const blocker=boxObject([.7,.2,.7],[0,1.2,0]);
    store.add('table',{object:table,manifest:{surfaces:[{id:'top',localPosition:[0,.1,0],size:[2.4,1]}]}});
    store.add('cup',{object:cup,manifest:{}});store.add('blocker',{object:blocker,manifest:{}});
    const spatial=new SpatialSystem({store}),graph=new SceneGraph({store,spatial});
    const supported=()=>spatial.supportGeometry('cup','table',{surfaceId:'top'}).supported;
    expect(supported()).toBe(true);graph.update();
    expect(graph.list({subject:'cup',predicate:'ON',object:'table'})).toHaveLength(1);
    // This point is outside the rotated rectangle, even when inside its world AABB.
    cup.position.fromArray(world(0,.75));graph.invalidate('cup');graph.update();
    if(yaw===Math.PI/4){
      const a=spatial.getBounds('cup'),b=spatial.getBounds('table');
      expect([0,2].every(i=>a.min[i]>b.min[i]&&a.max[i]<b.max[i])).toBe(true);
    }
    expect(supported()).toBe(false);expect(graph.list({subject:'cup',predicate:'ON',object:'table'})).toHaveLength(0);
    // Block the center: the free-space grid must follow the rotated long axis.
    const before=cup.position.toArray(),point=spatial.findFreeSpace('cup','table',{clearance:.03,grid:5});
    expect(point).not.toBeNull();expect(cup.position.toArray()).toEqual(before);
    cup.position.copy(point);expect(supported()).toBe(true);
    expect(spatial.overlappingIds('cup',{ignore:['table']})).not.toContain('blocker');
    table.rotation.y=0;cup.position.fromArray([0,1.2,.85]);graph.invalidate('table');graph.invalidate('cup');graph.update();
    expect(graph.list({subject:'cup',predicate:'ON',object:'table'})).toHaveLength(0);
    table.rotation.y=Math.PI/2;graph.invalidate('table');graph.update();
    expect(graph.list({subject:'cup',predicate:'ON',object:'table'})).toHaveLength(1);
    table.rotation.x=.2;graph.invalidate('table');graph.update();
    expect(spatial.getSupportSurface('table','top')).toBeNull();
    expect(graph.list({subject:'cup',predicate:'ON',object:'table'})).toHaveLength(0);
  });

});


it('uses declared receptacle volume for containment instead of treating the whole target AABB as storage',()=>{
  const store=new ObjectStore();
  const scene=new THREE.Scene();
  const cabinet=new THREE.Mesh(new THREE.BoxGeometry(2,2,2)); cabinet.position.set(0,1,0); scene.add(cabinet); cabinet.updateMatrixWorld(true);
  const item=new THREE.Mesh(new THREE.BoxGeometry(.2,.2,.2)); item.position.set(0,.5,0); scene.add(item); item.updateMatrixWorld(true);
  store.add('cabinet',{id:'cabinet',assetId:'cabinet',object:cabinet,manifest:{actions:[],receptacles:[{id:'interior',localPosition:[0,0,0],size:[1.4,1.4,1.4]}]}});
  store.add('item',{id:'item',assetId:'item',object:item,manifest:{actions:[]}});
  const spatial=new SpatialSystem({store});
  expect(spatial.containmentGeometry('item','cabinet',{receptacleId:'interior'})).toMatchObject({inside:true,receptacleId:'interior',mode:'receptacle',evidence:'spatial-geometry'});
  item.position.set(.9,.5,0); item.updateMatrixWorld(true);
  expect(spatial.containmentGeometry('item','cabinet',{receptacleId:'interior'})).toMatchObject({inside:false,reason:'OUTSIDE_RECEPTACLE',evidence:'spatial-geometry'});
  cabinet.rotation.y=Math.PI/4;cabinet.updateMatrixWorld(true);
  item.position.set(.8,1,.8);item.updateMatrixWorld(true);
  // This corner lies inside the rotated receptacle AABB but outside its true volume.
  expect(spatial.containmentGeometry('item','cabinet',{receptacleId:'interior'})).toMatchObject({inside:false,reason:'OUTSIDE_RECEPTACLE'});
  item.position.set(0,1,0);item.updateMatrixWorld(true);
  expect(spatial.containmentGeometry('item','cabinet',{receptacleId:'interior'}).inside).toBe(true);
});

it('searches receptacle placement candidates without mutating the object',()=>{
  const store=new ObjectStore();
  const cabinet=new THREE.Mesh(new THREE.BoxGeometry(2,2,2)); cabinet.position.set(0,1,0); cabinet.updateMatrixWorld(true);
  const item=new THREE.Mesh(new THREE.BoxGeometry(.2,.2,.2)); item.position.set(2,2,0); item.updateMatrixWorld(true);
  store.add('cabinet',{id:'cabinet',assetId:'cabinet',object:cabinet,manifest:{actions:[],receptacles:[{id:'interior',localPosition:[0,0,0],size:[1.4,1.4,1.4]}]}});
  store.add('item',{id:'item',assetId:'item',object:item,manifest:{actions:[]}});
  const spatial=new SpatialSystem({store});
  const before=item.position.toArray();
  const candidate=spatial.findFreeSpaceInside('item','cabinet',{receptacleId:'interior',poseClear:()=>({checked:true,clear:true})});
  expect(candidate).not.toBeNull();
  expect(item.position.toArray()).toEqual(before);
});


it('disproves empty space in visual groups without suppressing mesh intersections or physical candidates',()=>{
 const store=new ObjectStore(),group=new THREE.Group();
 group.add(boxObject([.5,1,1],[-2,.5,0]),boxObject([.5,1,1],[2,.5,0]));
 const object=boxObject([.5,1,1],[0,.5,0]);
 const visual={capabilityLevel:'visual',actions:[]};
 store.add('frame',{id:'frame',object:group,manifest:visual});
 store.add('center',{id:'center',object,manifest:{...visual}});
 const spatial=new SpatialSystem({store});
 const runtime={spatial,store,sceneGraph:{update:()=>[],list:()=>[]},interactions:{isHeld:()=>false}};
 const validate=()=>new WorldValidator(runtime).run();
 expect(spatial.overlapPairs()).toEqual([['frame','center']]);
 expect(validate().hard).toEqual([]);
 object.position.x=2;
 expect(validate().advisory).toEqual(expect.arrayContaining([expect.objectContaining({code:'V_OVERLAP'})]));
 object.position.x=0;
 store.get('center').manifest.capabilityLevel='physical';
 expect(validate().hard).toEqual([]);
 expect(validate().physics.status).toBe('not-verified');
 expect(validate().advisory).toEqual(expect.arrayContaining([expect.objectContaining({code:'P_NOT_VERIFIED',object:'center'})]));
 store.get('center').manifest.capabilityLevel='visual';
 group.add(new THREE.InstancedMesh(new THREE.BoxGeometry(.5,1,1),new THREE.MeshBasicMaterial(),1));
 expect(spatial.visualOverlapDisproved('frame','center')).toBe(false);
});


it('refines disconnected material-batched indexed solids without splitting normal seams',()=>{
 const store=new ObjectStore(),visual={capabilityLevel:'visual',actions:[]};
 const left=new THREE.BoxGeometry(.5,1,1).translate(-2,.5,0);
 const right=new THREE.BoxGeometry(.5,1,1).translate(2,.5,0);
 const merged=new THREE.Mesh(mergeGeometries([left,right]),new THREE.MeshBasicMaterial());
 const probe=boxObject([.2,.2,.2],[0,.5,0]);
 store.add('batch',{id:'batch',object:merged,manifest:{...visual}});
 store.add('probe',{id:'probe',object:probe,manifest:{...visual}});
 const spatial=new SpatialSystem({store});
 expect(spatial.overlapPairs()).toEqual([['batch','probe']]);
 expect(spatial.visualOverlapDisproved('batch','probe')).toBe(true);
 probe.position.x=2;
 expect(spatial.visualOverlapDisproved('batch','probe')).toBe(false);
 probe.position.x=0;
 store.get('probe').manifest.capabilityLevel='physical';
 expect(spatial.visualOverlapDisproved('batch','probe')).toBe(false);
});

it('excludes inactive objects from raycasts',()=>{
 const store=new ObjectStore();
 const a=boxObject([1,1,1],[0,0,0]);a.userData.instanceId='a';a.updateMatrixWorld(true);
 const b=boxObject([1,1,1],[0,0,2]);b.userData.instanceId='b';b.updateMatrixWorld(true);
 store.add('a',{object:a,active:false});store.add('b',{object:b,active:true});
 expect(new SpatialSystem({store}).raycast([0,0,-3],[0,0,1]).map(hit=>hit.id)).toEqual(['b']);
});

it('keeps three-decimal bounds identical at half steps, signed zero and large coordinates',()=>{
  const spatial=new SpatialSystem({store:new ObjectStore()});
  const object=boxObject([0.2,0.35,0.7]);
  for(const x of [0,-0,-0.00001,0.0005,-0.0005,1.2345,-1.2345,1/3,2**43]){
    object.position.set(x,-x,x/3);
    const {bounds,box,center,size}=spatial.entry('probe',object);
    for(const [key,v] of Object.entries({min:box.min,max:box.max,center,size}))
      expect(bounds[key]).toEqual(v.toArray().map(n=>Number(n.toFixed(3))));
  }
});
