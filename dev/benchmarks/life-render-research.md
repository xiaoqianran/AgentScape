# Life cross-engine rendering research archive — 2026-12-25

This archive preserves the accepted experimental source, concise measurements, and reproduction commands. These are independent static rendering benchmarks; they do not port the Life simulation, physics, resident behavior, AI, interaction or gameplay. They do not change production Engine, Studio, SDK packaging, dependencies or default CI.

| Experiment | Archived implementation and measurements | Original recorded tip |
| --- | --- | --- |
| Godot 4.8 | [README, project, batch and parity tools](../../benchmarks/life-godot/README.md); [stress receipt](../../benchmarks/life-godot/stress-preflight-20261225.json) | `4a1aae3e2990167b894466ec049b66f8274def97` (includes static preflight `47e83a4b079e46eb45b0994919820f26089bdfbb`) |
| Three.js common fixture / stress / depth | [README and runners](../experiments/life-render-port/README.md); [depth receipt](../experiments/life-render-port/depth-survey-20261225.json) | `e747a0a13f083e6e8dc556213518d28a51e94271` (includes `fd976aece6dc811beea330ce071ada04dd6e4385`) |
| Unity 7000.0.0b2 | [README and native minimal-SRP project](life-unity/README.md); [preflight receipt](life-unity/results/preflight-20261225.json) | `ee03f156778d8e68c5c99170813e877c26aab862` |
| Unreal Engine 5.9 | [README, native C++ template and scripts](life-ue-port/README.md); [preflight receipt](life-ue-port/reference-pc2-ue-20261225.json) | `b11f2e068c21c7b4606e836c16a1683cd67b2315` |

## Frozen fixture and reproduction boundary

The original authored source revision was `d8db0931678e7fb66b16f8dff92363c38eff8037`. The historical Three experiment tip above includes the matching old world implementation and fixture exporter together. Keep that *detached worktree* on the original local repository (or obtain that exact Git object from the repository owner), with its own pinned dependencies. Do not switch the current main worktree, overwrite user files, or invoke the historical result generator on the evolving main Life district.

When old development branches are retired, the verified history backup bundle retains their exact refs and commits. The backup stays outside this repository. In a clone without the frozen Git object, fetch the old Three experiment ref from that bundle before using the commands below (this does not recreate a production branch):

```powershell
git fetch <path-to-history.bundle> refs/heads/test/life-three-depth-20261225
```

From the repository owning the historical Git object:

```powershell
git worktree add --detach ../AgentScape-life-frozen e747a0a13f083e6e8dc556213518d28a51e94271
Set-Location ../AgentScape-life-frozen
npm ci
node dev/experiments/life-render-port/export-life-render-fixture.mjs .tmp/life-render-port 1
node dev/experiments/life-render-port/export-life-render-fixture.mjs .tmp/life-render-stress 10
Get-FileHash .tmp/life-render-port/scene.glb,.tmp/life-render-stress/scene.glb -Algorithm SHA256
```

Expected original receipts (not regenerated in this archival change):

| Fixture | GLB SHA-256 | Manifest SHA-256 | Actual source workload |
| --- | --- | --- | --- |
| Static | `9961e0bcda13efc66bc897a324087f3088a2ad869f00fce4f19a5725bf952065` | `09b2cbe933a183200c6edca470c0150c5eff7f1e4544a6b3cd508da87423bd37` | 49 meshes, 720 triangles, 100188 bytes |
| Stress | `4786fb752d44e4c0cdf6dbb6f70e4cac4851a42718c450af590695b3b13f7534` | `7962f60b18103d76f82602619ab1ce93ce6e1319e5271ad3c007ab12c230b818` | 4900 mesh nodes, 72000 triangles, 596568 bytes |

Hash mismatches are new workloads, not equivalent fixtures. The archived exporter on main refuses differing GLB bytes before writing a fixture; the original historical revision and exact manifest hash are still required for reproducing the measured baseline. The local historical commits are named above for provenance; possession of this archive alone does not establish that those Git objects are available to every remote clone. The native engine versions/installed tools and exclusive GPU windows are separate reproduction prerequisites.

## Evidence scope

- Static scene: each of four engines imported the same 49 meshes / 720 triangles. Single runs used different APIs and CPU conditions; no cross-engine speed ranking.
- Stress scene: Godot and standalone Three.js compared individual/global/spatial batching. Godot recorded exact image parity across ten comparisons. Initial standalone Three.js batching failed wide-view color parity; the separate depth survey measured mitigation. Neither establishes dynamic-world performance.
- Production opt-in reverse-depth was accepted separately in the live AgentScape WebGLBackend. See [rendering module](../../modules/rendering/README.md#explicit-webglbackend-reversed-depth-opt-in-candidate) and [production receipt](../../tests/fixtures/render-adapters/webgl-depth-stress-20261225.json). The standalone research receipt does not replace the production proof.
- No GLB files, native engine executables, generated projects, compiled shaders, screenshots or raw frame arrays are shipped. Keep external engine-generated output in ignored local directories and do not commit it. The historical receipts summarize real prior runs; this archival consolidation verifies source integrity but does not repeat expensive GPU measurements.