# 10,000 mixed roots: parsing, simulation and rendering (PC2, 2026-12-24)

**Result:** these fixtures load and run with 10,000 roots. They do **not** meet a 16.67 ms P95 frame-work budget when all roots stay visible and the dynamic bodies also step. This is a local workload baseline, not a universal object limit or a display FPS measurement.

Run in the repository with installed dependencies and Playwright Chromium, one command at a time:

```sh
node dev/benchmarks/mixed-world.mjs mixed 10000
node dev/benchmarks/mixed-world.mjs dense 10000
node dev/benchmarks/mixed-render.mjs
```

[Measured distributions, versions, input SHA and adapter](./mixed-world-2026-12-24.json). Intel i5-12400F, Node 24.24, Three r187, Rapier 0.21.0. The browser reported Chromium 159 and ANGLE **NVIDIA GeForce RTX 4060 / Direct3D11**, not SwiftShader. No model, network asset download, or paid GPU. The server is temporary and bound to loopback.

### CPU: independent parses and contact simulation

All roots register with the lightweight semantic Core. The 1,992-byte repository `cabinet.glb` is read from disk once; each listed parse independently decodes both meshes with GLTFLoader. These are not thousands of distinct or photorealistic assets. The mixed world has 2,500 cabinets, 5,000 primitive meshes and 2,500 empty groups. The dense world has only cabinets. The project’s Rapier backend creates one non-sleeping dynamic box per cabinet plus one fixed floor. Each of the 90 measured ticks runs after 5 warm-up ticks at fixed dt=1/60; all final body positions must be on the floor. Boxes are separate, not stacked. Poses are copied into actual Three.js roots.

|10,000 roots|Independent GLB parses / dynamic bodies|Build + parse|Core registration|Create dynamic bodies/colliders|Physics step P50 / P95 / max|Pose copy P95|
|---|---:|---:|---:|---:|---:|---:|
|Mixed|2,500 / 2,500|248.3 ms|5.7 ms|30.0 ms|6.3 / 9.9 / 30.9 ms|2.8 ms|
|Dense|10,000 / 10,000|823.2 ms|4.4 ms|67.1 ms|21.5 / 27.3 / 216.2 ms|3.6 ms|

These are the archived repeat measurements. In the first run dense physics P95 was 33.3 ms and max 259.4 ms. Sampled RSS after simulation was 278 / 413 MiB on the repeat; it is not a memory peak. The earlier native **Engine** Group-only benchmark includes different work (such as spatial queries). Do not compare its registration numbers to **Core** as a before/after speedup.

### Browser: actual 640×360 off-screen WebGL rendering

The GPU fixture loads one cabinet and clones its hierarchy, sharing mesh resources. No instancing, shadows, textures, navigation, Studio, network control or display presentation; these are not 10,000 unique GPU asset uploads. Scene content remains in camera view. The probe asserts expected draw counts, nonblack readback pixels, and an intact graphics context; combined modes likewise validate body count and final motion. Each frame awaits rAF, steps physics once if enabled, copies transforms, renders, and synchronously reads one pixel. Five warm-up frames; 24 measured frames. The table measures wall-clock work inside the frame rather than adding independent percentiles or taking the reciprocal of the simulation timestep.

|Browser mode|Roots / dynamic bodies|Draws / triangles|Render + readback P95|Combined work P50 / P95 / max|
|---|---:|---:|---:|---:|
|Render only|1,000 / 0|1,000 / 12,000|5.7 ms|n/a|
|Render only|10,000 / 0|10,000 / 120,000|20.7 ms|n/a|
|Mixed + physics|10,000 / 2,500|10,000 / 120,000|32.7 ms|28.0 / 47.6 / 73.2 ms|
|Dense cabinets + physics|10,000 / 10,000|20,000 / 240,000|56.0 ms|44.1 / 77.2 / 220.8 ms|

Readback includes CPU submission, driver overhead and waiting for the GPU; it is **not GPU-only time**. A render-only control run gave 17.0 ms P95 at 10k, and 1k had a 96.8 ms max outlier despite a 3.6 ms P95. The dense combined run also had a 181.2 ms maximum physics step. No claims about 60 Hz, differential regressions or throughput across hardware should be based on 24 frames. For optimization, compare batched/instanced rendering on the same camera and separately test sleeping/contact workloads; do not hide jitter by averaging.

### Static draw-batching control (benchmark only; no change to production)

Run `node dev/benchmarks/mixed-render.mjs --instancing`. The reference draws the two mesh/material parts of every cabinet separately. The alternative copies **the same world-space matrices** into one Three.js InstancedMesh per part. Both render 10,000 cabinet placements, 240,000 triangles, the same materials/lighting and the same camera; no physics or per-frame transforms. The alternative does not retain 10,000 live render hierarchies. Full 640×360 RGBA comparison in both orders found **0 differing pixels out of 230,400** (31,486 nonblack). The check also detects silhouette changes independently.

|Order|Draw calls, reference → instanced|P50 render + sync readback|P95 render + sync readback|
|---|---:|---:|---:|
|Reference then instanced|20,000 → 2|30.5 → 2.4 ms|126.8 → 4.4 ms|
|Instanced then reference|20,000 → 2|29.6 → 2.6 ms|36.1 → 3.4 ms|

The median improvement survives reversing order; the unbatched tail is noisy. Two short runs on a shared developer PC are insufficient for a hardware-wide speedup claim. This demonstrates headroom for **static repeated geometry**, not an automatic runtime optimization. Dynamic transforms, third-party materials, per-object selection/visibility, independent bounds and physics remain separate concerns; an opt-in production path must retain a stable instance-index ↔ object-ID mapping and handle disposal, edits and culling.
