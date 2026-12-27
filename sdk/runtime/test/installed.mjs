// Copy alongside package.json in a clean tarball consumer; do not resolve from the checkout.
import assert from 'node:assert/strict';
import { assertNoThreeImports, assertRestoredObjects } from './forbid-three.mjs';
const runtime=process.env.AGENTSCAPE_VERIFY_ENGINE==='1'?'agentscape3d-engine/headless':'agentscape3d-runtime';
const { createHeadlessWorld }=await import(runtime);

const profile = process.argv[2] || 'transform';
const navigation = process.argv.includes('--recast');
const physicsFactory = profile === 'rapier' ? (await import(runtime+'/rapier')).createRapierPhysics
  : profile === 'jolt' ? (await import(runtime+'/jolt')).createJoltPhysics : undefined;
const navigationBackendFactory = navigation ? (await import(runtime+'/recast')).createRecastNavigation : undefined;
let captures=0;
const centerIndexFactory = centers => {
  captures++;
  return (origin,radius) => centers.flatMap(([x],i)=>Math.abs(x-origin[0])<=radius ? [i]:[]);
};
const w = createHeadlessWorld({ physicsFactory, navigationBackendFactory, centerIndexFactory });
try {
  await w.init();
  assert.equal(w.rendering, null);
  assert.equal(w.physics.profile().identity, profile);
  assert.equal(w.physics.profile().solverEnabled, profile !== 'transform');
  assert.equal(await w.mutate('add cup', () => w.commands.spawn('cup', { id:'cup-1', position:[0,2,0] })), 'cup-1');
  assert.equal(w.revision, 1);
  assert.deepEqual(w.queries.getObjectInfo('cup-1').rotation,[0,0,0]);
  assert.deepEqual(w.queries.getObjectInfo('cup-1').position,[0,2,0]);
  assert.equal(w.snapshot().objects[0].id, 'cup-1');
  await w.history.undo();
  assert.deepEqual(w.snapshot().objects, []);
  await w.history.redo();
  assert.equal(w.snapshot().objects[0].id, 'cup-1');
  const atSpawn=w.spatial.captureCenterQuery();
  assert.ok(captures>0);
  const origin=atSpawn.getBounds('cup-1').center;
  assert.deepEqual(atSpawn.within(origin,0,{rounded:true}).map(x=>x.id),['cup-1']);
  atSpawn.getBounds('cup-1').center[0]+=100;
  atSpawn.within(origin,0,{rounded:true})[0].bounds.center[2]+=100;
  assert.deepEqual(atSpawn.within(origin,0,{rounded:true}).map(x=>x.id),['cup-1']);
  assert.deepEqual(atSpawn.within(origin,1,{excludeId:'cup-1'}),[]);
  const pos = () => w.snapshot().objects[0].transform.position;
  for (let i=0; i<120; i++) assert.equal(w.simulation.step().tick, i+1);
  const y = pos()[1];
  if (profile === 'transform') assert.equal(y, 2);
  else assert.ok(y > -0.05 && y < 0.05, 'rigid cup should rest on the floor, got y='+y);
  const route = await w.navigation.findPath([-2,0,0],[2,0,0]);
  assert.equal(route.reachable, navigation);
  if (!navigation) assert.equal(route.reason,'NAVIGATION_PROVIDER_REQUIRED');
  if (profile !== 'transform') {
    const {backend,world}=w.physics, body=backend.createBody(world,{type:'fixed'});
    const triangle={shape:'trimesh',vertices:[0,0,0,1,0,0,0,0,1],indices:[0,1,2]};
    try {
      const add=()=>backend.createColliders(world,body,[triangle]);
      if (profile==='rapier') assert.equal(add().length,1);
      else { assert.throws(add,/unsupported collider shape: trimesh/i); assert.equal(backend.colliders(body).length,0); }
    } finally { backend.removeBody(world,body); }
  }
  assert.equal(w.assetModule.hasAsset('cabinet'), false, 'no unbundled GLB catalog entries');
  if(navigation&&profile!=='transform'){
    const reopened=createHeadlessWorld({physicsFactory,navigationBackendFactory});
    try {
      const snapshot=w.snapshot();
      await reopened.init();
      await reopened.restore(snapshot);
      assertRestoredObjects(reopened.snapshot().objects,snapshot.objects);
      assert.ok((await reopened.navigation.findPath([-2,0,0],[2,0,0])).reachable,'rebuilt route after reopening');
    } finally { reopened.dispose(); }
  }
  console.log(JSON.stringify({ profile, solver:w.physics.profile().solverEnabled, ticks:w.simulation.tick, cupY:y, route:route.reachable || route.reason }));
} finally { w.dispose(); w.dispose(); }
assert.equal(w.simulation.step().skipped, true);
assert.equal(w.store.list().length, 0);

if (profile === 'transform') {
  await import(runtime+'/storage');
  const { physicsForBackend }=await import(runtime+'/physics-host');
  assert.throws(()=>physicsForBackend({identity:'invalid'}),{code:'RUNTIME_PROVIDER_INVALID'});
  assert.throws(()=>createHeadlessWorld({physicsFactory:()=>({profile(){}})}),{code:'RUNTIME_PROVIDER_INVALID'});
  const invalid=createHeadlessWorld({navigationBackendFactory:()=>({profile(){}})});
  try { await assert.rejects(invalid.init(),{code:'RUNTIME_PROVIDER_INVALID'}); }
  finally { invalid.dispose(); }
  const { exerciseExtensionSnapshots } = await import('./extension-roundtrip.mjs');
  await exerciseExtensionSnapshots(createHeadlessWorld);
  console.log('Installed extension snapshot roundtrip passed');
}

assertNoThreeImports();
