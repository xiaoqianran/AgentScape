# Real GPU GLB scale — RTX 4060, 2026-12-24

## Reproduce

On PC2, in a checkout with dependencies installed (including the normal
`npm run libraries:build` postinstall), use:

```powershell
node dev/benchmarks/glb-gpu-scale.mjs dev/benchmarks/glb-gpu-scale.results.json
```

The runner serves loopback only, blocks other page origins, opens its own
headless Chrome process, and closes browser/server in finally (180s browser
timeout). It rejects a software or unidentified adapter. The physical display
is not opened or measured. There is no external inference or GPU rental.
For other browsers an explicit BENCH_BROWSER channel can be set; this RTX 4060
fixture intentionally fails if the actual renderer cannot be verified.

Hardware: NVIDIA GeForce RTX 4060 8188 MiB, driver 621.24. WebGL2 reported
`ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 (0x00002882) Direct3D11 vs_5_0 ps_5_0, D3D11)`,
Chrome 159.0.8154.113, Three r187. Other browser windows and concurrent PC2 CPU
research remained active; nvidia-smi before/after the run sampled about
1450/1440 MiB and 3/2% utilisation (not peak benchmark usage).
Do not add CPU submission time and GPU query time: execution can overlap.

## Fixture and scope

Public Engine SDK `attach(scene,{camera,renderer,autoStart:false})` registers
borrowed GLB root objects. The host owns rendering. 75% cabinet, 25% robot,
orthographic camera unchanged, 960x540, device ratio 1, anti-alias on,
same lighting and materials, all fixture triangles submitted. Original
cabinet.glb SHA256 6bce21aa67b07faf8147c66e11a906289e2c71af5ba3712675553609403413b8
and agent-robot.glb SHA256 39a562b25a46a38f73b26c58eeb882001367278d35805840f89da9a42eca687a.
Each profile uses 30 warmup and 60 measured rAF intervals. Render CPU includes
Three render submission, not a forced readback. GPU duration uses
EXT_disjoint_timer_query_webgl2, collected asynchronously; 60 samples and 0
disjoint events for each recorded profile. Pixel readback once after measurement.
The 180 Hz ceiling is the observed Chrome rAF cadence, not actual monitor FPS.
All rows are lightweight, fixed camera, no shadows/postprocessing/render-resolution
scaling. Not full Studio/managed world or a large-texture benchmark.

| Count / mode | Draws | Triangles | rAF Hz | rAF P50/P95 ms | Render CPU P50/P95 ms | GPU P50/P95 ms |
|---|---:|---:|---:|---:|---:|---:|
|100 static|625|82,725|180.0|5.6/5.6|2.2/3.5|1.98/5.66|
|500 static|3,125|413,625|98.2|11.1/16.7|9.8/11.7|6.44/8.00|
|1000 static|6,250|827,250|48.0|22.2/22.3|20.1/23.2|13.04/16.03|
|100 physics|625|82,725|177.0|5.6/5.7|2.1/3.3|0.81/4.81|
|100 animated|625|82,725|180.0|5.6/5.6|2.0/2.7|0.87/4.63|

100-physics uses ten dynamic rigid bodies in the actual public native world,
one fixed-step call per frame (not real-time 60Hz scheduling). Body height
falls from 1m to approximately 0.1m. P95 simulation 0.6ms. For 100 animated,
25 robot AnimationMixers play the first actual GLB animation clip (Dance),
P95 0.2ms, not a physical simulation or proof of 1000 animated actors.
1000 roots include 6250 meshes, 1000 skinned meshes and 827250 triangles
counting each repeated object's topology, not distinct stored triangles.

## Explicit static instancing candidate (A/B/B/A)

Measure 1000 objects again, batch only the 750 known static cabinet roots
into two Three InstancedMesh draws (1500 -> 2), preserve all 250 robot GLBs.
Reuse the same source geometry/material and world matrices, no decimation,
no LOD, no new texture, no transformed skinned mesh. Source registrations
and object references checked through public world.find/get. Original roots
hidden only within this isolated fixture and restored before cleanup. No
automatic instancing for arbitrary application objects; in production
a native host should create the intended InstancedMesh directly or use
explicit ownership/lifecycle controls.

| Order | rAF Hz | Render CPU P50/P95 | GPU P50/P95 | Draws |
|---|---:|---:|---:|---:|
|A|45.6|21.1/26.9|13.83/17.69|6250|
|B|49.1|19.5/24.5|12.34/15.16|4752|
|B|50.0|19.2/23.5|11.49/14.98|4752|
|A|49.8|19.5/23.2|12.70/15.93|6250|

Both B runs submit identical triangle counts. 518400 RGBA pixels exactly
match the before-instancing image, zero differing pixels, maximum channel
delta 0. Candidate setup 4.6–8.6ms. Draws reduced 23.97%, but CPU and rAF
improvements small and overlapped with run-to-run noise. Do not claim 60 FPS.
The prior CPU-only GLB benchmark is a different workload. This is empirical
evidence for explicitly building static native batches, not reason to alter
default native rendering or put a stale transform cache in the SDK.

The dominant remaining workload is robot meshes: 4750 draws even after
cabinet batching. Skinned mesh batching is not interchangeable with
ordinary instancing, and material merging / bone animation reuse needs
separate exact-motion and multi-view acceptance. Prefer targeted analysis
of actual large scene composition and GPU/CPU profiling over a universal
new renderer/scene graph layer. No production code modified: an automatic
optimization cannot be defended by these narrow measurements alone.
