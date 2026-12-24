// Copy alongside package.json in a clean tarball consumer; do not resolve from the checkout.
import assert from 'node:assert/strict';
import { createHeadlessWorld } from 'agentscape3d-runtime';

const profile = process.argv[2] || 'transform';
const navigation = process.argv.includes('--recast');
const physicsFactory = profile === 'rapier' ? (await import('agentscape3d-runtime/rapier')).createRapierPhysics
  : profile === 'jolt' ? (await import('agentscape3d-runtime/jolt')).createJoltPhysics : undefined;
const navigationBackendFactory = navigation ? (await import('agentscape3d-runtime/recast')).createRecastNavigation : undefined;
const w = createHeadlessWorld({ physicsFactory, navigationBackendFactory });
try {
  await w.init();
  assert.equal(w.rendering, null);
  assert.equal(w.physics.profile().identity, profile);
  assert.equal(w.physics.profile().solverEnabled, profile !== 'transform');
  assert.equal(await w.mutate('add cup', () => w.commands.spawn('cup', { id:'cup-1', position:[0,2,0] })), 'cup-1');
  assert.equal(w.revision, 1);
  assert.equal(w.snapshot().objects[0].id, 'cup-1');
  await w.history.undo();
  assert.deepEqual(w.snapshot().objects, []);
  await w.history.redo();
  assert.equal(w.snapshot().objects[0].id, 'cup-1');
  const pos = () => w.snapshot().objects[0].transform.position;
  for (let i=0; i<120; i++) assert.equal(w.simulation.step().tick, i+1);
  const y = pos()[1];
  if (profile === 'transform') assert.equal(y, 2);
  else assert.ok(y > -0.05 && y < 0.05, 'rigid cup should rest on the floor, got y='+y);
  const route = await w.navigation.findPath([-2,0,0],[2,0,0]);
  assert.equal(route.reachable, navigation);
  if (!navigation) assert.equal(route.reason,'NAVIGATION_PROVIDER_REQUIRED');
  assert.equal(w.assetModule.hasAsset('cabinet'), false, 'no unbundled GLB catalog entries');
  console.log(JSON.stringify({ profile, solver:w.physics.profile().solverEnabled, ticks:w.simulation.tick, cupY:y, route:route.reachable || route.reason }));
} finally { w.dispose(); w.dispose(); }
assert.equal(w.simulation.step().skipped, true);
assert.equal(w.store.list().length, 0);

if (profile === 'transform') {
  const { exerciseExtensionSnapshots } = await import('./extension-roundtrip.mjs');
  await exerciseExtensionSnapshots(createHeadlessWorld);
  console.log('Installed extension snapshot roundtrip passed');
}
