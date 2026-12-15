// Partition benefit measurement: activation query cost at entity scale,
// grid partition vs linear scan, same focus movement pattern.
import { WorldPartition } from '../../modules/world/runtime/spatial/WorldPartition.js';
import { seededRng } from '../../modules/generation/pcg/ConstraintPlacer.js';

const rng = seededRng(42);
for (const count of [500, 2000, 8000]) {
  const partition = new WorldPartition({ cellSize: 16 });
  const positions = [];
  for (let i = 0; i < count; i++) {
    const p = [(rng() - 0.5) * 400, 0, (rng() - 0.5) * 400];
    positions.push(p);
    partition.upsert('e' + i, p);
  }
  const steps = 600, radius = 60;
  let start = performance.now(), activeTotal = 0;
  for (let s = 0; s < steps; s++) {
    const focus = [Math.sin(s / 50) * 100, 0, Math.cos(s / 50) * 100];
    activeTotal += partition.updateActivation(focus, radius).active.length;
  }
  const gridMs = performance.now() - start;
  start = performance.now();
  let linearActive = 0;
  for (let s = 0; s < steps; s++) {
    const focus = [Math.sin(s / 50) * 100, 0, Math.cos(s / 50) * 100];
    for (const p of positions)
      if (Math.hypot(p[0] - focus[0], p[2] - focus[2]) <= radius) linearActive++;
  }
  const linearMs = performance.now() - start;
  console.log(JSON.stringify({ entities: count, steps, radius,
    avgActive: Math.round(activeTotal / steps),
    gridMsPerStep: Number((gridMs / steps).toFixed(3)),
    linearMsPerStep: Number((linearMs / steps).toFixed(3)),
    speedup: Number((linearMs / gridMs).toFixed(1)) }));
}
