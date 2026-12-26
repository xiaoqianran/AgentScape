# Workspace screen and control research — historical archive

These independent, previously measured local experiments are not product entrypoints, providers or public SDKs. They are kept outside examples/ so application discovery, CI and packaging do not automatically run them. Production now uses the main workspace/display/Home paths; no historical controller has been installed alongside them.

| Experiment | Historical source tip | Replay base (already in main ancestry) | Archived evidence |
| --- | --- | --- | --- |
| R1: spatial versus ordinary input | e953d572b8640f5f695a8a2d1e8ca189bb535518 | fed3e07ffbd529ad4a9f1882e27db2f768f3f4c2 | [r1.json](evidence/r1.json) |
| R2: binary-frame sharing and cadence | 82c650fe4babc280cb5d8077a85095f638dbf29b | 9e29e2e3130463d4b54d29ab9f0c0717d79f2fae | [r2-summary.json](evidence/r2-summary.json) |
| R3: two roles and input takeover | 05221a25b58ce523396147c29a213148811a163d | 9e29e2e3130463d4b54d29ab9f0c0717d79f2fae | [r3.json](evidence/r3.json) |

Only the fixture source files and compact receipts are archived. R1/R3 receipts are original synthetic-page data. R2 aggregates the four corrected records and identifies their original Git blobs. The flawed double-present diagnostic, generated screenshots, per-frame/device samples and obsolete planning files are deliberately omitted. These are prior PC2 measurements, not new experiments.

## Accepted findings and limitations

- **R1**: same synthetic form, ordinary native click versus ray-cast screen click, real DOM business receipt and compositor pixels. Chromium 159 SwiftShader (not RTX), 240 formal clicks across two repetitions and DPR 1/2. P95 ordinary 41.6–45 ms; spatial 93–96.6 ms (DPR1) and 172.9–187.8 ms (DPR2). Three concurrent refreshes capture once; occlusion, letterbox, stale target, and post-precheck target replacement block input. This is local trusted cooperative content, not arbitrary webpages, physical navigation, permissions or hardware-to-display latency.
- **R2**: actual same-machine loopback HTTP with isolated Chromium pages, PNG/JPEG payloads, separate source/display contexts, real WebGL2 RTX4060 and WebGPU NVIDIA Lovelace adapter. 480 formal clicks; P95 single/four shared-screen ranges about 70–83 ms WebGL2, 53–81 ms WebGPU. Four same-renderer screens share one fetch/decode/upload, but separate renderer contexts each transfer/decode; same source and revision coalesce collection. For four screens, WebGL2 P95 RAF 5.7 ms frozen vs 11.1 ms active (failed 10% world-frame budget). Cadence experiment shows actual ~5 Hz reduces WebGL2 P95 to 5.7 ms, while source-change visibility P95 grows 108→236 ms; WebGPU does not demonstrate consistent frame benefit (108→251 ms freshness). The corrected measurement has exactly one render per counted RAF; the rejected double-present record is not a passing baseline. Preserve lossless text, explicit operation refresh and demand-driven capture. Not cross-host LAN/WAN, sustained video performance or general GPU ranking.
- **R3**: registered role, world session and grant generation verified separately from visible screen; one live writer per terminal, dispatch-time recheck, no blind repeat of unknown externally issued effects. 37 E2E checks, four targeted files / 22 tests, two independent agents made 4/4 correct synthetic selections. The two ordinary browser contexts receipt 0/0 resources after cleanup; world undo/redo/restore/replay leaves external business logs unchanged. The automated human-side handoff is not a human usability study; local in-memory quarantine and receipts do not prove crash recovery or exactly-once in real third-party systems. File handoff in live.mjs is only a trusted-test observation channel, not OS security isolation. No arbitrary browser navigation, personal account, remote paid environment, or new production actor MCP endpoint was validated.

## Relationship to main

The production boundary is already maintained separately: [workspace and control](../../../sdk/extras/workspace.js), [display](../../../sdk/extras/display.js), [local browser/HTTP providers](../../../services/workspace-providers/), [control regressions](../../../tests/integration/workspace-control.test.js), [HTTP grants tests](../../../tests/integration/workspace-http.test.js), [digital workspace tests](../../../tests/integration/digital-workspace.test.js), [display ownership tests](../../../tests/integration/display-input-ownership.test.js), and [digital workspace example](../../../examples/digital-workspace/README.md). Those implementations must remain authoritative. Empirical transport/cadence tradeoffs and the synthetic denial/receipt experiments are the reason to keep these fixtures, not to replace the newer runtime or add parallel public APIs.

## Reproduce only against the historical base

The original harness relative paths expected examples/workspace-screen-r1, examples/workspace-screen-r2 and examples/workspace-control-r3 at repository root. The archive stores them byte-for-byte in source/ but intentionally does not execute them in place against current main. The base revisions are available in its ancestry; neither the old product worktree nor a historical remote branch is needed.

From the current archive root in PowerShell:

    $archive=(Resolve-Path dev/experiments/workspace-research/source).Path
    git worktree add --detach ../AgentScape-workspace-r1-frozen fed3e07ffbd529ad4a9f1882e27db2f768f3f4c2
    Copy-Item "$archive/workspace-screen-r1" ../AgentScape-workspace-r1-frozen/examples/ -Recurse
    Push-Location ../AgentScape-workspace-r1-frozen
    npm ci
    node examples/workspace-screen-r1/probe.mjs
    Pop-Location

For R2/R3 use an independent detached worktree of 9e29e2e3130463d4b54d29ab9f0c0717d79f2fae, copy each of the three archived source directories into its examples/ directory (R2 uses R1's synthetic HTML), then install pinned dependencies there. From that worktree:

    node examples/workspace-screen-r2/probe.mjs
    node examples/workspace-screen-r2/probe.mjs --webgpu
    node examples/workspace-screen-r2/probe.mjs --cadence
    node examples/workspace-screen-r2/probe.mjs --cadence --webgpu
    node examples/workspace-control-r3/probe.mjs

Original R3 live.mjs provides an optional 90-second trusted-test window for two independent observers; do not use it for real permissions or private content. R2 performance requires an approved exclusive local GPU window and the same browser/backend; read adapter receipts rather than trusting arguments. No additional dependency or automatically executed test is added by this archive. Do not commit temporary outputs, screenshots or generated proof files. Archive consolidation does not rerun the historical browser/GPU experiments.
