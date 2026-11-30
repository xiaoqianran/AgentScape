import { Scene, PlaneGeometry, Vector3 } from 'three';
import { expect, it, vi } from 'vitest';
import { prepareVisualChunks } from '../../modules/world/generated/GeneratedVisualChunks.js';

it('shows exactly one detail level while the next level is being decoded', async () => {
  const requests = [];
  const create = prepareVisualChunks({ loadRadius: 20, tiles: [{ id: 'ridge', source: 'high',
    bounds: { min: [0,0,0], max: [1,1,1] }, lods: [{ distance: 10, source: 'low' }] }] }, 'y-up', 1,
    source => new Promise(resolve => requests.push({ source, resolve })));
  const scene = new Scene();
  const stream = create(scene, vi.fn());
  const group = scene.children[0];
  const near = new Vector3();
  const far = new Vector3(13,0,0);
  async function complete(index) {
    requests[index].resolve(new PlaneGeometry());
    await Promise.resolve();
    await Promise.resolve();
  }
  stream.update(near);
  await complete(0);
  const original = group.children[0];
  stream.update(far);
  expect(original.visible).toBe(true);
  await complete(1);
  expect(group.children.filter(mesh => mesh.visible)).toEqual([original]);
  stream.update(far);
  expect(group.children).toHaveLength(1);
  expect(group.children[0]).not.toBe(original);
  expect(group.children[0].visible).toBe(true);
  expect(requests.map(x => x.source)).toEqual(['high','low']);
  stream.dispose();
});
