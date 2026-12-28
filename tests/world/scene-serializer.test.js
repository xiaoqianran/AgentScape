import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { SceneSerializer } from '../../modules/world/runtime/SceneSerializer.js';
import { ObjectStore } from '../../modules/world/runtime/ObjectStore.js';

function fakeRuntime() {
  const store = new ObjectStore();
  const object = new THREE.Group();
  object.position.set(1, 2, 3);
  object.quaternion.setFromEuler(new THREE.Euler(0, 0.5, 0));
  object.scale.set(1, 1, 1);
  store.add('cabinet_01', {
    id: 'cabinet_01', assetId: 'cabinet', object,
    manifest: { id: 'cabinet', type: 'cabinet', source: { kind: 'glb', url: 'assets/cabinet.glb' }, actions: ['open'] },
    state: { door: 'open' }
  });
  return {
    version: '0.8.0', store,
    assetModule: { getManifest: vi.fn(() => ({ id: 'cabinet', type: 'cabinet', source: { kind: 'glb', url: 'assets/cabinet.glb' }, actions: ['open'] })) },
    rendering: { cameraState:()=>({position:[4,5,6],target:[0,1,0]}), applyCameraState:vi.fn() }
  };
}

describe('SceneSerializer', () => {
  it('serializes versioned scene data including dynamic manifests and state', () => {
    const scene = new SceneSerializer().serialize(fakeRuntime(), { name: 'Test' });
    expect(scene.schema).toBe('agentscape.scene');
    expect(scene.schemaVersion).toBe(1);
    expect(scene.objects[0]).toMatchObject({ id: 'cabinet_01', assetId: 'cabinet', state: { door: 'open' } });
    expect(scene.assets[0].id).toBe('cabinet');
  });

  it('rejects unknown scene versions', () => {
    const serializer = new SceneSerializer();
    expect(() => serializer.validate({ schema: 'agentscape.scene', schemaVersion: 99, objects: [], assets: [] })).toThrow(/version/);
  });

  it('preflights unknown asset references before clearing the current world', async () => {
    const serializer = new SceneSerializer();
    const runtime = {
      assetModule: {
        assertCompatibleManifest: vi.fn(),
        hasAsset: vi.fn(() => false)
      },
      clearObjects: vi.fn(),
      sceneGraph: { batch: vi.fn(async (operation) => operation()) }
    };
    const scene = {
      schema: 'agentscape.scene', schemaVersion: 1, assets: [], relations: [],
      objects: [{ id:'missing_01', assetId:'missing', transform:{ position:[0,0,0], quaternion:[0,0,0,1], scale:[1,1,1] } }]
    };

    await expect(serializer.restore(runtime, scene)).rejects.toThrow(/unknown asset/i);
    expect(runtime.clearObjects).not.toHaveBeenCalled();
    expect(runtime.sceneGraph.batch).not.toHaveBeenCalled();
  });

  it('preflights manifest conflicts before clearing the current world', async () => {
    const serializer = new SceneSerializer();
    const runtime = {
      assetModule: {
        assertCompatibleManifest: vi.fn(() => { throw new Error('Asset id conflict: chair'); }),
        hasAsset: vi.fn(() => true)
      },
      clearObjects: vi.fn(),
      sceneGraph: { batch: vi.fn(async (operation) => operation()) }
    };
    const scene = {
      schema: 'agentscape.scene', schemaVersion: 1,
      assets: [{ id:'chair', type:'chair', source:{kind:'glb',url:'chair.glb'}, actions:['move'] }], relations: [], objects: []
    };

    await expect(serializer.restore(runtime, scene)).rejects.toThrow(/conflict/i);
    expect(runtime.clearObjects).not.toHaveBeenCalled();
    expect(runtime.sceneGraph.batch).not.toHaveBeenCalled();
  });

});

it('persists environment identity and rejects cross-world restore before mutation', async () => {
  const serializer = new SceneSerializer();
  const source = fakeRuntime();
  source.environment={id:'ruined-courtyard'};
  const scene=serializer.serialize(source,{name:'Ruins'});
  expect(scene.metadata.environment).toBe('ruined-courtyard');

  const runtime={
    environment:{id:'monument-hall'},
    assetModule:{assertCompatibleManifest:vi.fn(),hasAsset:vi.fn(()=>true)},
    clearObjects:vi.fn(),
    sceneGraph:{batch:vi.fn(async(operation)=>operation())}
  };
  await expect(serializer.restore(runtime,scene)).rejects.toThrow(/environment mismatch/i);
  expect(runtime.clearObjects).not.toHaveBeenCalled();
  expect(runtime.sceneGraph.batch).not.toHaveBeenCalled();
});



