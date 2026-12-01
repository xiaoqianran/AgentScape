import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { WorldRuntime } from '../../modules/world/runtime/WorldRuntime.js';

it('disposes objects without rebuilding semantic relations during teardown', () => {
  const object = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  const store = new Map([['a', { object }]]);
  const runtime = Object.assign(Object.create(WorldRuntime.prototype), {
    ready:true,
    store:{ list:()=>[...store], delete:(id)=>store.delete(id) },
    physics:{ removeObject:vi.fn(), dispose:vi.fn() },
    navigation:{ dispose:vi.fn() },
    interactions:{ cancelPending:vi.fn() },
    scene:{ remove:vi.fn(), traverse:(fn)=>{} },
    sceneGraph:{ reset:vi.fn(), update:vi.fn() },
    rendering:{ dispose:vi.fn() },
    events:{ clear:vi.fn() }
  });
  const navigationDispose = runtime.navigation.dispose;
  const renderingDispose=runtime.rendering.dispose;
  runtime.dispose();
  runtime.dispose();
  expect(runtime.interactions.cancelPending).toHaveBeenCalledWith('RUNTIME_DISPOSED');
  expect(runtime.sceneGraph.reset).toHaveBeenCalledOnce();
  expect(runtime.sceneGraph.update).not.toHaveBeenCalled();
  expect(runtime.physics.dispose).toHaveBeenCalledOnce();
  expect(navigationDispose).toHaveBeenCalledOnce();
  expect(runtime.navigation).toBeNull();
  expect(renderingDispose).toHaveBeenCalledOnce();
  expect(runtime.rendering).toBeNull();
  expect(runtime.ready).toBe(false);
  expect(runtime.disposed).toBe(true);
  expect(store.size).toBe(0);
});
