# AgentScape framework research — 2026-12-24

## Scope and decisions

Baseline `c1bd1137c57301f1caa1d9ce1de6cbb4eeab6576`, after prototype-preserving cleanup and canal maintenance race fix. Five independent worktrees each audited the actual developer or runtime entry point. Preserve all product features, original prototype, existing ownership boundaries, native Three.js host and public SDK compatibility. No paid GPU or external model.

| Domain | Main finding and change |
| --- | --- |
| Native / managed objects | Query the existing registry consistently, including directly bound native objects and mounted low-level entities for all scope. Reject foreign/detached parents before moving or registering objects. Stop pose/animation writes to a borrowed actor visual outside the legal host; don't dispose or reparent external resources. Restore syncing when it returns. Resolve capability IDs once. Preserve native/managed scope and separate model history/lifecycle ownership. |
| Physical backends | Rapier now respects independent linear and angular motion-clear flags; normalized world-space ray range on both backends; finite geometry validation with failed collider-batch rollback. Jolt still rejects unsupported trimesh and reports geometric rather than solver contact. 240-step actual WASM falling-body results unchanged from baseline (Rapier y=0.499931m, Jolt y=0.480000m), not parity of all physics or deterministic cross-backend replay. |
| GLB / spatial | Release per-instance BVH bindings before shared asset lease release, preserve sibling instance and host-owned geometry. Correct skinned mesh world bounds, including attached bind inverse, independent clone, external skeleton and pose changes. No geometry simplification. |
| CLI/MCP | Add credential-free `mcp --help`, `--port 0`, `--root`, `--data-root` with env fallback; safe startup errors. Optional `task wait --require-verified` avoids treating a successful status read as physical success while preserving default behavior. Independently clean-installed local 1.0.1 npm tarballs and Python wheel, ran real HTTP MCP, world mutations, error receipts, cross-owner rejection, save/restore, and two simultaneous server instances with separate storage twice. This does not publish a new registry package. |
| Observatory | Isolate obsolete Lab import errors and in-flight tool results from newer scene/tool selection. Preserve attributed response history and current viewport ownership. Do not merge writable Studio inspector with read-only Observatory diagnostics just to reduce code. Actual browser red/green. |

## Measured CPU scale

Full methodology, raw rows, CPU profile and reproduction: [GLB world scale](../../dev/benchmarks/glb-world-scale.md), [raw results](../../dev/benchmarks/glb-world-scale.results.json). No rendered FPS measured.

- Old skinned robot AABB width at X=0/5/50/100 was 45/213/1928/3833 m; corrected width 1.2193 m at all translations. Before, fixed 4m grid filled 576–46,080 cells for the object, causing false broadphase work. Actual skinned vertices contained; conservative world AABBs preserved.
- Identical 50-root mixed fixture, repeated same-PC before/after, two samples per path: one operation per batch 4393.52/4136.43 → 111.74/115.42 ms; up to 32 operations per batch 594.65/658.64 → 90.70/85.09 ms; GC heap ~98.7–103.6 → 44.4–44.5 MiB. These are observed short-run values, not guaranteed causal speedup ratios; other PC2 tasks may affect timing.
- 100 mixed roots (50 native, 50 managed, 10 native dynamic, 10 managed articulated, 540 meshes/1720 nodes/66660 triangle instances/80 skinned meshes), old batch32 5859.7 ms and 427.7 MiB GC heap → corrected 146.37 ms, 49.9 MiB. Root reran on the integrated tree with **137.1082 ms build, 49.9415 MiB GC heap, 178.332 MiB RSS, fixed-step P95 2.5714 ms, 1,000 matched query identities/order, BVH count 0 → 0 and asset references/resources 0 on close**. Raw integrated data is in [framework-research-integrated-glb.json](framework-research-integrated-glb.json).
- Independent 3,000 native GLB roots / 61,500 nodes / 18,750 meshes / ~2.48M triangle instance topology, 437 ms build, ~378 MiB RSS. 200 live nearest+within queries ~146.7 ms, explicit fresh PointSnapshot + query ~2.98 ms for that sampled membership and point-in-time. Not a live automatically maintained index, not ten thousand dynamic rigid bodies, not rendered triangles, not GPU FPS.

Follow-up priority: budget/fallback for legitimate giant AABBs and exact predicate candidate union; separately profile full history snapshots at larger managed cardinality; quality/dirty-state-aware skinned pose refresh without stale bounds; independently measure GPU render and animated massive worlds when authorized. Keep one operation protocol and thin adapters.

## Integration acceptance

Source footprint from `dev/source-footprint.mjs`: 115,702 → 115,864 nonempty tracked product source lines (+162, +0.14%); additions protect validated boundaries rather than removing capabilities to satisfy line count. Tests/docs/dev benchmark excluded from this metric.

Integrated offline full Vitest invocation exited 0 (excluded two live-provider tests); three TypeScript checks, architecture/asset validation, actual world viability, production build, sdk:verify and SDK boundaries all exited 0. Integrated production-preview Chromium 28/28, including Observatory recent races, native scene/GLB, paired live MCP, canal, and product. Standalone domain tests and actual package checks additionally passed. Full remote CI remains the merge gate; no production GPU throughput claim.
