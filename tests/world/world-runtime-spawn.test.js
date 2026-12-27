import * as THREE from 'three';
import { threeSceneHost } from '../../modules/world/runtime/ThreeSceneHost.js';
import { expect, it, vi } from 'vitest';
import { WorldRuntime } from '../../modules/world/runtime/WorldRuntime.js';
import { ObjectStore } from '../../modules/world/runtime/ObjectStore.js';

it('updates the semantic scene graph immediately after direct spawn', async () => {
  const object = new THREE.Group();
  const manifest = { id:'chair', actions:['move'] };
  const runtime = {sceneHost:threeSceneHost,
    assetModule:{ instantiate:vi.fn(async () => ({ object, manifest })) },
    scene:{ add:vi.fn() },
    store:new ObjectStore(),
    physics:{ addObject:vi.fn(), removeObject:vi.fn() },
    sceneGraph:{ changed:vi.fn() },
    invalidateNavigationForObject:vi.fn(),
    events:{ emit:vi.fn() }
  };
  const id = await WorldRuntime.prototype.spawn.call(runtime, 'chair', { id:'chair_01', position:[1,0,0] });
  expect(id).toBe('chair_01');
  expect(runtime.sceneGraph.changed).toHaveBeenCalledOnce();
  expect(runtime.events.emit).toHaveBeenCalledWith('object.spawned', { id:'chair_01', assetId:'chair', position:[1,0,0] });
});


it('applies revision-authored initial state only after physics attachment succeeds', async () => {
  const object=new THREE.Group();
  const manifest={id:'cabinet',actions:['move']};
  const runtime={sceneHost:threeSceneHost,
    assetModule:{instantiate:vi.fn(async()=>({object,manifest}))},
    scene:{add:vi.fn()},store:new ObjectStore(),
    physics:{addObject:vi.fn(),removeObject:vi.fn()},
    restoreObjectState:vi.fn(),sceneGraph:{changed:vi.fn()},invalidateNavigationForObject:vi.fn(),events:{emit:vi.fn()}
  };

  await WorldRuntime.prototype.spawn.call(runtime,'cabinet',{
    id:'cabinet_01',position:[0,0,0],initialState:{locked:false}
  });

  expect(runtime.physics.addObject).toHaveBeenCalledBefore(runtime.restoreObjectState);
  expect(runtime.restoreObjectState).toHaveBeenCalledWith('cabinet_01',{locked:false});
});


it('builds BVH bounds when an object enters WorldRuntime instead of relying on asset loading side effects', async () => {
  const object=new THREE.Mesh(new THREE.BoxGeometry(1,1,1));
  object.userData={};
  const manifest={id:'box',actions:['move']};
  const runtime={sceneHost:threeSceneHost,
    assetModule:{instantiate:vi.fn(async()=>({object,manifest}))},
    scene:{add:vi.fn(),remove:vi.fn()},
    store:new ObjectStore(),
    physics:{addObject:vi.fn(),removeObject:vi.fn()},
    sceneGraph:{changed:vi.fn()},invalidateNavigationForObject:vi.fn(),events:{emit:vi.fn()}
  };
  await WorldRuntime.prototype.spawn.call(runtime,'box',{id:'box_01',position:[0,0,0]});
  expect(object.geometry.boundsTree).toBeTruthy();
  object.geometry.disposeBoundsTree?.();
  object.geometry.dispose();
});

it('enforces the shared agent limit when two asynchronous spawns race for the final slot',async()=>{
  const manifest={id:'agent',type:'agent',actions:['navigate'],capabilityLevel:'visual'};
  const releases=[];
  const store=new ObjectStore();
  for(let i=0;i<63;i++)store.add('existing_'+i,{manifest});
  const runtime={sceneHost:threeSceneHost,store,assetModule:{getManifest:()=>manifest,instantiate:()=>new Promise(resolve=>releases.push(resolve))},
    scene:new THREE.Scene(),physics:{addObject:vi.fn(),removeObject:vi.fn()},
    sceneGraph:{changed:vi.fn()},invalidateNavigationForObject:vi.fn(),events:{emit:vi.fn()}};
  const a=WorldRuntime.prototype.spawn.call(runtime,'agent',{id:'a'});
  const b=WorldRuntime.prototype.spawn.call(runtime,'agent',{id:'b'});
  const all=Promise.allSettled([a,b]);
  expect(releases).toHaveLength(2);
  const discarded=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial());
  const dispose=vi.spyOn(discarded.geometry,'dispose');
  releases[0]({object:new THREE.Group(),manifest});releases[1]({object:discarded,manifest});
  const results=await all;
  expect(results[0]).toMatchObject({status:'fulfilled',value:'a'});
  expect(results[1]).toMatchObject({status:'rejected',reason:{code:'AGENT_LIMIT_REACHED'}});
  expect(store.list()).toHaveLength(64);
  expect(dispose).toHaveBeenCalledOnce();
  expect(runtime.scene.children).toHaveLength(1);
});
