import assert from 'node:assert/strict';
import { ObjectStore } from '../../modules/world/runtime/ObjectStore.js';
import { PartitionTracker } from '../../modules/world/runtime/spatial/PartitionTracker.js';
import { WorldPartition } from '../../modules/world/runtime/spatial/WorldPartition.js';

for (const count of [10_000, 100_000]) {
  const store = new ObjectStore();
  const grid = new WorldPartition();
  for (let id = 0; id < count; id++) {
    store.add(id, { object: { position: { x: id % 500 * 4, y: 0, z: Math.floor(id / 500) * 4 } } });
  }
  const start = performance.now();
  const tracker = new PartitionTracker(store, grid);
  tracker.flush();
  const buildMs = performance.now() - start;
  const samples = [];
  for (let frame = 0; frame < 220; frame++) {
    const center = [frame * 4, 0, 32];
    const before = performance.now();
    for (let id = 0; id < 100; id++) store.get(id).object.position.x += 2;
    tracker.flush();
    const { active } = grid.updateActivation(center, 60);
    if (frame >= 20) samples.push(performance.now() - before);
    if (frame % 50 === 0 || frame === 219) {
      const expected = [];
      for (const [id, { object: { position: p } }] of store.entries())
        if (Math.hypot(p.x - center[0], p.z - center[2]) <= 60) expected.push(id);
      assert.deepEqual(active, expected.sort());
    }
  }
  samples.sort((a,b) => a-b);
  console.log({ count, buildMs, medianMs: samples[99], p95Ms: samples[189] });
  tracker.dispose();
  assert.equal(grid.size, 0);
}
