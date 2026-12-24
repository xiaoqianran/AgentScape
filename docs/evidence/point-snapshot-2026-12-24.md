# Optional root-position snapshot query (2026-12-24)

PC2 Windows, Intel i5-12400F, Node v24.24.0. CPU only, no GLB, solver or GPU.
Run:

    node --expose-gc dev/benchmarks/point-snapshot.mjs

Grid of independent Three.js Group objects, 100 nearest and 100 radius-5
queries each round. Seven alternating A/B rounds per scale, two initial
warm-up rounds excluded from timing. Every result (including warmups) checked
for identical Object3D references and within-result insertion order against
a live linear scan implementing NativeObjectScene center-distance kernel.
The live query remains the default; this is the optional explicit snapshot.

| Groups | Live 200-query batch median ms | Snapshot refresh median ms | Snapshot nearest 100 ms | Snapshot within 100 ms | Snapshot batch including refresh median ms | Retained heap delta KiB |
|---:|---:|---:|---:|---:|---:|---:|
| 100 | 1.308 | 0.084 | 0.080 | 0.119 | 0.262 | 87 |
| 1,000 | 14.709 | 0.279 | 0.123 | 0.704 | 1.104 | 441 |
| 10,000 | 210.654 | 5.242 | 0.822 | 3.324 | 9.482 | 4563 |

Medians are independently calculated per measured phase, not sums of component
medians. Heap delta is a single post-GC difference with the scene already built,
not process peak. Counts: 1,400 exact query comparisons per scale, 4,200 total.
First exploratory run under concurrent PC2 tasks gave 10K live 477.446 ms,
snapshot with refresh 16.624 ms, illustrating timing variation. The table is
the final source run, not a guarantee for other layouts or machines.

This measures repeated root-position queries over a single sampled state, not
full Engine/MCP round-trip, physical contact, GLB geometry, per-instance picking
or display FPS. Degenerate layouts, large radii and restrictive filters may
still require a full scan; each refresh samples current world transforms.
Explicit member refresh is required to reflect additions/removals, and the
caller determines whether detached/managed objects belong in the sample.
