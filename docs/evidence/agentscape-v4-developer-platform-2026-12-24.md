# AgentScape developer platform acceptance (2026-12-24)

Baseline: main `a32b305fbf767f7a30ac6f5eaefc3543a364e3e9`.
Verification on PC2, Node 24.24, Python 3.12, RTX 4060. No external model or paid GPU jobs.

| Roadmap | Delivered | Explicit boundary |
|---|---|---|
| Native SDK | `getObject(idOrObject)`, idempotent unbind, stale/reused actor identities and original host resources protected | Managed entities still use managed lifecycle; no forced conversion to JSON |
| CLI / MCP | 29 canonical owner operations (25 scene profile), 64 MCP owner tools, real body/transform observations and navigation preview/diagnose/move | No raw solver setters and no route reservation; navigation completion must be verified |
| Real-time | `POST /world-events` authenticated NDJSON, Node `watchRevisions()`, CLI `world watch`, Python `watch_revisions()` | 128 retained revisions, 8 readers/world, explicit snapshot reset, no durable events, Studio/physics-frame stream or automatic edit replay |
| Core plugins | Scoped synchronous cleanup, reverse-order teardown, installation rollback for registered resources, rejected async hooks consumed safely | Trusted host code; no plugin marketplace, arbitrary asynchronous rollback or sandbox |
| Python | Dynamic catalog, typed receipts/errors, snapshot, replay/transaction, fixed steps, streaming | Existing connector generation API/CLI preserved; no new dependency or publish |
| Scale | [Real mixed, dense GLB/rigid-body and hardware WebGL tests](mixed-world-2026-12-24.md), static instance control with exact pixel equality | 10,000 repeated small assets, not unique heavy models or guaranteed 60 FPS; static control not production batching |
| Reference | [Developer API](../developer-api.md), [generated operation reference](../modules/world-operation-reference.md), executable remote example and drift test | Source capabilities may be ahead of published packages |

## Reproducible acceptance

- `npm run architecture:validate`, `npm run assets:validate`, `npm run world:viability`, `npm run typecheck`: all exited 0.
- Offline repository regression: `node node_modules/vitest/vitest.mjs run --exclude tests/e2e/generated-cup-runtime-e2e.test.js --exclude tests/agent-host/dsh-live.test.js --maxWorkers=6` exited 0. The two named online-dependent files were excluded; offline tests include real authenticated HTTP, Studio pairing, replay/permissions, backpressure, native/core plugin and contract checks. The bounded command log did not retain the final numeric Vitest summary.
- `AGENTSCAPE_TEST_WORLD_MCP=1 uv run --directory sdk/python --frozen --extra dev pytest -q`: **182 passed**, including actual Python runtime calls, full/scene catalogs, navigation, subscription, snapshot and transaction recovery. Compileall and wheel/sdist build passed. Runtime CI now runs real Python↔Node tests using its existing Node setup.
- `npm run sdk:verify:packages`: all three packages built and packed; separate clean Core consumer install passed. Package sizes: Core 9,625 bytes (9 files), Engine 18,866,098 (680), Studio 52,854,488 (465). No version/tag changes or publication.
- Built Engine `dist/mcp.js` real loopback: 64 MCP tools, 29 operations, CLI object edit → live subscription receives 1 revision; solver physics observation and actual route execution verified; explicit world close passed.
- Targeted Chromium (SwiftShader) browser acceptance: 4/4 passed (49.1 s): paired Studio MCP edits and restoration, native animated object binding and host GLB simulation/detach. Hardware performance is reported separately in the benchmark.

## Performance interpretation

The mixed browser case (10,000 roots, 2,500 dynamic bodies) measured combined P50 28.0 ms / P95 47.6 ms; dense (10,000 bodies) P50 44.1 / P95 77.2 ms. Both are not 60 FPS. Separate static repeated cabinet control reduces 20,000 draw calls to 2, median render+readback 29.6–30.5 ms to 2.4–2.6 ms, with 230,400 exact matching pixels in both run orders. This shows repeated-static-asset batching potential, not a general runtime speedup.

Local development does not establish reverse-proxy production streaming capability. A deployed proxy must forward the sibling route with owner authorization and buffering disabled.
