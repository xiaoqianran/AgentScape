# Large-scene performance research — 2026-12-24

Baseline: ba14da4a728b95a7ee1074153c2a3c9a2ca67cc9.

## Decisions

- Ship bounded SceneGraph grid insertion and exact overflow candidate filtering. Preserve directed relation geometry and metadata; ordinary grid path remains. A legal 120m cube with 100 surrounding objects used 30,475 cells before and 800 after. Four matched runs: rebuild 17.62–31.91 ms to 1.34–6.46 ms, moving the large object 20.16–28.83 ms to 0.19–0.28 ms, retained JS heap 14.25–14.44 MiB to 7.74–7.81 MiB. Eight full relation comparisons were identical. Dense real relationships can still be quadratic. [Benchmark and exact oracle](../../dev/benchmarks/scene-graph-large-bounds.md).
- Keep current history authority: 300 actual managed physical objects and 100 retained records, JSON candidate reduced incremental heap 78.54 to 23.80 MiB, but public edit latency increased ~71%. No default compression or structural sharing. [Method and results](../../dev/benchmarks/managed-history-scale.md).
- Keep native rendering semantics: RTX 4060 D3D11 Chrome WebGL2 actual adapter, 960x540, 1,000 mixed GLB roots, 6,250 draws and 827,250 submitted triangles. Two static cabinet instanced meshes cut draws to 4,752 with zero differing pixels across 518,400 pixels, but A/B/B/A rAF rates 45.6/49.1/50.0/49.8 Hz do not establish 60 Hz or a robust renderer-wide speedup. No automatic batching in production. [Method and results](../../dev/benchmarks/glb-gpu-scale.md).

## Integrated acceptance

PC2, independent checkout, all commands exit zero:
- Offline Vitest: 3,468 passed, 4 skipped, two external-provider suites excluded (generated-cup-runtime-e2e and dsh-live).
- Architecture, asset validation, world viability, all three TypeScript checks, production build, and SDK independent installation / boundary checks.
- Chromium: 14 passed (native scene, native query, native articulation, canal live MCP, shared world history). Browser correctness suite uses SwiftShader as configured; separate GPU benchmark above verified actual RTX 4060.
- Only SceneGraph.js changes production code. No package release, paid model or GPU rental. Historical experiments are not product changes.
