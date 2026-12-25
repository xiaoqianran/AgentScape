# AgentScape independent package boundaries — 2026-12-25

Basis: main `9e29e2e3130463d4b54d29ab9f0c0717d79f2fae` (PR #77), followed by six separately reviewed worktrees. The three already published packages remain at 1.1.0; all the new package paths are source-only previews. No external model generation, paid Modal deployment or hardware GPU job ran.

## Task-to-delivery map

- F01–F06: previous real archive, install and dependency budgets retained; optional SDK package acceptance now exercises separately packed consumers in CI.
- F07–F12: previous manifest/lifecycle, capability discovery, cancellation and extension codec compatibility retained; installed Core + external plugin verified with stable and exploratory Three.js revisions.
- Phase 3 (1–2): independent authenticated scene MCP service, GLB asset compiler and TypeScript compiler; no second world protocol or execution bypass. Full Engine retains original server, authoring, assets and APIs. Scene service defaults to disabled code execution; missing optional compiler/texture decoder is explicit.
- Phase 3 (3–4): isolated Fiber/Vite adapter and Gaussian renderer. Original full Engine remains compatible, and adapter packages do not require installing it. Real R3F Canvas mount, source hint and unmount; real WebGPU render-target readback showed 0 → 846 → 0 lit pixels, software SwiftShader, not a hardware FPS claim.
- Phase 3 (5–7): independent Rapier, Jolt and Recast packages using a single Runtime host. Default Transform only. True runtime physics fall and Recast navigation; Jolt lacks triangle-mesh collision support in this API, explicitly rejects it. Legacy private preview subpaths require the corresponding provider tarball; old public Engine API unchanged. Optional center-index candidates use frozen coordinates; exact query semantics retained. This is not a full GPU/BVH substitution.
- Section 10: independent release selection and same-commit artifact verification, read-only dependency update PRs, minimum/stable/experimental latest Three consumer lanes, solver comparisons and exact tested solver versions. Three r187 remains supported; r188 passed the specific Core+plugin+Display exploratory consumer, not a general support declaration.
- Sections 5/10: same CAS format and validated world preparation transaction in Runtime and Engine, optional delivery lock binding npm lock bytes to world root, strict malformed hash checks. Runtime archive supports blank/procedural builtin assets; unsupported environment/external GLB fails closed. Lock verifies integrity, not authenticity, package execution or exact solver checkpoint. Local linked source integrity still needs separately pinned project versions.
- Phase 4: independent authorized HTTP PNG and browser sessions, local desk demo with fail-closed ownership, cancellation, read-only guest, click→remote frame change, reload without reconnect and session-loss placeholder. Borrowed camera texture restores original material; Modal CPU deployment template verified locally only (not deployed).

## Independent consumer evidence

| Product | Installed packages incl. product and dependencies | Regular file bytes | Compressed tarball bytes |
|---|---:|---:|---:|
| Core (with host Three and independent plugin) | 3 | see final results | 17,440 |
| Full Engine (prior PR #77 baseline) | 85 | 267,611,031 | 18,948,779 |
| Connect (prior PR #77 baseline) | 14 | 15,458,413 | 14,977 |
| Scene MCP server isolated | 18 | 61,303,233 | 863,270 |
| Asset compiler isolated | 23 | 54,487,294 | 44,005 |
| Code compiler isolated | 29 | 55,029,540 | 1,299,616 |
| Gaussian adapter isolated | 6 | 62,654,815 | 25,114 |
| Fiber adapter isolated (before host UI installed) | 5 | 4,922,582 | 5,509 |

Package bytes versus installed bytes are different metrics; figures above are individual agent clean-consumer measurements on Linux, with official full Engine and Connect comparison from prior PC2 run. No runtime memory/throughput claim. The final integrated test below records the authoritative measurements from the combined source tree.

## Final integrated verification


Tested integration tree `087dbdd32bb57b30c32b98f9a82551307b0ef935`, Linux x64 Node 24.24.0 / npm 11.21.3. Root `npm ci` installed 796 packages and built 44 offline libraries. All checks exit 0:

- Offline Vitest: 673 files, 3528 passed, 4 skipped, 0 failures (138.83 s); excluded two configured live provider suites.
- Repository architecture, assets, world viability, all three TypeScript checks, production build, complete SDK consumer and SDK boundaries.
- Python SDK: 177 passed, 7 skipped (no Python SDK source changes).
- `npm run sdk:verify:extensions -- --browser` and explicit `--webgpu` optional render adapter acceptance passed. Official Playwright Chromium CDN unavailable in this environment; headless Chromium 158 used for real tests, with local path not committed.
- 16 actual browser regression cases (Home, NativeScene, original prototype editor) passed, 1.9 minutes; local failure-video recording disabled, no test assertions changed. CI retains standard Playwright configuration.
- Main release-plan dry-run from exact prior `9e29e2e3`: unchanged versions; no upload.

Integrated provider installation measurements (regular file bytes): bare Runtime 4 packages / 30,450,639 B; Rapier-only 6 / 45,519,701 B; Jolt-only 6 / 77,206,817 B; Recast-only 8 / 32,724,428 B; all 12 / 94,549,668 B. Runtime tarball 221,648 B (unpacked 929,635 B), Rapier 8,087 B, Jolt 12,409 B, Recast 11,030 B. Independent archive with its lock reopened 1,825 B world. 120 ticks: default cup remained at 2 m; Rapier −0.00004458 m; Jolt −0.00001435 m; Recast independently resolved a route. Exact solver versions Rapier 0.21.0, Jolt 1.1.1, Recast 0.44.0.

Integrated scene MCP 18 packages / 61,309,946 B installed / 865,746 B packed; all five actual scene-server/optional compiler/GLB/TypeScript checks passed. Asset and code compiler sizes unchanged from the independent run. Authenticated Connect reproduced 14 packages, exact same client source as Engine, create/inspect/owner and revision rejection. Gaussian and Fiber measurements unchanged. Full compatibility tarballs: Core 17,447 B; Engine 18,956,507 B; Studio 52,867,532 B. Core's independent plugin acceptance measured 17,440 B / zero ordinary dependencies; no Core source changes. Scene server/Runtime archives remain separate choices, not a claim that full Engine has shed its compatibility dependencies.

Real Chromium HTTP desk: frame hashes `0ec0cafa…` → `0d288cc5…`; read-only guest unchanged, render changed, reopen did not fetch remote frames, closed-session placeholder shown, zero page errors. No Modal invoked. Optional render target readback `before=0, shown=846, after=0`, same host mesh, no errors. Browser tests use software rendering; no RTX FPS claim.

## Remaining boundaries

The official complete Engine package is intentionally still the backwards-compatible combined bundle, while the independently installable local paths avoid its cost. Provider previews and compiler/server paths are private; publishing them independently would require explicit release and compatibility review. Remote browser example has a deterministic preconfigured content server, not arbitrary third-party browsing or unrestricted Agent code execution. The Modal CPU template is opt-in and hasn't been deployed. All roadmap plugin/application examples (robotics, XR, multiplayer, specific Agent personalities etc.) remain optional future products, not embedded Core functionality.
