# SceneGraph: edited object → current relations

**Decision:** do not switch the engine to an incident-edge index or an environment-key partition. Both accelerated one kind of repeated, low-level edit, but the actual public edit did not consistently benefit. This change ships a correctness guard, not a performance claim.

## Real workload and limits

The harness creates a real HeadlessWorldHost with default capacity, Three.js spatial snapshots and Rapier. It starts with the four-object workshop and then spawns 60 more physical cups/tables. The last case adds a generated environment inventory of 256 or 1,024 semantic instances to that same 64-object world. Those instances are **not** additional physical objects. This is not a rendering, network or FPS benchmark.

- Single edit uses WorldRuntime.applyObjectTransform, immediately followed by WorldObservation.relations for a bounded page. Batch uses three transforms followed by one read.
- First edit starts after rebuilding the whole graph outside the timed section. Public edit includes the actual Scene API apply command, history/validation and the first relation read. Warm reads, explicit full rebuilds, deactivate/reactivate, and remove/reinsert provide controls. No capacities or action checks were disabled.
- Six fresh, exclusive processes per semantic scale (base, candidate, candidate, base, base, candidate); CPU and Node version plus each process's median are in [results](scene-graph-local-repair.results.json). Page/edit groups use 11 post-warmup samples of 6 operations, lifecycle/public cases use 10 individual post-warmup samples. Below are medians of the three per-process medians; smaller is better. Sub-millisecond figures are noisy and not promises about deployed latency.

## Final rejected candidate: immutable semantic edges

Disjoint sets separated ordinary derived edges from imported facts whose endpoints are not managed objects. The latter would not be scanned by a keyed repair. This is *not* enabled in production. All six runs at each scale agreed on the recorded ordered relation/provenance digest, page digest and graph-update events.

| Semantic inventory + 64 physical objects | 256: base → candidate (ms) | 1,024: base → candidate (ms) |
|---|---:|---:|
| Warm page | 0.0172 → 0.0165 | 0.0220 → 0.0285 |
| One repeated move → page | 0.1407 → 0.0508 | 0.3835 → 0.2162 |
| Three moves → page | 0.2832 → 0.3341 | 0.5506 → 0.7169 |
| First edit after full rebuild → page | 0.2165 → 0.1842 | 0.5228 → 0.4131 |
| **Public edit → page** | **2.5449 → 2.9081** | **3.2201 → 3.8172** |
| Full rebuild → page | 1.3751 → 2.0930 | 7.2319 → 5.4426 |
| Remove → page → re-add → page | 4.4237 → 6.0592 | 9.4245 → 10.5670 |

Two earlier unshipped prototypes explain the decision. Avoiding duplicate grid bucket probes plus counts was mixed: rack single 0.146 → 0.249 ms and three moves 0.378 → 0.863 ms. A lazy managed endpoint index at 1,024 semantic instances improved repeated move 0.4250 → 0.0717 ms, but the first keyed repair cost 0.5640 → 0.6115 ms, full rebuild 3.4881 → 4.5697 ms and public edit 2.9579 → 3.2984 ms. The measured index held 44 managed buckets and 120 key references (not a heap measurement). Neither was retained.

## Reproduce (separate scratch checkouts)

Baseline commit: c12288f21f4b53fa9d099196580debbd40c83e59. From that commit install locked dependencies and run npm run libraries:build in two isolated trees. To reproduce the rejected candidate only, apply [the archived patch](fixtures/scene-graph-static-keys.patch) to one baseline tree; its SceneGraph blob is 2842ac7fcb2dc5773c4aa3739709dd71694de801. The patch is not imported or executed by the engine. Use the same harness from this PR for all runs:

~~~sh
SEMANTIC_INSTANCES=1024 BENCH_ROOT=/path/to/base node dev/benchmarks/scene-graph-local-repair.mjs
SEMANTIC_INSTANCES=1024 BENCH_ROOT=/path/to/patched-base node dev/benchmarks/scene-graph-local-repair.mjs
GROUPS_PER_CASE=2 SEMANTIC_INSTANCES=133 BENCH_ROOT=/path/to/tree node dev/benchmarks/scene-graph-local-repair.mjs --proof
~~~

Repeat the timing runs at 256; do not use proof-mode timings. For the held-out 133-instance proof, baseline, archived candidate and final correctness fix matched on all 24 scenario/mode rows, including hashes of *each intermediate* ordered graph plus page for warm/move/three-move/full, per-operation graph hashes for lifecycle controls, and event signatures. These are tested traces, not equivalence for every scene.

## Correctness fix that did ship in the PR

If an active object is inserted into the object store after the current relation grid was built, then invalidate(id) followed by update() used to enter partial repair and iterate a nonexistent cell set. Normal WorldRuntime.spawn already invalidates the graph correctly; this reproducer concerns lower-level store/graph composition and ID reuse. Require membership in the current grid before choosing the partial path. A miss takes the existing full rebuild once. Subsequent moves keep local repair. No public API, geometric rule, edge ordering or event policy was changed.

The regression compares the entire ordered graph, provenance and event sequence to explicit full invalidation, then checks that the next move no longer takes a full snapshot. Other cases cover geometry, catalog IDs overlapping ordinary object IDs, manual edges, removal/reactivation, resetting, authenticated HTTP and physical pickup/place.

## Follow-up static review: physics writeback → dirty object IDs

**Decision: retain full lazy invalidation.** This is a source review of
`WorldRuntime.stepSimulation`, `PhysicsSystem.writeback` and the existing
SceneGraph partial repair at baseline `82aa06e8`, not a measured experiment.
No candidate was executed or timed.

The existing physics return value says that at least one managed root or
articulated part moved above a small pose threshold (1e-10). It does not
identify every transformation that can affect graph geometry. Writeback
compares the solver pose to its previous pose, updates the previous pose
every tick, skips fixed roots with the solver enabled, and may skip
unchanged inactive sleeping bodies. Native or unrelated Three.js geometry
is not completely represented by those comparisons.

Graph invalidation is deliberately deferred until observation. The tick
first runs the environment, affordances, residency, NPCs and locomotion,
then physics; animation, thermal and interaction updates follow. The
graph's spatial snapshot uses `Box3.setFromObject`, so child transforms,
scale, parent transforms and visual geometry can matter even without a
reported rigid-body pose change.

A static counterexample to forwarding only physics-reported IDs is a
tick in which an environment hook resizes a managed fixed object's mesh
while another managed dynamic body moves. The current full invalidation
captures both objects at the next relation read; a repair limited to the
dynamic ID leaves the fixed object's cached bounds/surfaces stale. Tiny
pose changes in other bodies may also change a rounded relation or cross
a geometric boundary. Reporting exact instead of thresholded solver poses
would still not capture arbitrary child/scale/animation changes.

`SceneGraph.invalidate(id)` already accumulates multiple IDs; a missing,
inactive or unindexed dirty ID falls back to full repair. That does not
establish completeness of a reported physics change set. Additionally,
partial repair leaves unaffected rebuilt edges in Map insertion order;
full repair deletes and reinserts derived edges. The bounded relation
reader observes that order, so even equal edge sets are not sufficient to
justify replacing full repair everywhere.

Only revisit this direction if scene mutations have a unified authority
covering geometry, transforms, animation and parent-child lifecycle, and
if dirty generations can be observed exactly through all tick writers.
Any candidate then needs real before/after public step → bounded relations
traces, ordered edge/provenance and update-event equivalence, insertion,
removal, sleep/wake and articulated cases, and a measured benefit over
the current full path. Introducing a second mutable cache or a full-scene
scan just to discover changed IDs is not justified on the current design.
