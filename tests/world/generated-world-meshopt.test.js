import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { loadGeneratedWorld } from '../../modules/world/generated/GeneratedWorldLoader.js';

it('decodes required meshopt geometry for display, collision and navigation', async () => {
  const data = await readFile(new URL('../fixtures/meshopt-triangle.glb', import.meta.url));
  const mesh = { data, format: 'glb' };
  const world = await loadGeneratedWorld({ mesh, navigation: mesh });
  const expected = [0, 0, 0, 1, 0, 0, 0, 0, 1];
  expect(Array.from(world.floor.geometry.attributes.position.array)).toEqual(expected);
  expect(world.colliders[0].vertices).toEqual(expected);
  expect(Array.from(world.navigationRoot.children[0].geometry.attributes.position.array)).toEqual(expected);
});
