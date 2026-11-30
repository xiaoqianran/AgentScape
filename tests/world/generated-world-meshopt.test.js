import { readFile } from 'node:fs/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { Scene, Vector3 } from 'three';
import { loadGeneratedWorld, loadGeneratedWorldManifest } from '../../modules/world/generated/GeneratedWorldLoader.js';

afterEach(() => vi.unstubAllGlobals());

it('decodes required meshopt geometry for display, collision and navigation', async () => {
  const data = await readFile(new URL('../fixtures/meshopt-triangle.glb', import.meta.url));
  const mesh = { data, format: 'glb' };
  const world = await loadGeneratedWorld({ mesh, navigation: mesh });
  const expected = [0, 0, 0, 1, 0, 0, 0, 0, 1];
  expect(Array.from(world.floor.geometry.attributes.position.array)).toEqual(expected);
  expect(world.colliders[0].vertices).toEqual(expected);
  expect(Array.from(world.navigationRoot.children[0].geometry.attributes.position.array)).toEqual(expected);
});

it('streams visual GLB tiles from a manifest without changing the simulation roots', async () => {
  vi.stubGlobal('ProgressEvent', Event);
  const data = await readFile(new URL('../fixtures/meshopt-triangle.glb', import.meta.url));
  const baseUrl = 'https://example.invalid/world/manifest.json';
  const modelUrl = 'data:model/gltf-binary;base64,' + data.toString('base64');
  const manifest = { schemaVersion: 1, artifacts: { environment: { path: modelUrl, format: 'glb' },
    visualChunks: { loadRadius: 5, retainRadius: 8, tiles: [
      { id: 'detail', path: 'detail.glb', bounds: { min: [0,0,0], max: [1,1,1] } }
    ] } } };
  const world = await loadGeneratedWorldManifest({ baseUrl, data: new TextEncoder().encode(JSON.stringify(manifest)), format: 'json' });
  const scene = new Scene();
  const errors = vi.fn();
  const visuals = world.createVisualChunks(scene, errors);
  const download = vi.fn(async () => new Response(data));
  vi.stubGlobal('fetch', download);
  try {
    visuals.update(new Vector3());
    const group = scene.getObjectByName('GeneratedVisualChunks');
    await vi.waitFor(() => expect(group.children).toHaveLength(1));
    expect(download.mock.calls[0][0]).toBe('https://example.invalid/world/detail.glb');
    expect(world.root.getObjectByName('detail')).toBeUndefined();
    const release = vi.spyOn(group.children[0].geometry, 'dispose');
    visuals.update(new Vector3(8,0,0));
    expect(release).not.toHaveBeenCalled();
    visuals.update(new Vector3(20,0,0));
    expect(release).toHaveBeenCalledTimes(1);
    expect(world.colliders[0].vertices).toHaveLength(9);
    expect(errors).not.toHaveBeenCalled();
  } finally {
    visuals.dispose();
    world.dispose();
  }
  expect(scene.children).toHaveLength(0);
});
