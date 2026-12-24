# CPU world scale: actual GLBs and skinned spatial bounds (2026-12-24)

## Scope and reproduction

PC2 i5-12400F, 32 GiB RAM, Node 24.24.0, Three r187. The benchmark attaches the public Engine SDK to a native Scene with an intentionally unusable renderer, uses the real asset-admission and managed edit paths, and takes real fixed simulation steps. No GPU, external model, rendering, animation mixer playback, or network download. GLBs are repository-local:

- cabinet.glb: 1,992 bytes, 24 triangles, two meshes and articulated manifest.
- agent-robot.glb: 464,216 bytes, 3,237 triangles, 14 meshes, four skinned meshes (two skins).

The admitted GLB bytes are identical for native and managed visual instances; the articulated managed cabinets use their original builtin manifest. The visual fixture is a 75/25 cabinet/robot mix (approximately; physical cabinets replace some robots). Shared geometry is deliberate; triangle totals describe the sum of instance topology, **not rendered triangles, draw calls or FPS**.

After dependency and project-library setup, run one process at a time:

```sh
node --expose-gc --max-old-space-size=1536 dev/benchmarks/glb-world-scale.mjs native-visual 500 32
node --expose-gc --max-old-space-size=1536 dev/benchmarks/glb-world-scale.mjs native-visual 1000 32
node --expose-gc --max-old-space-size=1536 dev/benchmarks/glb-world-scale.mjs native-visual 3000 32
node --expose-gc --max-old-space-size=1536 dev/benchmarks/glb-world-scale.mjs mixed-physical 50 1
node --expose-gc --max-old-space-size=1536 dev/benchmarks/glb-world-scale.mjs mixed-physical 50 32
node --expose-gc --max-old-space-size=1536 dev/benchmarks/glb-world-scale.mjs mixed-physical 100 32
node --expose-gc --max-old-space-size=1536 dev/benchmarks/glb-world-scale.mjs managed-visual 100 32
```

The process is limited to 3,000 native or 100 managed/mixed roots; it checks sampled RSS (1.5 GiB), free RAM (2 GiB), and a 180-second wall budget. These checks do not provide a hard real-time or whole-machine memory guarantee; run under a bounded process timeout. The script intentionally refuses 10K GLB or >100 managed/mixed until another explicit capacity review.

The full measurements are in [glb-world-scale.results.json](./glb-world-scale.results.json). A/B baseline = main c1bd1137 plus BVH lifetime fix c5eca9f9; candidate = 8e70570f, same fixture and code other than the spatial bound fix. Copy this benchmark script into an isolated baseline worktree to reproduce the red run. No native registry/query changes from other concurrent branches are used.

## Root-cause discovery: geometry correctness, then performance

The initial 100-root mixed load took 91.53 s via individual addModel calls; the same fixture through apply batches of at most 32 took 5.86 s. A 50-root CPU profile with one-op batches sampled 6,024.6 ms: SceneGraph.update inclusive 74.31%, rebuild inclusive 71.31%, addRelationBound self 45.52%, rebuild self 25.33%, GC self 6.62%. These are nested samples, not additive percentages. To reproduce the profile, add --cpu-prof to the mixed-physical 50 1 command.

The apparent large-object issue was not real robot size. A real admitted managed skinned GLB at different root X translations produced these graph bounds:

| X (m) | Old width (m) | Old AABB min X | Old grid cells |
|---:|---:|---:|---:|
| 0 | 45.0066 | -22.0807 | 576 |
| 5 | 213.2291 | -207.6114 | 2,592 |
| 50 | 1,928.0057 | -1,877.3880 | 23,184 |
| 100 | 3,833.3131 | -3,732.6954 | 46,080 |

Three r187 Box3 traverses updateWorldMatrix, not SkinnedMesh.updateMatrixWorld, which synchronizes attached bindMatrixInverse. Before the first render, stale bones and bind matrices corrupt the cached local skin bounds. Cached skin bounds also do not follow later animation poses. After synchronizing the scene matrices and recomputing each skin's own box, all four widths are 1.2193 m, height 1.8258 m, depth 1.2177 m, and min X = X - 0.6016 m. No clipping, model simplification, or fake approximation was used.

Fix: SpatialSnapshot only refreshes actual SkinnedMesh matrices/bones and local bounds when present. Rigid objects preserve their existing Box3 path; a subtree scan detects skins, without recomputing rigid vertices or scanning the entire world. External skeleton bones are covered too. World boxes retain Three's conservative AABB semantics (rotated per-mesh boxes need not be an exact tight vertex union). Tests check real posed vertices are contained, translation invariance, transformed parents, scale, separate shared-geometry clones, and external skeleton movement; 3 failing cases on the baseline passed after the fix. The shared BVH fix separately restores per-instance raycast and refcount on managed GLB removal, including geometry cleared before cleanup; both baseline failures pass. Other bounding-box consumers and animated rendering culling were not changed.

### Repeated 50-root test, before/after the bounds fix

Identical 25 native, 25 managed, five native dynamic and five managed articulated cabinets; 270 meshes, 860 Object3D nodes, 33,330 triangles, 40 skinned meshes. The old order was batch 1/32/32/1 and new order 32/1/1/32, in fresh processes with other agents mostly finished. Batch is ordinary partial-result apply, not atomic transaction.

| Path | Old build (ms), 2 runs | Corrected build (ms), 2 runs | Old heap after GC (MiB) | Corrected heap (MiB) |
|---|---:|---:|---:|---:|
| apply one op | 4,393.52 / 4,136.43 | 111.74 / 115.42 | 98.7 / 98.7 | 44.4 / 44.4 |
| apply up to 32 | 594.65 / 658.64 | 90.70 / 85.09 | 103.6 / 103.6 | 44.5 / 44.5 |

