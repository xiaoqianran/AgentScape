// CPU only. Repository GLB bytes are read once; GLTFLoader parses each asset independently.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import { performance } from 'node:perf_hooks';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Scene } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { attach } from '../../sdk/typescript/src/core.js';
import { RapierPhysicsBackend } from '../../modules/physics/RapierPhysicsBackend.js';

const profile = process.argv[2] ?? 'mixed', count = Number(process.argv[3] ?? 10000);
assert(['mixed', 'dense'].includes(profile) && Number.isSafeInteger(count) && count >= 4 && count <= 10000,
  'Usage: node dev/benchmarks/mixed-world.mjs [mixed|dense] [4..10000]');
const data = await readFile(new URL('../../public/assets/cabinet.glb', import.meta.url));
const bytes = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
const loader = new GLTFLoader(), backend = await new RapierPhysicsBackend().init(), physics = backend.createWorld();
const scene = new Scene(), world = attach(scene), box = new BoxGeometry(), material = new MeshBasicMaterial();
const objects = [], bodies = [], geometries = new Set([box]), materials = new Set([material]);
const row = { profile, count, node: process.version, cpu: cpus()[0].model, assetBytes: data.length,
  assetSha256: createHash('sha256').update(data).digest('hex'), glbParses: 0, primitiveMeshes: 0, emptyGroups: 0,
  steps: 90, dt: 1 / 60, warmupSteps: 5 };
const timed = fn => { const t = performance.now(); fn(); return performance.now() - t; };
const percentile = (xs, p) => xs.toSorted((a,b) => a-b)[Math.ceil(xs.length * p) - 1];
const stats = xs => ({p50Ms:percentile(xs,.5),p95Ms:percentile(xs,.95),maxMs:Math.max(...xs)});
try {
  const started = performance.now();
  for (let i = 0; i < count; i++) {
    let object;
    if (profile === 'dense' || i % 4 === 0) {
      object = (await loader.parseAsync(bytes, '')).scene;
      assert(object.getObjectByName('Door')?.isMesh);
      object.traverse(node => { if (node.isMesh) { geometries.add(node.geometry); materials.add(node.material); } });
      row.glbParses++;
    } else if (i % 4 === 1) { object = new Group(); row.emptyGroups++; }
    else { object = new Mesh(box, material); row.primitiveMeshes++; }
    object.position.set((i % 100) * 3, 1.5, Math.floor(i / 100) * 3);
    scene.add(object);
    objects.push(object);
  }
  row.hostBuildAndParseMs = performance.now() - started;
  row.registerMs = timed(() => objects.forEach((o,i) => world.register(o, {id:'item-'+i})));
  row.lookup = stats(Array.from({length:200},(_,k) => {
    const i = k * 8191 % count;
    return timed(() => assert.equal(world.getObject('item-'+i),objects[i]));
  }));
  const floor = backend.createBody(physics,{type:'fixed',position:[150,-.5,150]});
  backend.createColliders(physics,floor,[{shape:'box',halfExtents:[160,.5,160]}]);
  row.createBodiesMs = timed(() => {
    for (let i = 0; i < count; i += profile === 'dense' ? 1 : 4) {
      const body = backend.createBody(physics,{type:'dynamic',position:objects[i].position.toArray(),canSleep:false});
      backend.createColliders(physics,body,[{shape:'box',halfExtents:[.5,.5,.5]}],{mass:1});
      bodies.push([body,objects[i]]);
    }
  });
  row.dynamicBodies = bodies.length;
  assert.equal(physics.bodies.len(),bodies.length+1);
  assert.equal(physics.colliders.len(),bodies.length+1);
  for (let i = 0; i < row.warmupSteps; i++) backend.step(physics,row.dt);
  const stepTimes=[], syncTimes=[];
  for (let i = 0; i < row.steps; i++) {
    stepTimes.push(timed(() => backend.step(physics,row.dt)));
    syncTimes.push(timed(() => {
      for (const [body,object] of bodies) {
        object.position.copy(body.translation());
        object.quaternion.copy(body.rotation());
      }
    }));
  }
  row.physicsStep=stats(stepTimes); row.copyPoses=stats(syncTimes);
  assert(bodies.every(([,o]) => o.position.y > .4 && o.position.y < .6),'all boxes must settle on floor');
  row.sampledRssMiB=process.memoryUsage().rss / 1048576;
  console.log(JSON.stringify(row));
} finally {
  world.dispose(); backend.dispose(physics); scene.clear();
  for (const g of geometries) g.dispose();
  for (const m of materials) m.dispose();
}
