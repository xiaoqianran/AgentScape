import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { createSession } from '../../application/createSession.js';
import { createBlankWorld } from '../../modules/world/content/blankWorld.js';

for (const count of [10_000, 100_000]) {
  const { world, scene } = createSession(null, {
    environmentFactory: createBlankWorld,
    partition: { focusId: 'prop-0', radius: 60 },
  });
  const ids = Array.from({ length: count }, (_, i) => 'prop-' + i);
  try {
    await world.init();
    await scene.addModel({ id: 'cup', asset: 'builtin://cup', position: [0, 2, 0] });
    const positions = ids.map((id, i) => {
      const position = new Vector3(i % 500 * 4, 0, Math.floor(i / 500) * 4);
      world.store.add(id, { object: { position }, state: {} });
      return position;
    });
    const samples = [];
    const tick = world.simulation.tick;
    for (let frame = 0; frame < 220; frame++) {
      const start = performance.now();
      for (let i = 0; i < 100; i++) positions[i].x += 2;
      scene.step();
      if (frame >= 20) samples.push(performance.now() - start);
      if (frame % 50 === 0 || frame === 219) {
        const expected = ids.filter((_, i) => Math.hypot(positions[i].x - positions[0].x, positions[i].z) <= 60);
        const cup = world.store.get('cup').object.position;
        if (Math.hypot(cup.x - positions[0].x, cup.z) <= 60) expected.push('cup');
        assert.deepEqual(world.partition.active, new Set(expected));
      }
    }
    assert.equal(world.simulation.tick, tick + 220);
    samples.sort((a, b) => a - b);
    console.log({ count, medianMs: samples[99], p95Ms: samples[189] });
  } finally {
    for (const id of ids) world.store.delete(id);
    scene.close();
    world.dispose();
  }
}
