// Executed from a clean tarball installation, never from the source tree.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Scene, Mesh, PlaneGeometry, MeshBasicMaterial, Texture, REVISION } from 'three';
import { attach } from 'agentscape3d';
import { displayPlugin, elementSource } from 'agentscape3d-extras/display';
const resolveThree = parent => createRequire(parent).resolve('three');
const host = resolveThree(import.meta.url);
for (const entry of ['agentscape3d', 'agentscape3d-extras/display', 'example-agentscape-indicator'])
  assert.equal(resolveThree(import.meta.resolve(entry)), host);

const scene = new Scene(), original = new MeshBasicMaterial(), mesh = new Mesh(new PlaneGeometry(), original);
scene.add(mesh);
const world = attach(scene);
world.register(mesh, { id: 'monitor' });
let display;
const off = world.use(displayPlugin, create => { display = create(mesh); });
assert.equal(world.hasCapability('display.surface'), true);
assert.notEqual(mesh.material, original);
assert(mesh.material instanceof MeshBasicMaterial);
await display.connect(elementSource('image', {}));
assert(mesh.material.map instanceof Texture);
off();
assert.equal(mesh.material, original);
world.dispose();
assert.equal(mesh.parent, scene);
console.log('Hot-unloaded external Display on a single host Three.js r' + REVISION);
