import assert from 'node:assert/strict';
import { Scene, Mesh, Material, BufferGeometry } from 'three';
import { indicator } from 'example-agentscape-indicator';

// Load the packed Core only after taking control of host side effects.
const touched = [];
for (const api of ['fetch', 'requestAnimationFrame', 'Worker']) {
  globalThis[api] = () => { touched.push(api); throw Error(api + ' is host-owned'); };
}
const { attach } = await import('agentscape3d');
const scene = new Scene(), mesh = new Mesh(new BufferGeometry(), new Material()), world = attach(scene);
scene.add(mesh);
for (const resource of [mesh.geometry, mesh.material]) resource.addEventListener('dispose', () => touched.push('dispose'));
const first = indicator(mesh, async () => 'green');
const off = world.use(first);
await first.ready;
assert.equal(await world.invoke('lamp', 'read'), 'green');
assert.equal(world.hasCapability('indicator.read'), true);
assert.equal(off(), true); assert.equal(off(), false);
assert.equal(world.inspect('lamp'), null);
let resume;
const second = indicator(mesh, () => new Promise(r => { resume = r; }));
world.use(second);
world.dispose(); resume('late');
await assert.rejects(second.ready, { name: 'AbortError' });
assert.equal(mesh.parent, scene);
assert.deepEqual(touched, []);
