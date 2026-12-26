# Life native render portability — baseline 2026-12-25

Frozen source: `d8db0931678e7fb66b16f8dff92363c38eff8037`. This fixture is the actual authored Life district (home, café, shop) with its static furniture. The two animated actors are deliberately excluded, not replaced by proxies.

## Reproduction

From this branch, with existing dependencies installed:
```sh
node dev/experiments/life-render-port/export-life-render-fixture.mjs
node dev/experiments/life-render-port/run-three.mjs
```
The exporter creates `.tmp/life-render-port/scene.glb` and `scene.json`, with geometry, camera path, render parameters and SHA-256. Do not edit the fixture between engines. The Three runner expects actual RTX 4060 Chrome/ANGLE D3D11; use CHROMIUM_PATH to select Chrome. Other native branches consume the identical GLB and camera contract.

- GLB SHA-256: `9961e0bcda13efc66bc897a324087f3088a2ad869f00fce4f19a5725bf952065`
- 100,188 bytes, 49 meshes, 720 triangles, 1,378 vertices.
- 1280×720, unlit, no shadows/post-processing, VSync off; 5 s warm-up + 10 s camera orbit.

## One actual PC2 RTX 4060 run per engine

| Engine | Backend | Measured frames | Interval P50 (ms) | P95 (ms) | Draw calls |
| --- | --- | ---: | ---: | ---: | ---: |
| Three.js | WebGL2 / ANGLE D3D11 | 48,568 | 0.200 | 0.400 | 49 |
| Godot 4.8 | Vulkan Forward+ | 25,351 | 0.357 | 0.609 | 49 |
| Unity 7000.0.0b2 | DX11 minimal SRP native player | 15,808 | 0.577 | 0.947 | 50 |
| Unreal 5.9 | D3D12 development -game | 5,320 | 1.818 | 2.531 | not compared |

All imported the 49 meshes and 720 triangles, rendered real screenshots and terminated. Unity records two extra renderer triangles. Three and Godot screenshots have the same 110,468 non-background pixels at the matching static camera. This is a portability smoke baseline only: background CPU load differed, frame interval measurement APIs differ, the UE build was not Shipping, Unity was beta, and native unlit output is not identical across every pixel. Uncapped frame loop throughput is not displayed FPS. GPU-query, viewport GPU and frame-timing API measurements are not directly comparable; no speed ranking claimed. UE and Three fixed-camera foreground masks also matched on a 4-pixel grid (6,906 foreground samples; IoU 1.000), with a mean RGB channel difference of 1.178/255.

Native experiments: `test/life-godot-port-20261225` (47e83a4b), `test/life-unity-port-20261225` (ee03f156), `test/life-ue-port-20261225` (b11f2e06). Keep independent experiment projects, not four production game codebases.

## Next comparison

1. Freeze a larger scene (100 copies of identical district meshes, 4,900 meshes and 72,000 tris), with a reproducible camera path and visibility distribution.
2. Compare ordinary individual draws versus engine-standard instancing/static batching, frustum/occlusion culling and reusable asset residency. Match output quality and count visible geometry. Measure frame interval, CPU submit, GPU render, peaks and load time as separate metrics.
3. Run sequential repeats with quiescent background CPU/GPU; compare before/after *within* each engine first. Separate simulated actor updates, animated rigs and physically verified actions from rendering, with shared scenario receipts.
4. Port only changes that improve AgentScape's same workload, preserve capability semantics, and pass its existing tests. No engine replacement from a single empty-scene FPS result.

## 100-district stress fixture (prepared, timing pending)

Run `node dev/experiments/life-render-port/export-life-render-fixture.mjs .tmp/life-render-stress 10` to reproduce the 10×10 repeated-district workload. Single-district output retains the exact original SHA. Stress GLB SHA-256: `4786fb752d44e4c0cdf6dbb6f70e4cac4851a42718c450af590695b3b13f7534`; actual GLB inspection: 4,900 mesh nodes, 49 unique meshes, 27 materials, 72,000 triangles, 137,800 instanced vertices, 596,568 bytes. No transparent materials or multi-primitive meshes. Benchmark path alternates wide view and close city traversal; same source, output and camera for ordinary/instanced renderer variants. This is a synthetic scale-up of the real static scene, not an actual large populated game world.

## Three.js stress preflight (actual GPU, single run each)

Run:
```sh
node dev/experiments/life-render-port/run-three.mjs .tmp/life-render-stress/three-individual.json 10 individual
node dev/experiments/life-render-port/run-three.mjs .tmp/life-render-stress/three-global.json 10 global
node dev/experiments/life-render-port/run-three.mjs .tmp/life-render-stress/three-tiled.json 10 tiled
python dev/experiments/life-render-port/compare_three.py
```

RTX 4060 / ANGLE D3D11, fixed hash 4786fb75…; 5 s warm-up, 10 s sampled. Pre-run CPU load was 6%, 99%, 23% respectively, so timing is indicative only. All processes exited and GPU returned to 2%/1112 MiB after the run.

