# Unity portable Life rendering probe

Independent Unity player benchmark, not a new AgentScape Engine, and not a production glTF importer. The root comparison provides exactly the same `scene.json` and `scene.glb` as the other engine probes. SHA256 is checked before constructing meshes; right-handed glTF coordinates become Unity left-handed coordinates via reflection of Z and reversed triangle winding. TRS/matrix local transforms and cameras share the same conversion. Geometry is shared by instances of each glTF mesh definition; engine-native frustum culling and renderer lists are used.

PC2 only has an executable **Unity 7000.0.0b2**; the 2022.3 and 6000 editor folders are metadata-only. This beta does not support Built-in Rendering Pipeline, so the tiny custom SRP handles clear + one unlit opaque/transparent pass using Unity APIs without downloading URP. Do not compare against a hypothetical production Unity LTS or URP pipeline.

## Reproduce (PowerShell, own project)

```powershell
$unity = 'D:\Program Files\Unity\Hub\Editor\7000.0.0b2\Editor\Unity.exe'
$project = (Resolve-Path dev/benchmarks/life-unity).Path
$manifest = 'PATH_TO_SHARED\scene.json'
Start-Process $unity -ArgumentList @('-batchmode','-nographics','-projectPath',$project,'-executeMethod','LifePortEditor.Preflight','-lifeManifest',$manifest,'-logFile',"$project\preflight.log") -Wait
Start-Process $unity -ArgumentList @('-batchmode','-nographics','-projectPath',$project,'-executeMethod','LifePortEditor.Build','-logFile',"$project\build.log") -Wait
Start-Process "$project\Build\LifePort.exe" -ArgumentList @('-lifeManifest',$manifest,'-lifeOutput',"$project\Build\measurement.json",'-logFile',"$project\Build\player.log") -Wait
node "$project\summarize.mjs" "$project\Build\measurement.json"
```

Use a dedicated GPU time window after other probes stop. The build and import commands use null graphics. Player uses true native DX11, linear color, unlit no shadows/MSAA/HDR, unlocked frame rate, manifest resolution (mismatch fails). Timeline uses exactly linear position/target interpolation and world-up. Warm-up and measured durations are manifest-defined, screenshot at the first keyframe is taken only after timing. Native draw calls and triangle counts are reported when Unity's profiler counter is available; unavailable counters are marked -1 and summarized with n=0. FrameTimingManager CPU/GPU timing can lag or return zero; zero samples are excluded by the summarizer. Wall frame deltas include frame pacing/CPU/GPU/compositor. Working-set and Unity allocated bytes are end-of-run process/allocator snapshots, not VRAM or peak. External device metrics are captured by the common benchmark owner.

The importer is intentionally constrained to static triangles, uncompressed embedded GLB, no skin/animations, basic base-color factor/vertex color and embedded PNG/JPEG texture. It does not implement the entire glTF spec. No external models/scripts, arbitrary shader graph, physics, agents or animation run in this probe. No comparison claim without exact shared manifest and native rendered screenshot.

## Verified preflight (PC2, 2026-12-25)

Actual Unity Personal entitlement resolved without changes; 7000.0.0b2 null graphics import exit 0. Frozen Life commit d8db0931678e7fb66b16f8dff92363c38eff8037; 49 mesh primitives, 720 triangles, 27 materials, exact GLB SHA256 9961e0bcda13efc66bc897a324087f3088a2ad869f00fce4f19a5725bf952065. Windows player build succeeded in 71.0 seconds (incremental project state after initial imports, not a cold machine timing). No GPU performance claim from headless tests.

## GPU preflight, one run (2026-12-25)

On PC2 with RTX4060, DX11, Unity 7000.0.0b2 standalone player, manifest SHA above, 1280×720 unlit, 5s warm-up + 10.000474s measurement; vsync disabled and target frame rate uncapped in player code. **Not a ranking or repeated controlled experiment**: background CPU load 29%, GPU 12%/1132MiB before launch.

| Measurement | P50 | P95 |
|---|---:|---:|
| Wall frame interval, ms | 0.5773 | 0.9469 |
| FrameTimingManager CPU frame, ms | 0.5783 | 0.9428 |
| CPU main thread, ms | 0.1883 | 0.3337 |
| CPU render thread, ms | 0.0764 | 0.1275 |
| GPU frame, ms | 0.3645 | 0.8164 |
| ProfilerRecorder draw calls | 50 | 50 |
| ProfilerRecorder triangles | 722 | 722 |

15,808 frames / 10.000474s = 1580.73 FPS; wall P99 1.3989ms. CPU frame fields returned 15,808 positive samples; GPU field 15,755 positive samples and may be lagged. Profiler draw/triangle counts occasionally gave zero or 2× values, distinct from canonical imported scene 49 primitives/720 triangles; exact renderer overhead origin was not isolated.

End-of-run working set 268,214,272 bytes, Unity allocated memory 171,278,454 bytes, not peak or VRAM. Whole-device GPU sampling over launch/warm-up/measurement/close (33 samples, no isolated timed-pass attribution) averaged 21.61%, peaked 46%, device memory ranged 1106–1394MiB. Player PID6452 exited 0, GPU returned to 3%/1235MiB immediately afterward.

Screenshot at first keyframe after the timed pass is 1280×720; four-pixel-grid sampling found 10 RGB colors, dominant expected E8EEE6 and about 12.0% non-background pixels. This only checks nonblank and clear color, not inter-engine pixel parity. Raw data and screenshot are retained locally under the ignored `Build/run-01` directory; the compact frame summary is versioned under `results/preflight-20261225.json`.
