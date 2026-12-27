import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { ObjectStore } from '../../modules/world/runtime/ObjectStore.js';
import { SpatialSystem } from '../../modules/world/runtime/systems/SpatialSystem.js';
import { SceneGraph } from '../../modules/world/runtime/graph/SceneGraph.js';

function insert(store, id, position, { size=[1,1,1], surfaces=[], receptacles=[] }={}) {
  const object=new THREE.Mesh(new THREE.BoxGeometry(...size),new THREE.MeshBasicMaterial());
  object.position.set(...position);
  store.add(id,{ id, assetId:'box', object,
    manifest:{ actions:[], surfaces, receptacles } });
}

describe('SceneGraph broad-phase',()=>{
  it('skips expensive exact containment tests for distant objects',()=>{
    const store=new ObjectStore();
    for(let index=0;index<100;index++)insert(store,'box_'+index,[index*10,0.5,0]);
    const spatial=new SpatialSystem({store});
    const containment=vi.spyOn(spatial,'containmentGeometry');
    const graph=new SceneGraph({store,spatial});
    graph.update();
    expect(graph.list()).toHaveLength(0);
    expect(containment).not.toHaveBeenCalled();
    // A subsequent move must still recompute new nearby relations.
    store.get('box_1').object.position.set(1,0.5,0);
    graph.changed();
    expect(graph.list({subject:'box_0',predicate:'NEAR',object:'box_1'})).toHaveLength(1);
  });

  it('preserves containment in a receptacle outside its parent visual bounds',()=>{
    const store=new ObjectStore();
    insert(store,'cabinet',[0,0.5,0],{receptacles:[
      {id:'external_bin',localPosition:[8,0,0],size:[2,2,2]}
    ]});
    insert(store,'item',[8,0.5,0],{size:[0.2,0.2,0.2]});
    const graph=new SceneGraph({store,spatial:new SpatialSystem({store})});
    graph.update();
    expect(graph.list({subject:'item',predicate:'INSIDE',object:'cabinet'}))
      .toEqual([expect.objectContaining({meta:expect.objectContaining({receptacleId:'external_bin'})})]);
  });

  it('preserves support on an offset surface outside its parent mesh',()=>{
    const store=new ObjectStore();
    insert(store,'support',[0,0.5,0],{size:[0.2,0.2,0.2],surfaces:[
      {id:'external_top',localPosition:[8,0.1,0],size:[2.4,1]}
    ]});
    insert(store,'item',[8,0.75,0],{size:[0.2,0.2,0.2]});
    const graph=new SceneGraph({store,spatial:new SpatialSystem({store})});
    graph.update();
    expect(graph.list({subject:'item',predicate:'ON',object:'support'})).toHaveLength(1);
    store.get('support').object.rotation.y=Math.PI/2;graph.invalidate('support');graph.update();
    expect(graph.list({subject:'item',predicate:'ON',object:'support'})).toHaveLength(0);
    store.get('item').object.position.set(0,.75,-8.9);graph.invalidate('item');graph.update();
    expect(graph.list({subject:'item',predicate:'ON',object:'support'})).toHaveLength(1);
  });
});

it('matches a complete graph when a support or receptacle moves across grid cells',()=>{
  const store=new ObjectStore();
  insert(store,'parent',[0,0.5,0],{size:[0.2,0.2,0.2],
    surfaces:[{id:'top',localPosition:[8,0.1,0],size:[2,2]}],
    receptacles:[{id:'bin',localPosition:[-8,0,0],size:[2,2,2]}]});
  insert(store,'item',[8,0.75,0],{size:[0.2,0.2,0.2]});
  const spatial=new SpatialSystem({store});
  const graph=new SceneGraph({store,spatial});
  graph.update();
  for(const x of [16,80,0]){
    store.get('parent').object.position.x=x;
    graph.invalidate('parent');
    graph.update();
    const oracle=new SceneGraph({store,spatial});
    oracle.update();
    expect(graph.edges).toEqual(oracle.edges);
  }
});

