import * as THREE from 'three';
import { threeSceneHost } from '../../modules/world/runtime/ThreeSceneHost.js';
import { expect, it, vi } from 'vitest';
import { WorldRuntime } from '../../modules/world/runtime/WorldRuntime.js';
import { ObjectStore } from '../../modules/world/runtime/ObjectStore.js';

it('rolls back Three/store resources when physics attachment fails', async () => {
  const geometry = new THREE.BoxGeometry(); geometry.dispose = vi.fn();
  const material = new THREE.MeshStandardMaterial(); material.dispose = vi.fn();
  const object = new THREE.Mesh(geometry, material);
  const runtime = {sceneHost:threeSceneHost,
    assetModule:{ instantiate:vi.fn(async () => ({ object, manifest:{ id:'x', actions:['move'] } })) },
    scene:{ add:vi.fn(), remove:vi.fn() },
    store:new ObjectStore(),
    physics:{ addObject:vi.fn(() => { throw new Error('physics failed'); }), removeObject:vi.fn() },
    sceneGraph:{ update:vi.fn() }, events:{ emit:vi.fn() }
  };

  const removeRecord = vi.spyOn(runtime.store,'delete');
  await expect(WorldRuntime.prototype.spawn.call(runtime, 'x', { id:'x_1' })).rejects.toThrow('physics failed');
  expect(removeRecord).toHaveBeenCalledWith('x_1');
  expect(runtime.scene.remove).toHaveBeenCalledWith(object);
  expect(geometry.dispose).toHaveBeenCalledOnce();
  expect(material.dispose).toHaveBeenCalledOnce();
});
