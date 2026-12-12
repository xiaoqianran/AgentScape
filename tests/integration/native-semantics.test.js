import {it,expect} from 'vitest';
import * as T from 'three';
import {createSceneObserver} from '../../application/native-scene/SceneObserver.js';
import {createNativeSemantics} from '../../application/native-scene/NativeSemantics.js';

function fixture(){
  const scene=new T.Scene(),room=new T.Group(),table=new T.Mesh(new T.BoxGeometry(2,0.1,2));
  const cup=new T.Mesh(new T.BoxGeometry(.2,.2,.2));
  room.position.x=4;room.name='Kitchen';table.name='Desk';cup.name='CoffeeCup';cup.position.y=.15;
  scene.add(room);room.add(table,cup);
  const observer=createSceneObserver({scene});
  return {scene,room,table,cup,observer,target:{nodePath:'0/1',objectUuid:cup.uuid}};
}
it('suggests an edge pivot only for a complete upright group without changing classification or actions',()=>{
  const scene=new T.Scene(),group=new T.Group(),panel=new T.Mesh(new T.BoxGeometry(.6,1,.05));
  group.position.set(2,0,1);
  group.add(panel);scene.add(group);
  const api=createNativeSemantics(scene),row=()=>api.scan().items[0];
  expect(row().geometryHint).toBeUndefined();
  panel.position.x=.3;
  expect(row()).toMatchObject({category:'unknown',candidates:[],geometryHint:{category:'door',pivot:[2,0,1],
    executable:false,physicsVerified:false}});
  group.visible=false;
  expect(row().geometryHint).toBeUndefined();
  group.visible=true;
  panel.rotation.x=Math.PI/2;
  expect(row().geometryHint).toBeUndefined();
  panel.rotation.x=0;
  group.add(new T.InstancedMesh(new T.BoxGeometry(),new T.MeshBasicMaterial(),2));
  expect(row().geometryHint).toBeUndefined();
});
it('counts batched instances without reporting a single object at the origin',()=>{
  const scene=new T.Scene(),batch=new T.InstancedMesh(new T.BoxGeometry(),new T.MeshBasicMaterial(),10000);
  scene.add(batch);
  const api=createNativeSemantics(scene);
  expect(api.scan().items).toMatchObject([{instanceCount:10000,bounds:null}]);
  batch.count=42;
  expect(api.scan().items[0].instanceCount).toBe(42);
});
it('distinguishes word boundaries from coincidental English substrings',()=>{
  const {observer,cup,target}=fixture();
  for(const [name,expected] of Object.entries({stable:'unknown',Outdoor:'unknown',Pineapple:'unknown',
    roomDoor02:'door',DoorHandle:'handle',BookShelf:'bookshelf',coffee_table:'table',台灯:'lamp'})){
    cup.name=name;
    expect(observer.semantics(target).items[0].category,name).toBe(expected);
  }
});
it('indexes hierarchy and world bounds, refreshing relationships without writing to geometry',()=>{
  const {observer,cup}=fixture();
  const first=observer.semantics({limit:2});
  expect(first).toMatchObject({nextOffset:2,scannedNodes:3,totalMatches:3});
  expect(first.items[1].bounds.flatHorizontal).toBe(true);
  const item=observer.semantics({offset:2}).items[0];
  expect(item).toMatchObject({category:'cup',parentPath:'0',worldPosition:[4,.15,0],
    candidates:[{action:'pickup',executable:false}],relations:[{kind:'possiblySupportedBy',physicsVerified:false}]});
  expect(cup.geometry.boundingBox).toBeNull();
  cup.position.y+=2;
  expect(observer.semantics({query:'cup'}).items[0].relations).toEqual([]);
});
it('respects visibility, explicit declarations, scoped corrections and stale paths',()=>{
  const {observer,room,cup,target}=fixture();
  room.visible=false;
  cup.userData.semantic={category:'container'};
  expect(observer.semantics({visibleOnly:true}).items).toEqual([]);
  observer.reviewSemantic({...target,label:'红杯',category:'drinkware'});
  expect(observer.semantics(target).items[0]).toMatchObject({category:'drinkware',source:'review'});
  observer.reviewSemantic({...target,reset:true});
  expect(observer.semantics(target).items[0].category).toBe('container');
  room.remove(cup);room.add(cup.clone());
  expect(()=>observer.reviewSemantic({...target,reset:true})).toThrow('CONFLICT');
  expect(()=>observer.semantics({limit:65})).toThrow('INVALID');
});
it('marks unsupported geometry and skips internal subtrees',()=>{
  const {observer,room}=fixture();
  room.add(new T.InstancedMesh(new T.BoxGeometry(),new T.MeshBasicMaterial(),10));
  const overlay=new T.Group();overlay.userData.editorOverlay=true;room.add(overlay);overlay.add(new T.Mesh());
  expect(observer.semantics()).toMatchObject({missingBounds:1,totalMatches:4});
});
it('keeps unnamed objects unknown until explicit review and does not grant actions',()=>{
  const {observer,cup,target,room}=fixture();
  cup.name='Mesh001';
  expect(observer.semantics(target).items[0]).toMatchObject({source:'unknown',category:'unknown',candidates:[]});
  observer.reviewSemantic({...target,label:'Custom vessel',category:'teapot'});
  expect(observer.semantics(target).items[0]).toMatchObject({source:'review',category:'teapot',candidates:[]});
  room.remove(cup);room.add(cup.clone());
  expect(()=>observer.reviewSemantic({...target,reset:true})).toThrow('CONFLICT');
  expect(()=>observer.captureViews(target)).toThrow('CONFLICT');
});

it('separates disconnected triangles, welds UV seams, and never activates hypothetical joints or carry',async()=>{
  const {analyzeNativePhysicsGeometry}=await import('../../application/native-scene/NativePhysicsGeometry.js');
  const scene=new T.Scene(),door=new T.Mesh(new T.BoxGeometry(.4,.5,.02));
  door.name='FridgeDoor';scene.add(door);
  const observer=createSceneObserver({scene,analyzePhysics:analyzeNativePhysicsGeometry});
  const target={nodePath:'0',objectUuid:door.uuid};
  expect(observer.parts(target)).toMatchObject({partCount:1,carryPreview:{eligible:false,reason:'CARRY_MASS_UNDECLARED'}});
  const result=observer.parts({...target,proposedMass:1});
  expect(result).toMatchObject({executable:false,physicsVerified:false,carryPreview:{eligible:true}});
  expect(result.parts[0].jointCandidates.map(j=>j.childAnchor[0])).toEqual([expect.closeTo(-.2),expect.closeTo(.2)]);
  expect(observer.parts({...target,proposedMass:16}).carryPreview.reason).toBe('CARRY_MASS_EXCEEDED');
  const a=door.geometry.toNonIndexed(),b=a.clone().translate(2,0,0);
  const vertices=new Float32Array([...a.attributes.position.array,...b.attributes.position.array]);
  door.geometry=new T.BufferGeometry().setAttribute('position',new T.BufferAttribute(vertices,3));
  expect(observer.parts(target).partCount).toBe(2);
  expect(()=>observer.parts({...target,objectUuid:'stale'})).toThrow('CONFLICT');
  expect(()=>observer.parts({...target,proposedMass:-2})).toThrow('INVALID');
  expect(scene.children).toEqual([door]);
});