// Use the exact spatial predicates, without reusing the broad phase as oracle.
function expectExactRelations(graph, spatial, store) {
  const snapshot = spatial.snapshot();
  const records = store.list().filter(([,record])=>record.active !== false);
  const expected = new Set();
  for(const [id] of records) for(const [other,record] of records) {
    if(id===other) continue;
    if(snapshot.get(id).center.distanceTo(snapshot.get(other).center)<=2) expected.add(graph.key(id,'NEAR',other));
    if(spatial.containmentGeometry(id,other,{snapshot}).inside){
      expected.add(graph.key(id,'INSIDE',other));
      expected.add(graph.key(other,'CONTAINS',id));
    }
    for(const surface of record.manifest.surfaces || []) {
      if(spatial.supportGeometry(id,other,{snapshot,surfaceId:surface.id}).supported){
        expected.add(graph.key(id,'ON',other));
        expected.add(graph.key(other,'SUPPORTS',id));
      }
    }
  }
  expect(new Set(graph.edges.keys())).toEqual(expected);
}

it('bounds large geometry and offset semantic regions without losing exact relations through local repair',()=>{
  const store=new ObjectStore();
  insert(store,'warehouse',[0,0,0],{size:[1e6,1e6,1e6]});
  insert(store,'a-small',[0,0,0],{size:[.2,.2,.2]});
  insert(store,'z-small',[1,0,0],{size:[.2,.2,.2]});
  insert(store,'remote-target',[0,0,0],{size:[.2,.2,.2],
    surfaces:[{id:'platform',localPosition:[10000,1,0],size:[100000,100000]}],
    receptacles:[{id:'bin',localPosition:[-10000,0,0],size:[2000,20,2000]}]});
  insert(store,'platform-item',[10000,1.1,0],{size:[.2,.2,.2]});
  insert(store,'bin-item',[-10000,0,0],{size:[.2,.2,.2]});
  const graph=new SceneGraph({store,spatial:new SpatialSystem({store})});
  const check=()=>{
    graph.update();
    expectExactRelations(graph,graph.spatial,store);
    expect(graph.index.relationGrid.size).toBeLessThan(4096);
  };
  check();
  expect(graph.index.overflow).toEqual(new Set(['warehouse','remote-target']));
  expect(graph.list({subject:'platform-item',predicate:'ON',object:'remote-target'})).toHaveLength(1);
  expect(graph.list({subject:'bin-item',predicate:'INSIDE',object:'remote-target'})).toHaveLength(1);
  const warehouse=store.get('warehouse').object;
  warehouse.scale.setScalar(1e-6); graph.invalidate('warehouse'); check();
  expect(graph.index.overflow.has('warehouse')).toBe(false);
  warehouse.scale.setScalar(1); graph.invalidate('warehouse'); check();
  expect(graph.index.overflow.has('warehouse')).toBe(true);
  store.get('remote-target').object.position.x+=500000;
  graph.invalidate('remote-target'); check();
  store.get('bin-item').object.position.x+=500000;
  graph.invalidate('bin-item'); check();
  store.get('warehouse').active=false; graph.invalidate('warehouse'); check();
  expect(graph.index.overflow.has('warehouse')).toBe(false);
  store.delete('remote-target'); graph.removeObject('remote-target'); graph.changed(); check();
  expect(graph.index.overflow.size).toBe(0);
  graph.reset(); expect(graph.index).toBeNull();
});

it('terminates with valid coordinates beyond safe integer cell indices',()=>{
  const store=new ObjectStore();
  insert(store,'a',[1e18,0,0]);
  insert(store,'b',[1e18,1,0]);
  const spatial=new SpatialSystem({store});
  const graph=new SceneGraph({store,spatial});
  graph.update();
  expect(graph.index.relationGrid.size).toBe(0);
  expectExactRelations(graph,spatial,store);
  expect(graph.list({subject:'a',predicate:'NEAR',object:'b'})).toHaveLength(1);
  store.get('b').object.position.y=10;graph.invalidate('b');graph.update();
  expectExactRelations(graph,spatial,store);
  expect(graph.list({subject:'a',predicate:'NEAR',object:'b'})).toHaveLength(0);
});


