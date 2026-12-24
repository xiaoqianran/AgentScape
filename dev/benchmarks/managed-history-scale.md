# Managed history retention: 100 and 300 physical objects

Decision: **retain the current runtime**. The experimental JSON-only packing
candidate cuts retained heap, but increases public edit latency and changes
the implementation of internal snapshot access. Do not ship it by default.

Baseline ba14da4a728b95a7ee1074153c2a3c9a2ca67cc9. This is a separate
workload from the earlier [semantic inventory test](transform-history-public.md).
Here all 100 or 300 objects are actual managed physical cup assets, registered
in the world store and physics entries. No native roots or synthetic inventory
are counted. The host is headless and no cloud model, GPU or renderer is used.

## Method

Use the public Scene API to add objects in batches of at most 32. Clear the
building history and force GC twice. Perform alternating real pose edits on
one managed body, record heap at fixed edit counts, and verify the 100-command
default retention limit. Inject a failure after the transform actually writes.
Verify full scene and portable physics checkpoint hashes, history depth, and
the six successive public undo/redo pairs. The history clear measurement is
after those restores; it is not a controlled leak test because history restore
may recreate managed objects. It is not an exact solver-internals checkpoint.
Object identity across full restoration is not preserved in this fixture;
we do not replace this contract with sparse pose reconstruction.

The [harness](managed-history-scale.mjs) bounds count, edits, wall time, RSS and
available RAM. Windows PC2, i5-12400F, Node v24.24.0. Concurrent research may
contribute timing noise; heap was forced-GC sampled. Numbers below are
median of measured edit latencies including initial warmup effects; undo/redo
each have six measurements per process. Separate processes are used; no
isolated CPU timing, GPU frame time or 10,000-body claim.

## Memory and timing

|Objects / retained commands|Variant|Before edits MiB|Filled MiB|Edit p50 ms|Undo p50 ms|Redo p50 ms|
|---|---|---:|---:|---:|---:|---:|
|100 / 30|A|37.35|45.22|1.63|23.10|15.96|
|100 / 30|B|37.39|39.76|2.82|23.08|18.58|
|300 / 100|A1|41.26|119.79|3.91|49.73|46.56|
|300 / 100|A2|41.26|119.80|3.94|47.85|47.81|
|300 / 100|B1|41.29|65.09|6.65|51.60|45.24|
|300 / 100|B2|41.29|65.09|6.79|53.74|61.12|

A keeps full structured clones. B is the corrected
[rejected patch](managed-history-scale.rejected.patch): it only tries compacting
the already-detached fields into JSON strings, with an accessor that returns
decoded data, rejecting non-plain objects, non-finite numbers, negative zero,
undefined, sparse or extended arrays, cycles and repeated references. External
commands and generic CommandHistory's default remain unchanged. This is an
experiment, not an assertion of every extension's compatibility. Public undo
still reconstructs a whole world and may not preserve object identity.

The 300-body case adds 78.54 MiB in A and 23.80 MiB in B (~70% less incremental
heap). The logical history JSON byte size is identical at 25,239,401 bytes;
both reach the 100-entry cap and plateau through edit 110. Yet the two B
processes consistently cost ~71% more at the public edit entry point. Undo and
redo measurements are noisy, so there is no demonstrated speed improvement.
The experimental first version accidentally retained its visited object set via
a closure shared with the accessor, yielding 167.46 MiB filled heap; a factory
with a separate lexical scope corrected that. The raw initial result is kept
for reproducibility but excluded from the corrected B comparison. This is a
concrete example of why data-compression microbenchmarks alone are misleading.

The hash proof agrees across variants and both 300-body repeats:
- 100: cbdd68aee0947ca489f34102ce0526e2d37365b51289296c0990ec1185722a6c
- 300: b3ffb91b9c9593f761b4afb11091ca72b53ae6db28bffc02bd8debd80034b41e

Raw measured rows: [JSON](managed-history-scale.results.json). Baseline after
restoring source passed CommandHistory ownership/retry, Scene API batch rollback,
and authenticated HTTP atomic pose rollback: 18/18 tests in 3 files.
The experimental candidate itself has not passed an exhaustive compatibility
suite. Retain the current history authority, copy isolation and limits rather
than weaken semantics to save memory. Next investigate immutable snapshots
or a deliberately optional memory-optimized policy only when a workload
actually requires it, and profile full restore recreation separately.

## Reproduce

In a separate clean worktree at the baseline, with locked dependencies:

```powershell
node --expose-gc dev/benchmarks/managed-history-scale.mjs 100 30
node --expose-gc dev/benchmarks/managed-history-scale.mjs 300 110
node node_modules/vitest/vitest.mjs run tests/world/command-history.test.js tests/integration/scene-batched-edits.test.js tests/mcp/scene-transform-transaction.test.js --maxWorkers=2
```

For experimental B, apply the rejected patch with git apply --unidiff-zero **only to an independent disposable
candidate checkout**. The patch is preserved solely as evidence, not runtime code.
Repeat the two commands in fresh processes and compare exact proof hashes and
heap/latency distributions.

Structural sharing was also considered. Current history retains generic structured clone values and exposes internal stack entries to SceneJobController/tests; share-by-reference would create new cross-command alias paths. Versions cannot stand in for snapshots because physics ticks, native host transform edits and environment changes are not all mediated by one scene edit. A safe future design must make packed/shared backing private while preserving command identity, clone on external access, and compare every candidate record including non-JSON values. This experiment does not justify adding that second storage authority without a representative scale requirement.
