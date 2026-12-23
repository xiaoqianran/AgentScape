// Public native SDK only, no renderer calls, simulated dynamics, external assets or network.
import assert from 'node:assert/strict';
import { cpus, totalmem } from 'node:os';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import * as THREE from 'three';
import { attach } from '../../sdk/engine/src/index.ts';

const sizes = (process.env.NATIVE_SIZES || '1000,10000').split(',').map(Number);
const rounds = Number(process.env.NATIVE_ROUNDS || 3), queries = Number(process.env.NATIVE_QUERIES || 200);
assert(sizes.length && sizes.every(n => Number.isSafeInteger(n) && n >= 1000 && n <= 10000));
assert(Number.isSafeInteger(rounds) && rounds >= 1 && rounds <= 10);
assert(Number.isSafeInteger(queries) && queries >= 100 && queries <= 1000);
const elapsed = fn => { const t = performance.now(); fn(); return performance.now() - t; };
const stats = times => {
  const sorted = [...times].sort((a,b) => a-b);
  const percentile = p => sorted[Math.ceil(sorted.length * p) - 1];
  return { n: sorted.length, p50Ms: percentile(.5), p95Ms: percentile(.95), maxMs: sorted.at(-1) };
};
const sample = fn => {
  for (let i = 0; i < 25; i++) fn(i);
  return stats(Array.from({ length: queries }, (_,i) => elapsed(() => fn(i))));
};
const memory = () => {
  globalThis.gc?.();
  const { heapUsed, rss, external } = process.memoryUsage();
  return { heapUsed, rss, external };
};
const id = i => 'item-' + i;
const tag = i => i % 10 === 0 ? 'featured' : 'ordinary';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const report = { git: git('rev-parse','HEAD'), dirty: Boolean(git('status','--porcelain')),
  cpu: cpus()[0].model, logicalCores: cpus().length, ramBytes: totalmem(), node:process.version,
  threeRevision: THREE.REVISION, gcExposed: Boolean(globalThis.gc), rounds, queries,
  fixture: 'native Scene, Group objects under one parent; tags, no renderer/physics body, no mesh/asset', rows: [] };

for (const size of sizes) for (let round = 1; round <= rounds; round++) {
  const before = memory(), scene = new THREE.Scene(), parent = new THREE.Group();
  scene.add(parent);
  let engine = await attach(scene, { camera: new THREE.PerspectiveCamera(),
    renderer: { render() { throw new Error('Host owns rendering'); }, extensions: { has: () => false } } });
  const objects = [], handles = [], row = {size, round, before};
  try {
    // Host objects and IDs are deterministic; distinguish allocation from SDK binding.
    row.allocateMs = elapsed(() => {
      for (let i = 0; i < size; i++) {
        const group = new THREE.Group();
        group.position.set(i % 100, 0, Math.floor(i / 100));
        parent.add(group);
        objects.push(group);
      }
    });
    row.registerMs = elapsed(() => {
      for (let i = 0; i < size; i++) handles.push(engine.register(objects[i], { id: id(i), tags: [tag(i)] }));
    });
    assert.equal(engine.find().length,size);
    assert(objects.every((object,i) => engine.get(id(i)) === object));
    row.loaded = memory();
    const index = i => (i * 8191) % size;
    const pos = i => [i % 100, 0, Math.floor(i / 100)];
    row.get = sample(i => { const j = index(i); assert.equal(engine.get(id(j)),objects[j]); });
    row.within = sample(i => { const j = index(i); assert(engine.within(pos(j),.25).includes(objects[j])); });
    row.nearest = sample(i => { const j = index(i); assert.equal(engine.nearest(pos(j)),objects[j]); });
    row.filter = sample(() => { assert.equal(engine.find({tag:'featured'}).length,Math.ceil(size/10)); });
    // Direct native changes, no notification/refresh hook, no event dispatch.
    row.update1000Ms = elapsed(() => {
      for (let i = 0; i < 1000; i++) objects[i].position.y = 20;
    });
    assert.equal(engine.nearest([0,20,0]),objects[0]);
    parent.position.x = 200;
    parent.rotation.y = Math.PI;
    const moved = objects[0].getWorldPosition(new THREE.Vector3()).toArray();
    assert.deepEqual(engine.within(moved,.25,{tag:'featured'}),[objects[0]]);
    assert.equal(engine.nearest(moved),objects[0]);
    row.unregisterMs = elapsed(() => {
      for (let i = 0; i < size; i++) assert(handles[i].remove());
    });
    assert.equal(engine.find().length,0);
    assert(objects.every((object,i) => engine.get(id(i)) === null && object.parent === parent));
    row.rebuildMs = elapsed(() => {
      for (let i = 0; i < size; i++) engine.register(objects[i],{id:id(i), tags:[tag(i)]});
    });
    assert.equal(handles[0].remove(),false);
    assert.equal(engine.get(id(0)),objects[0]);
    assert.equal(engine.find().length,size);
    row.disposeMs = elapsed(() => engine.dispose());
    assert.equal(parent.children.length,size); // SDK borrows, never destroys host objects.
    assert.equal(engine.find().length,0);
    assert.equal(engine.get(id(0)),null);
  } finally {
    engine.dispose();
    engine = null;
    handles.length = objects.length = 0;
    parent.clear();
    scene.clear();
  }
  row.after = memory();
  row.targets = { registeredCount: size, idP95Below1Ms: row.get.p95Ms < 1,
    withinP95Below10Ms: row.within.p95Ms < 10, nearestP95Below10Ms: row.nearest.p95Ms < 10,
    direct1000Below100Ms: row.update1000Ms < 100 };
  report.rows.push(row);
  console.log('ROW '+JSON.stringify(row));
}
console.log('REPORT '+JSON.stringify(report));