RSS after GC: 321.6–394.9 MiB before, 158.6–159.4 MiB after. Same history and object counts. The large old memory usage cannot be assigned to history alone: correcting the false box dramatically reduced grid allocation without changing history. The full before/after snapshot history path still scales with world size and needs separate profiling. These are short-machine observations, not guaranteed ratios.

### Actual 100-root mixed and managed (corrected)

| Load | Native / managed | Meshes / nodes | Build ms | GC RSS / heap MiB | Step P95 ms |
|---|---:|---:|---:|---:|---:|
| Mixed physical, old single observed | 50 / 50 | 540 / 1,720 | 91,527 | 672 / 422.5 | 2.329 |
| Mixed physical, old batch32 observed | 50 / 50 | 540 / 1,720 | 5,859.7 | 669.5 / 427.7 | 2.563 |
| Mixed physical, correct batch32 | 50 / 50 | 540 / 1,720 | 146.37 | 177.8 / 49.9 | 2.672 |
| Managed visual, correct batch32 | 0 / 100 | 625 / 2,050 | 133.38 | 195.9 / 51.2 | 0.485 |

Mixed has 66,660 triangles, 80 skinned meshes, 10 native simple dynamic box bodies and 10 actual managed articulated cabinets. Managed visual has 82,725 triangles, 100 skinned meshes and no physical body from those objects. After three warmup steps, a native dynamic body's Y changed from .9867 to .6883 across 12 measured fixed steps. No FPS claim. The initial 100 comparisons were single observations, not interleaved replicates; the repeated 50 case is the stronger comparison. No >100 mixed attempt.

## Native visual capacity and explicit spatial snapshot

Native-only borrowed GLBs have no managed graph relations or dynamic object bodies. The 500/1,000/3,000-run observations predate the skinned managed graph fix but use the same native query path. Neither skin animation nor renderer frame costs are measured.

| Root count | Meshes / nodes | Triangles | Build ms | GC RSS / heap MiB | 100 nearest + 100 within live ms | Snapshot incl refresh ms |
|---:|---:|---:|---:|---:|---:|---:|
| 500 | 3,125 / 10,250 | 413,625 | 87.23 | 194.2 / 61.4 | 11.877 | .722 |
| 1,000 | 6,250 / 20,500 | 827,250 | 154.30 | 234.4 / 83.3 | 28.483 | 1.203 |
| 3,000 | 18,750 / 61,500 | 2,481,750 | 437.27 | 378.4 / 170.7 | 146.739 | 2.984 |
| 100 mixed corrected | 540 / 1,720 | 66,660 | 146.37 | 177.8 / 49.9 | 20.025 | .585 |
| 100 managed visual corrected | 625 / 2,050 | 82,725 | 133.38 | 195.9 / 51.2 | 25.635 | .653 |

Three measured paired rounds after warmup. Native visual root movement and real physics steps happen before sampling. Snapshot membership is captured once from the public find API and refreshed after movement; the same 200 query outputs are compared by object identity and array order each of five rounds (1,000 matched results per run). Index timings include explicit membership refresh. This is a snapshot of root positions, not geometry or per-instance raycast, during a selected simulation phase. It neither auto-tracks arbitrary subsequent mesh writes nor replaces live physics reconciliation on every query. Use live queries when membership and position must be current at that exact call.

On all successful runs local BVH acceleration count returned to baseline and asset references/resources returned to zero after close; native borrowed objects remained attached to the host. RSS after close is not a heap-leak verdict because the benchmark retains explicit identity witnesses until finally dismantling the scene.

## Developer recommendations

- Bulk add through the existing API with at most 32 operations per call; inspect each receipt, including partial failure. Do not call a managed history edit for every host-owned visual prop.

```js
for (let i = 0; i < models.length; i += 32) {
  const receipt = await world.apply({
    operations: models.slice(i, i + 32).map(model => ({ type: 'add', model }))
  });
  if (receipt.status !== 'succeeded') throw new Error('Inspect partial receipt before continuing');
}
```

- For repeated point queries over a stable sampled phase, use createPointSnapshot(world.find({scope:'all'})) and refresh when needed. For sparse heterogeneous live scenes, continue using native APIs. No claims about GPU rendering or animation frame rate.
- The skinned local bounding calculation recomputes vertices for correctness; its isolated overhead on densely animated models and rigid subtree-scan overhead were not separately benchmarked. An explicit pose/matrix-version dirty strategy can avoid recomputation only when all relevant animation and external bone transform changes are known; never cache solely by geometry identity.
- **Remaining independent risk:** legitimate huge AABBs and far coordinates can still allocate excessive fixed-grid cells. A safe next graph index design uses a configurable per-bound/global cell budget, refuses nonfinite or unsafe index coordinates, distinguishes oversized finite bounds into a bounded fallback candidate set (or coarser spatial index), and unions fallback candidates with ordinary-cell candidates for both directions. Oversized subjects must query all potentially relevant ordinary targets or a coarse broadphase. Keep exact support/containment predicates, deduplication, insertion-order/result equivalence, and dynamic update/deletion membership; never simply truncate a box, drop giant objects, or suppress true relation evidence. Test huge finite, degenerate, moved and deleted bounds plus brute-force oracle before enabling it by default.
- Next capacity qualification: increase managed/mixed counts only after controlled memory budget and history/graph correctness tests, then measure actual GPU frame draw calls, verified visual output, skin animation and physics separately. This audit intentionally stops at 100 managed/mixed and 3,000 native GLB roots; 10K mixed or 60 FPS has not been established.