| Mode | Frame P50/P95 ms | CPU submit P50/P95 ms | Draw calls P50/P95 | Submitted triangles P50/P95 |
| --- | ---: | ---: | ---: | ---: |
| individual | 4.1 / 10.5 | 3.8 / 10.1 | 1752 / 4887 | 25356 / 71736 |
| global | 0.2 / 0.3 | 0.1 / 0.2 | 49 / 49 | 72000 / 72000 |
| tiled | 1.4 / 2.6 | 1.2 / 2.4 | 911 / 1225 | 53232 / 72000 |

**Do not adopt either batch mode as-is.** The fixed-camera foreground IoU was 1.000 (wide) and 0.999998 (close), but both modes differed from individual color by >2 RGB levels in 5.033% of foreground at the wide camera (close 0.0257%). Wide mostly swaps floor/street versus ground colors, suggesting depth precision / ordering sensitivity; same geometry does not prove same pixels. The 0.5% color gate fails at wide view. Re-test with an explicit alternative near-plane/depth policy on all modes; do not change frozen reference mid-comparison or conflate reduced draw calls with image parity. No production renderer changes here.

## Depth precision survey (2026-12-25, independent experiment)

Same exact stress source manifest SHA 7962f60b… and GLB SHA 4786fb75…; no changes to original scene bytes, world transforms, material settings, FOV or camera positions. 4900 source meshes, 72000 triangles. Godot 4.8 Forward+ uses reverse-Z (Godot enabled this from 4.3; see official [reverse-Z explanation](https://godotengine.org/article/introducing-reverse-z/)). Three r187 installed source WebGLRenderer.js and WebGLCapabilities.js confirm option name **reversedDepthBuffer**, and capability requires EXT_clip_control, otherwise falls back. Real Chromium ANGLE D3D11 RTX 4060 exposes EXT_clip_control and reports 24 default framebuffer depth bits. Reverse via clip control and its changed projection/depth arithmetic can improve this artifact even in 24-bit framebuffer; do not generalize the large precision gain of reverse+float to every fixed-point backend.

Diagnostic: GLB Ground top y≈0, Street/home/cafe/shop top y≈0.015m. Conventional perspective D24 quantization at camera depth 200m with near=.05/far700 is ≈4.77cm per adjacent code, compared with 2.38mm when near=1. Thin layer depth ties depend on submission order; source geometry/node layout remains frozen. Exact coplanarity is not solved by reverse-Z.

From worktree with the frozen scene.json/.glb in .tmp/life-render-stress and shared node_modules:

    node dev/experiments/life-render-port/run-depth-survey.mjs path/to/results
    python dev/experiments/life-render-port/compare-depth-survey.py path/to/results
    # optional --godot-reference path/to/godot/individual

This creates 60 real screenshots: four depth strategies × three batching modes × five keyframes (including repeated overview 0/10s), one isolated page per mode, screenshot-only, no frame benchmarks. All batches are compared with *their own* individual mode. The independent baseline individual comparison checks silhouette/near-plane regressions along this path. The gate was foreground IoU≥0.995 and >2 channel RGB error ≤0.5% foreground union.

| Depth mode | Near | Actual reverse | Worst batch vs individual >2 RGB | Min batch IoU | Outcome |
| --- | ---: | --- | ---: | ---: | --- |
| baseline | .05 | no | 5.03330% | .9999983 | FAIL |
| near1 | 1 | no | .007892% | .9999983 | PASS |
| reverse | .05 | yes | .0005815% | .9999983 | PASS |
| log | .05 | no | .0006731% | .9999983 | PASS |

All four independent silhouettes were identical to baseline at each compared pose. At overview, reverse and log give byte-identical PNGs across individual/global/tiled. Near1 changes near plane and is not automatically safe for close first-person rendering; no clipping was observed for the five frozen poses only. Additional diagnostic comparing existing Godot individual screenshots with Three individual (not a cross-engine conformance gate): overview >2 RGB differences 5.3722% baseline → .0158% near1 / .0454% reverse / .0020% log, silhouette IoU .999990. Thus visual improvement is not merely same-renderer agreement; colors converge substantially to the independently rendered same geometry. Full per-keyframe parity plus each capture SHA are in depth-survey-20261225.json.

Recommended follow-up: capability-gated reversedDepthBuffer in an isolated adapter trial (no changes to near clip) first, then verify shadows, occlusion/raycast and picking, material variants, post-processing/depth textures, HUD/XR, WebGPU/WebGL, and fallback on missing clip extension. Explicit close-vs-overview camera near policies may also work. Logarithmic depth fallback requires performance and shader tests; writing fragment depth may impair early depth rejection. Do not enable universally on this static screenshot test alone. Same-engine batching gate now passes for all three depth candidates on PC2; no speedup claims. Survey only took ~29s, browser and Vite closed; GPU returned to 5%/~1110MiB with user processes untouched.