it('rejects broken or duplicate heldBy ownership before world mutation', () => {
  const serializer=new SceneSerializer();
  const base=(id,assetId,state={})=>({id,assetId,state,transform:{position:[0,0,0],quaternion:[0,0,0,1],scale:[1,1,1]}});
  expect(()=>serializer.validate({schema:'agentscape.scene',schemaVersion:1,assets:[],relations:[],objects:[base('cup','cup',{heldBy:{kind:'agent',id:'missing',anchor:'hold'}})]})).toThrow(/heldBy agent is missing/);
  expect(()=>serializer.validate({schema:'agentscape.scene',schemaVersion:1,assets:[],relations:[],objects:[
    base('agent','agent'),
    base('cup1','cup',{heldBy:{kind:'agent',id:'agent',anchor:'hold'}}),
    base('cup2','cup',{heldBy:{kind:'agent',id:'agent',anchor:'hold'}})
  ]})).toThrow(/multiple held objects/);
});


it('rebuilds the Physics world before destructive scene restore when the runtime supports it', async () => {
  const serializer=new SceneSerializer();
  const physics={resetWorld:vi.fn(),addEnvironment:vi.fn(),syncTransform:vi.fn()};
  const runtime={
    environment:{id:'hall',colliders:[{shape:'box',halfExtents:[1,.1,1]}]},
    assetModule:{assertCompatibleManifest:vi.fn(),hasAsset:vi.fn(()=>true)},
    physics,
    locomotion:{cancelAll:vi.fn()},interactions:{cancelPending:vi.fn(),rebuildHeldOwnership:vi.fn()},
    sceneGraph:{batch:vi.fn(async(operation)=>operation()),changed:vi.fn()},
    clearObjects:vi.fn(),spawn:vi.fn(async()=>{}),store:{get:vi.fn(()=>({object:new THREE.Group(),state:{}}))},
    restoreObjectState:vi.fn(),rendering:{applyCameraState:vi.fn()},events:{emit:vi.fn()}
  };
  const scene={schema:'agentscape.scene',schemaVersion:1,assets:[],objects:[],relations:[],metadata:{environment:'hall'}};
  await serializer.restore(runtime,scene);
  expect(runtime.locomotion.cancelAll).toHaveBeenCalled();
  expect(runtime.interactions.cancelPending).toHaveBeenCalledWith('SCENE_RESTORE');
  expect(physics.resetWorld).toHaveBeenCalledTimes(1);
  expect(physics.addEnvironment).toHaveBeenCalledWith(runtime.environment.colliders,{id:'hall'});
  expect(runtime.clearObjects).toHaveBeenCalledWith({silent:true});
});

it.each([['nonempty',[{id:'valid',kind:'world-valid'}]],['legacy empty',[]]])('preserves %s acceptance as history without promoting it to current truth', async (_label,criteria) => {
  const serializer=new SceneSerializer();
  const source=fakeRuntime();
  source.currentWorldRevision={revision:{id:'rev-7',parentId:'rev-6'},provenance:{source:'planner',evidenceRefs:['finding-1']}};
  source.lastAcceptanceBundle={schema:'agentscape.acceptance-evidence',schemaVersion:1,required:true,source:'world-pipeline',worldRevisionId:'rev-7',criteria,result:{status:'world-accepted',checks:criteria.map(check=>({...check,verified:true})),verifiedCount:criteria.length,failedCount:0}};
  const scene=serializer.serialize(source,{name:'Accepted'});
  expect(scene.metadata.worldRevision).toMatchObject({revision:{id:'rev-7'},provenance:{source:'planner'}});
  expect(scene.verification.acceptanceEvidence).toMatchObject({worldRevisionId:'rev-7',result:{status:'world-accepted'}});

  const restored={
    environment:null,
    assetModule:{assertCompatibleManifest:vi.fn(),hasAsset:vi.fn(()=>true)},
    sceneGraph:{batch:vi.fn(async(operation)=>operation()),changed:vi.fn()},
    clearObjects:vi.fn(),spawn:vi.fn(async()=>{}),store:{get:vi.fn(()=>({object:new THREE.Group(),state:{}}))},
    physics:{syncTransform:vi.fn()},restoreObjectState:vi.fn(),interactions:{rebuildHeldOwnership:vi.fn()},
    rendering:{applyCameraState:vi.fn()},events:{emit:vi.fn()},
    lastAcceptanceBundle:{required:true,result:{status:'world-accepted'}}
  };
  await serializer.restore(restored,{...scene,objects:[],assets:[]});
  expect(restored.clearObjects).toHaveBeenCalledWith({silent:true});
  expect(restored.currentWorldRevision).toMatchObject({revision:{id:'rev-7'}});
  expect(restored.restoredAcceptanceEvidence).toMatchObject({worldRevisionId:'rev-7',criteria,result:{status:'world-accepted',verifiedCount:criteria.length}});
  expect(restored.lastAcceptanceBundle).toBeNull();
});