it('does not create NEAR edges from a non-finite center or loop over invalid grid indices',()=>{
  const store=new ObjectStore();
  insert(store,'a',[0,0,0]);
  insert(store,'bad',[0,0,0]);
  const spatial=new SpatialSystem({store});
  const snapshot=spatial.snapshot();
  snapshot.get('bad').box.min.x=-Infinity;
  snapshot.get('bad').box.max.x=Infinity;
  snapshot.get('bad').center.x=NaN;
  const graph=new SceneGraph({store,spatial});
  graph.update(snapshot);
  expect(graph.index.overflow.has('bad')).toBe(true);
  expect(graph.list({predicate:'NEAR'})).toHaveLength(0);
  graph.invalidate('bad');graph.update();
  expect(graph.index.overflow.has('bad')).toBe(false);
  expect(graph.list({predicate:'NEAR'})).toHaveLength(2);
});


it('uses bounded relations for a real large imported GLB through scene.apply and query APIs',async()=>{
  const {readFile}=await import('node:fs/promises');
  const {createHeadlessGLTFLoader}=await import('../../apps/mcp-server/HeadlessGLTFLoader.js');
  const {createAssetModule}=await import('../../modules/asset/AssetModule.js');
  const {attachNativeScene}=await import('../../application/native-scene/NativeSceneHost.js');
  const {assetManifests}=await import('../../modules/asset/registry/manifests/index.js');
  const original=await readFile(new URL('../../public/assets/cabinet.glb',import.meta.url));
  const jsonLength=original.readUInt32LE(12);
  const json=JSON.parse(original.subarray(20,20+jsonLength).toString());
  // Keep the actual mesh/binary content; wrap the original scene in a large
  // GLTF node scale rather than bypassing the public model scale schema.
  const scene=json.scenes[json.scene||0], root=json.nodes.length;
  json.nodes.push({scale:[120,120,120],children:scene.nodes});
  scene.nodes=[root];
  const raw=Buffer.from(JSON.stringify(json));
  const padded=Buffer.alloc(Math.ceil(raw.length/4)*4,0x20);raw.copy(padded);
  const rest=original.subarray(20+jsonLength);
  const header=Buffer.from(original.subarray(0,20));
  header.writeUInt32LE(20+padded.length+rest.length,8);
  header.writeUInt32LE(padded.length,12);
  const large=Buffer.concat([header,padded,rest]);
  const assets=createAssetModule({manifests:structuredClone(assetManifests),gltfLoader:createHeadlessGLTFLoader(),
    volatile:true,manifestStore:null,libraryStore:null});
  const session=await attachNativeScene({scene:new THREE.Scene(),camera:new THREE.PerspectiveCamera(),assetModule:assets,
    renderer:{render(){throw Error('unexpected render');},extensions:{has:()=>false}},autoStart:false});
  try{
    const [big,small]=await Promise.all([large,original].map(bytes=>assets.importGLB({bytes:new Uint8Array(bytes),level:'visual'})));
    const add=async(id,asset,position)=>expect((await session.scene.apply({operations:[{type:'add',model:{id,asset:asset.asset,level:'visual',position}}]})).status).toBe('succeeded');
    await add('big',big,[0,0,0]);
    const {sceneGraph,queries,store}=session.world;
    const box=sceneGraph.index.spatialSnapshot.get('big').box;
    expect(box.getSize(new THREE.Vector3()).length()).toBeGreaterThan(100);
    await add('small',small,box.getCenter(new THREE.Vector3()).toArray());
    expect(sceneGraph.index.overflow.has('big')).toBe(true);
    expect(queries.listRelations({subject:'small',predicate:'INSIDE',object:'big'})).toHaveLength(1);
    expectExactRelations(sceneGraph,sceneGraph.spatial,store);
    const moved=await session.scene.apply({operations:[{type:'setTransform',id:'small',transform:{position:[10000,0,0]}}]});
    expect(moved.status).toBe('succeeded');
    expect(queries.listRelations({subject:'small',predicate:'INSIDE',object:'big'})).toHaveLength(0);
    expectExactRelations(sceneGraph,sceneGraph.spatial,store);
    expect((await session.scene.apply({operations:[{type:'remove',id:'big'}]})).status).toBe('succeeded');
    expect(sceneGraph.index.overflow.size).toBe(0);
  }finally{session.close();}
},30000);
