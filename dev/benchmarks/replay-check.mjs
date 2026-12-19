// Bench replay check: run each reference task twice in separate processes and
// compare canonical hashes of the outcome (passed/score/checks) and the final
// world snapshot objects. This is an outcome-snapshot repeat check, not a full
// state replay and not proof of cross-backend/cross-platform determinism.
// Reports max position delta so near-determinism is visible even when hashing fails.
import { execFileSync } from 'node:child_process';
import { stateHash } from '../../modules/world/runtime/simulation/ReplayJournal.js';

const args = process.argv.slice(2);
const tasks = [];
let layouts = ['a', 'b'];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--layout') {
    layouts = (args[++i] || '').split(',').filter(Boolean);
    continue;
  }
  tasks.push(args[i]);
}
if (!tasks.length) tasks.push('AS-EMB-001', 'AS-EMB-002', 'AS-EMB-003');
if (!layouts.length) { console.error('BENCH_REPLAY_LAYOUT_REQUIRED'); process.exit(1); }
const run = (taskId, layout) => JSON.parse(execFileSync(process.execPath,
  ['dev/benchmarks/benchmark.mjs', '--reference', taskId, '--layout', layout],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 * 1024 * 1024 }));
const outcome = (r) => ({
  layout: r.layout, passed: r.passed, score: r.score,
  checks: r.checks.map(c => ({ id: c.id, verified: c.verified })),
  objects: [...r.snapshot.objects]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(o => ({ id: o.id, assetId: o.assetId, transform: o.transform }))
});
let allEqual = true;
const report = [];
for (const layout of layouts) {
  for (const taskId of tasks) {
    const a = run(taskId, layout), b = run(taskId, layout);
    const hashA = stateHash(outcome(a)), hashB = stateHash(outcome(b));
    let maxDelta = 0;
    const byId = new Map(b.snapshot.objects.map(o => [o.id, o]));
    for (const o of a.snapshot.objects) {
      const other = byId.get(o.id);
      if (!other) continue;
      o.transform.position.forEach((v, i) =>
        { maxDelta = Math.max(maxDelta, Math.abs(v - other.transform.position[i])); });
    }
    const equal = hashA === hashB;
    allEqual &&= equal && a.passed && b.passed;
    report.push({ layout, taskId, passed: [a.passed, b.passed], hashA, hashB, equal,
      maxPositionDelta: Number(maxDelta.toFixed(9)) });
  }
}
console.log(JSON.stringify({
  schema: 'agentscape.bench-replay-check',
  scope: 'outcome-snapshot-repeat-not-full-state-replay',
  runtime: {
    platform: process.platform,
    arch: process.arch,
    node: process.version
  },
  allEqual,
  report
}, null, 2));
if (!allEqual) process.exitCode = 1;