it('rejects acceptance evidence attached to a different world revision before mutation', async () => {
  const serializer=new SceneSerializer();
  const scene={
    schema:'agentscape.scene',schemaVersion:1,assets:[],objects:[],relations:[],
    metadata:{worldRevision:{revision:{id:'rev-current'},provenance:{source:'planner'}}},
    verification:{acceptanceEvidence:{schema:'agentscape.acceptance-evidence',schemaVersion:1,required:true,worldRevisionId:'rev-other',criteria:[],result:{status:'world-accepted'}}}
  };
  const runtime={clearObjects:vi.fn()};
  await expect(serializer.restore(runtime,scene)).rejects.toThrow(/revision mismatch/i);
  expect(runtime.clearObjects).not.toHaveBeenCalled();
});

it('rejects non-finite transforms and duplicate object ids before world mutation', () => {
  const serializer=new SceneSerializer();
  const ok={position:[0,0,0],quaternion:[0,0,0,1],scale:[1,1,1]};
  const scene=(objects)=>({schema:'agentscape.scene',schemaVersion:1,assets:[],relations:[],objects});
  const entry=(transform)=>({id:'cup_01',assetId:'cup',state:{},transform});

  expect(()=>serializer.validate(scene([entry({...ok,position:['bad',0,0]})]))).toThrow(/invalid position/);
  expect(()=>serializer.validate(scene([entry({...ok,position:[0,Number.NaN,0]})]))).toThrow(/invalid position/);
  expect(()=>serializer.validate(scene([entry({...ok,quaternion:[0,0,0,1,2]})]))).toThrow(/invalid quaternion/);
  expect(()=>serializer.validate(scene([entry(ok),entry(ok)]))).toThrow(/Duplicate scene object id/);
});

it('restores the previous world when applying a loaded scene fails midway', async () => {
  const serializer=new SceneSerializer();
  const runtime={
    environment:null,
    assetModule:{assertCompatibleManifest:vi.fn(),hasAsset:vi.fn(()=>true)},
    snapshot:vi.fn(()=>({schema:'agentscape.scene',schemaVersion:1,assets:[],objects:[],relations:[]})),
    clearObjects:vi.fn(),
    spawn:vi.fn(async()=>{throw new Error('spawn failed');}),
    store:{get:vi.fn(()=>({object:new THREE.Group(),state:{}}))},
    sceneGraph:{batch:vi.fn(async(operation)=>operation()),changed:vi.fn()},
    restoreObjectState:vi.fn(),
    navigation:{invalidate:vi.fn()},
    events:{emit:vi.fn()}
  };
  const scene={schema:'agentscape.scene',schemaVersion:1,assets:[],relations:[],objects:[
    {id:'cup_01',assetId:'cup',state:{},transform:{position:[0,0,0],quaternion:[0,0,0,1],scale:[1,1,1]}}
  ]};

  await expect(serializer.restore(runtime,scene)).rejects.toThrow('spawn failed');

  // 一次失败的应用 + 一次回滚应用，证明加载前的世界被重新应用过。
  expect(runtime.clearObjects).toHaveBeenCalledTimes(2);
  expect(runtime.spawn).toHaveBeenCalledTimes(1);
});

it('cancels outstanding actions before restoring even without a physics reset capability',async()=>{
  const serializer=new SceneSerializer();
  const runtime={
    environment:null,physics:{},agents:{clear:vi.fn()},npcs:{clear:vi.fn()},
    locomotion:{cancelAll:vi.fn()},interactions:{cancelPending:vi.fn(),rebuildHeldOwnership:vi.fn()},
    sceneGraph:{batch:async operation=>operation(),changed:vi.fn()},
    clearObjects:vi.fn(async()=>{}),events:{emit:vi.fn()}
  };
  await serializer.applyScene(runtime,{objects:[]});
  expect(runtime.agents.clear).toHaveBeenCalledBefore(runtime.clearObjects);
  expect(runtime.npcs.clear).toHaveBeenCalledBefore(runtime.clearObjects);
  expect(runtime.locomotion.cancelAll).toHaveBeenCalledWith('SCENE_RESTORE');
  expect(runtime.interactions.cancelPending).toHaveBeenCalledWith('SCENE_RESTORE');
  expect(runtime.interactions.cancelPending).toHaveBeenCalledBefore(runtime.clearObjects);
});
