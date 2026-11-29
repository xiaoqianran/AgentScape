# Deterministic simulation test timing

The full regression reported a 5-second Vitest timeout in the north layout of
autonomous-scene-tasks. The same assertion passed in the preceding run.
This is evidence of a timing-sensitive test, not proof of a simulation defect.

Manual stepping already advances a fixed simulation timestep. Replace the
periodic zero-delay timer with node:timers/promises setImmediate, preserving
the existing event-loop yield cadence and microtask checkpoints. Retain real
timer waits in tests that explicitly depend on wall time. The two autonomous
task suites share pumpScene, with their original 15000/22000 step budgets.
Exhausting a budget fails with elapsed time and step count. Only the complex
two-layout autonomous tidy task adopts the existing 30-second timeout pattern;
ordinary tests retain Vitest's default timeout. Production job timeouts,
physics timesteps, model limits, and assertions are unchanged.

Verification to run separately:
- node node_modules/vitest/vitest.mjs run tests/core/pump-scene.test.js tests/integration/autonomous-scene-tasks.test.js tests/integration/native-autonomous-tasks.test.js
- Repeat the two-layout autonomous test at normal full-suite concurrency.
- Run the eight other changed integration test files, then npm test.
- Compare per-file durations against D:/temp/catalog-qa-final.log where available.
- Confirm that a stalled promise exhausts its step budget and that real timer,
  cancellation, physical verification and state recovery tests still pass.
No performance gain is claimed until measured.
