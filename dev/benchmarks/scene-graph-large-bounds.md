# Bounded SceneGraph grid (2026-12-24)

Baseline: ba14da4a728b95a7ee1074153c2a3c9a2ca67cc9. PC2 i5-12400F, Node 24.24.0, Windows. Scope: CPU relation broad phase, not rendering or solver FPS.

The 4m grid previously materialized the entire AABB volume, including offset support/receptacle regions and the union used for partial edits. A 120m cube already created 30,475 cells in a 101-object scene. Even finite coordinates with unsafe integer cell indices could cause an increment loop not to advance.

Use a 4096-cell budget per object and per query. Oversize/unsafe-index bounds retain their exact geometry and enter an overflow set; normal queries include this set, oversized queries consider all indexed IDs. Existing exact support/containment predicates and NEAR center distance are unchanged for valid inputs. Invalid center distances are not treated as NEAR. Duplicate visual/receptacle references are not indexed twice. Partial repair removes/repopulates overflow membership, and full rebuild/reset owns a new index. No dependency or public signature change.

## Measured evidence

Run `node --max-old-space-size=256 --expose-gc dev/benchmarks/scene-graph-large-bounds.mjs` on the baseline and patched code. Four full-rebuild and four local-move samples, unique cell count and post-GC JS heap. The exact sorted edge+metadata lists across all eight checkpoints matched the baseline.

| Metric | Baseline range | Candidate range |
|---|---:|---:|
| Grid cells | 30,475 | 800 |
| Full rebuild (ms) | 17.62–31.91 | 1.34–6.46 |
| Local move (ms) | 20.16–28.83 | 0.19–0.28 |
| JS heap (MiB) | 14.25–14.44 | 7.74–7.81 |

Ordinary sparse-world regression check: existing benchmark with 100, 300 and 600 ordinary cubes, 20 samples per count, three alternating baseline/current runs. P95 at 100: baseline 1.57–2.30 ms, candidate 1.52–2.09 ms; at 300: 2.17–3.04 vs 2.35–3.22; at 600: 5.68–6.22 vs 5.12–5.88. Sparse results vary and small added bookkeeping cost is possible. Raw results retained in the accompanying JSON files. No claim of uniform speedup.

Run `node node_modules/vitest/vitest.mjs run scene-graph spatial-skinned-bounds spatial-system spatial-center-query spatial-overlap-sweep world-validator-spatial-snapshot --maxWorkers=1`. Independent exhaustive pair oracle covers giant valid AABB, external supports/receptacles, overflow-overflow, both directed relation edges, partial movement, scale threshold transitions, deletion/inactive/reset, unsafe integer and invalid center cases. Real imported cabinet GLB (original mesh and binary data, enlarged root node) exercises public scene.apply add/transform/remove and query APIs. Existing real skinned GLB tests remain unchanged and pass.

Limitation: only cell materialization is bounded; genuinely dense intersecting scenes can still expose quadratic relationships. A large overflow population calls for a separate measured coarse hierarchy; do not add complexity before that workload is demonstrated. The bounded fallback does not reduce exact geometric acceptance precision, omit valid large objects, or imply GPU performance.

