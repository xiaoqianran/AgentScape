# AgentScape developer reliability acceptance (2026-12-24)

Baseline: the released v1.0.1 commit `ad4b14ea92d9e75293d57d7259576e76e96bf6cb`. Five independently tested implementation areas were integrated without changing published versions. Local execution: PC2 Windows, Node 24.24.0, existing locked dependencies and Chromium with SwiftShader, independent test services and temporary storage.

## Changes and evidence

| Area | Confirmed behavior |
| --- | --- |
| Core lifecycle | Late action completion is rejected if object/action identity changed or session disposed; rejects explicitly async plugin installers before executing, isolates reader/availability failures, reports cleanup failures. Host callbacks remain cooperative, not arbitrary side-effect rollback. |
| Native lifecycle | Removed physical object no longer leaves a collider; supported fixed pose changes synchronize; unsafe transform/detach during actions fails closed. Unsupported non-unit scale/complex fixed articulation requires rebind. Collision callbacks are isolated. Non-finite spatial positions are omitted; query scopes can include managed roots. |
| Remote | World creation replays exact optional owner-scoped request IDs, including concurrent/discarded responses; optional idle TTL releases worlds; prepared write envelopes replay safely. Bounded task waiting, structured schema paths, Python parity and agentscape-python alias. No automatic replay of ambiguous writes or simulation-frame stream. |
| Persistence | Portable resource budget is explicit; CAS is recommended beyond 32 resources. Explicit render-only derives a visual asset rather than changing legacy minimum level. Supported simple managed bodies can be checkpointed and restored into a new scene. |
| Studio | 300 meshes plus camera discovered, paginated and searched; edit of Audit299 and undo/redo verified. 1,050 meshes plus camera correctly reports 1,024/1,051, rather than silently omitting objects. Bounded 1,024 managed/4,096 scan/24 depth/4 scenes; JSON export budget displayed. |
| Performance | Opt-in root-position snapshot; live query default unchanged. See [point-snapshot evidence](point-snapshot-2026-12-24.md). |

## Physics checkpoint experiment

Real simple dynamic cup, starting y=5, simulated 10 fixed ticks, serialised with saveCheckpoint(), restored by AgentScape.open({checkpoint}) in another process: both tick 10, y=4.8603434562683105, vertical velocity -1.6349996328353882. After another 5 ticks both y=4.688327789306641. Angular velocity and sleeping state tested. Incompatible or corrupted input rejected. Ordinary save and CAS still have their existing portable semantics. The new format is explicitly exact:false; not a whole-solver deterministic dump or arbitrary agent/constraint checkpoint.

## Integrated regression

- Generated offline libraries, repository/domain/convergence/planning validation, asset validation, world viability, all three TypeScript checks and generated canonical operation reference passed.
- `node node_modules/vitest/vitest.mjs run --exclude tests/e2e/generated-cup-runtime-e2e.test.js --exclude tests/agent-host/dsh-live.test.js --maxWorkers=6`: 649 files, **3405 passed / 4 skipped / 0 failed**. The two externally dependent files intentionally excluded.
- `AGENTSCAPE_TEST_WORLD_MCP=1 uv run --directory sdk/python --frozen --extra dev pytest -q`: **183 passed** (real loopback included).
- `npm run sdk:verify` and `npm run sdk:verify:boundaries`: passed; isolated installation of Core/Engine/Studio/Extras, actual Vite build, native attach/detach, worker/MCP and cross-process project save/restore. Three npm boundaries and external strict TS verified.
- Real Chromium production preview on dynamically allocated loopback port, 24/24 passed (native scene, real MCP, starter, paired/automatic Studio, semantic workshop, style export/import, external HTML discovery/undo/redo, corrupt world package rejection).
- Point-snapshot A/B on 10,000 Groups: 100 nearest + 100 radius queries, live 210.654ms vs 9.482ms including refresh, 22.2x in this specific scenario; 4,200 identity/order comparisons across sizes. CPU only, no GPU or per-instance physics result.

No claims about unrestricted input compatibility, real model providers, deterministic whole-world replay, per-instance physical semantics, or 10,000 dynamic objects at 60fps.
