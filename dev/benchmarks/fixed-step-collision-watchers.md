# Fixed-step collision event membership (not a global 100× claim)

Production parent: `2e74a479a3b2c9bd858e833dd431cbc486540223`. Candidate production commit: `38c1ba767958424b12d05443fdfa2ead73cb8985`. PhysicsSystem blobs: `15d3b586906f64806f1444664664ba012684938d` → `fd031ad4e07300965e072e9553367ce1ca113f47`. Same Linux cloud host, Intel Xeon Platinum 8573C, Node 24.24.0 and dependency lockfile. This is not a PC2 hardware measurement.

## Why change this part instead of caching actors

The parallel depot's 1,024 native components are not 1,024 ObjectStore records: only the two managed actors live in ObjectStore; there are 1,028 real colliders. The motion system scans the small managed store for agents and held items, while PhysicsSystem used to spread *every collider* into an array and filter it every fixed tick.

Cache only that ordered filter result, **not** contact pairs, object identities, poses or scene queries. The authoritative collider map is internal. Clear the snapshot on add/unregister, sensor/filter update, reset and dispose. Each tick still queries actual sensors/contacts and computes ordered entered/exited or started/ended events. As before, no watched colliders clears previous pairs without manufacturing an exit event. Event delivery does not depend on outside listeners.

We did not cache actor type, active state or carried-item state. They have different lifetimes: active changes in place; restoration or initial state can assign heldBy before rebuildHeldOwnership; a caller can replace a record under an old ID. A cached role/owner index would require stronger writer-side contracts. An alternative direct Map.forEach traversal preserved semantics, but on 1,016 additional **managed dormant** tables the scan went from 30.87 to 26.70 µs and whole step from 0.239 to 0.248 ms (medians of three processes each). Rejected; ObjectStore and LocomotionSystem remain unchanged. No actor membership registry, query cache or public method was added.

## Physical pickup, instrumented fixed-step profile

Fresh scene and actual Rapier/Studio bridge role pickup each run; shelves physically present but off the route. Six sequential processes, A B B A A B, each runs 8/128/1,024 component scenes. Table: median of three per-process medians; whole job includes dispatch, actual motion, pickup and verified result, excludes setup/network. Frame median is the fixed-step call; event median is its included collision subphase. Instrumentation wraps the same three methods on both builds. Same active locomotion index calls (171), per-size frame count, held item and final actor position on every run. No 4,096 result: that workload exceeded the pre-existing 1,024-body native snapshot limit on the baseline; no limits changed.

| Native components | Frames | Event P50 µs, before → after | Whole step P50 ms | Whole verified job ms |
| ---: | ---: | ---: | ---: | ---: |
| 8 | 181 | 5.61 → 0.80 | 0.260 → 0.143 | 234.4 → 238.4 |
| 128 | 289 | 13.71 → 0.90 | 0.275 → 0.178 | 195.5 → 153.7 |
| 1,024 | 301 | **57.87 → 3.08** | **0.717 → 0.668** | **592.7 → 611.2** |

At 1,024 this is **18.8× for the event phase**, approximately **1.07× for the median whole step**, not 18.8× for the whole job. Whole-step P95 2.014 → 1.395 ms. The slow whole-job median above is retained, not omitted.

## Holdout, complete role task without timing hooks

8 fresh Node processes (4 per variant, pairs AB BA BA AB) first produced mixed whole-job medians: 512 components **520.3 → 570.9 ms**; 896 **662.4 → 724.4 ms**; 1,024 **586.0 → 549.8 ms**. Process startup itself is outside the timed interval; JIT/GC and scene activation still influence the cold-process result. Not evidence of a general latency improvement.

Then run two independent Node processes with opposite trial order, **both builds warmed** in each process, one isolated byte-identical Rapier module/WASM instance per build, and a fresh scene each time. Each size had eight A/B pairs (48 completed tasks in total). No profiling wrappers. Both builds succeeded with identical verification/target, position and step counts by size; assertion checks native holding. At 1,024 this remained 301 fixed steps, i.e. no shortcut or skipped physics ticks.

| Native components | Steps | Warm whole-job median ms, before → after | Pairs faster |
| ---: | ---: | ---: | ---: |
| 512 | 289 | 273.0 → 262.8 | 7/8 |
| 896 | 289 | 459.7 → 423.4 | 6/8 |
| 1,024 | 301 | 554.9 → 505.0 | 6/8 |

This supports **lower collision-event work and modest warmed gains for this workload**; it does not establish lower cold latency or a platform-wide speedup. Raw per-run values and ordering are in [the measurements](./fixed-step-collision-watchers.csv).

## Reproduce

Install the pinned dependencies in separate baseline/candidate worktrees. From the candidate worktree:

```sh
BENCH_ROOT="$BASE" BENCH_COUNTS=8,128,1024 node dev/benchmarks/actor-target-visibility.mjs --action-only --frame-profile
BENCH_ROOT="$CANDIDATE" BENCH_COUNTS=8,128,1024 node dev/benchmarks/actor-target-visibility.mjs --action-only --frame-profile
# Add --store-props to replace additional native shelves with managed dormant tables.
BENCH_BEFORE="$BASE" BENCH_AFTER="$CANDIDATE" node dev/benchmarks/paired-role-pickup.mjs
BENCH_BEFORE="$BASE" BENCH_AFTER="$CANDIDATE" node dev/benchmarks/paired-role-pickup.mjs --reverse
```

Ancillary shared-Rapier sensitivity check (not the final isolated comparison) yielded warmed whole-job 278.3 → 290.4, 471.1 → 438.4 and 537.4 → 508.7 ms at the same sizes. Do not mix those samples into the table.

## Functional gates

Linux: 956/956 World and end-to-end tests in 190 files (the repo's standard world command excludes the generated-cup case); architecture checks, three TypeScript configurations, production build, and 4/4 Chromium 158 browser tests. New Rapier and Jolt tests cover unchanged stable frames, enable/disable, event read/clear, filter changes, same-ID remove/recreate and reset. The role HTTP tests exercised distinct simultaneous tasks, reservations and cancellation (8/8 depot acceptance, 155 overlapping movement ticks, min distance 2.577 m; cancelled actor moved 0 m, other actor 0.953 m). Independent archive-search and role-handoff scenes passed. These are actual local results; hosted PR CI is separate.
