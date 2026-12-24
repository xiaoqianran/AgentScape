# AgentScape codebase simplification and reliability review (2026-12-24)

Baseline: `33079bdb0b137e14ab4d98a156916f78f0ee8a07`. The baseline main checks and four remotes were green. The requested simplification target is approximately half of handwritten source, not a license to remove working features. The owner specifically retained the legacy home prototype (`/?prototype=1`) and its compatibility tests.

## Measure real source

Run `node dev/source-footprint.mjs <commit>` for a reproducible Git-based count of nonempty lines (including comments, CSS, and scene content), excluding tests, fixtures, generated paths, build output, vendored files and examples. It does not treat moving code to another package, minification or generated replacement as genuine simplification.

| Baseline category | Nonempty lines |
| --- | ---: |
| Runtime, SDK, adapters and services | 58,027 |
| Studio | 25,147 |
| Observatory | 8,335 |
| Home UI, including retained prototype | 8,983 |
| World content | 15,290 |
| Total | 115,782 |

The prototype alone has 41 exclusive source files (7,988 lines). It remains an explicit research route, not dead code. The world content includes real procedural assets, including 6,801 lines of magic-cabin content; deleting or compressing these would not simplify the engine's implementation. Even deleting *all* home, Observatory, and world content (which would remove user-visible functionality) accounts for only 32,608 lines, well short of 50%.

## Maintainable architecture

| Boundary | Shared implementation | Preserve |
| --- | --- | --- |
| Native and managed scenes | WorldRuntime, physics, navigation, object query contracts, SceneFacade | Host Object3D identity and ownership; managed transactions and save semantics |
| Physics | Shared pose/shape/diagnostic contracts and carry collision checks | Real Rapier and Jolt implementations and solver-specific verification |
| Assets and worlds | Trusted built-in resolution, portable resource validation, content-addressed bytes, evidence contract | Asset compilation versus independent world/solver acceptance |
| SDK and remote | Canonical operation catalog, validation and authorization; exact replay; safe partial transform | Existing full transform API, explicit legacy compatibility, native local operations |
| Studio and Observatory | Shared selection/state, telemetry, lifecycle and rendering factory | Scene editor vs dedicated engineering labs, physical backend comparison and experimental rendering probes |
| Plugins and Extras | Shared synchronous result checks, resource release; one BVH per shared geometry | Scope ownership, explicit cancellation, native scene and geometry ownership |

Prioritize consolidation at boundaries that actually share semantics. Do not replace auditable explicit code with a large generic abstraction merely to reduce lines. A 5–10% longer-term candidate budget should be validated by incremental vertical migrations, not promised as an achieved reduction. Keep the old prototype, independently useful examples, public API and test coverage. Integrate only changes backed by behavior tests.

## Bugs covered by this round

- Owner isolation and active-world create/restore request replay; dynamic pose partial update without restoring stale physics coordinates; validated request envelope and read-timeout diagnostics. Old servers and Studio do not promise atomic physics pose patch: use explicit legacy full-transform opt-in or upgrade/choose offline managed operation.
- Packaged built-in cabinet load and trusted byte access in Node/MCP, portable identity/collision checking and repeated imports; checkpoint schema and sleeping-state validation.
- Native mesh-bounds relative geometry guard, ownership boundary and controlled rebuild; reconcile snapshot/read/verification boundaries; block reentrant frame/step. Raw vertex buffer changes must use `needsUpdate` or explicit rebuild.
- Core async callback failures, subscription ownership and reentry; public action cancellation lifetime; PointSnapshot synchronous filter and reentrancy; finite trail data and particle teardown; shared geometry BVH refit.
- Commerce order and reserved inventory reference lifecycle; generation task cache monotonicity and atomic validation; generation permissions and exclusion of irreversible asset operations from world atomic batches.
- Studio stale undo/redo entries and consistent paginated object selection; preserve unresolved overrides and never silently operate on a replacement object.
- Observatory serial lab activation and stale asynchronous render-probe results, shared telemetry and scenario visual cleanup.

## Unchanged boundaries

Snapshot readers under sustained concurrent writes may exhaust bounded retries and return a revision conflict instead of inconsistent data. Managed checkpoints restore exposed body state and fixed clock, not exact solver contact caches. Native independently animated subtree collider geometry is not automatically rebuilt each frame. Multiple actors still need distinct explicit alternative destinations; scripted agent regressions are not an LLM benchmark. No paid GPU or external model use in this round.
## Integrated source accounting (before final acceptance)

Product tree `8e9596f8` (follow-up `911f8f0d` changes only the browser test locator) yields 115,917 nonempty source lines: +135 (+0.12%) relative to baseline. Runtime/SDK/services: 58,290 (+263); Studio: 25,107 (-40); Observatory: 8,247 (-88); world and home content unchanged. This is not a 50% reduction. Isolated refactoring measurements included Studio -222 nonempty lines, native -43, remote -9, and asset path -1. Necessary regression safeguards offset the savings; no test was deleted and no feature removed. Shared-geometry BVH consolidation removed repeated *runtime structures*: 80 Mesh instances of the same 3,968-triangle geometry now share a single tree, with measured construction 77–86.9 ms → 7.0–7.16 ms (about 11× on PC2), not a general GPU or render FPS claim.

## Independent component checks

- Native runtime: lifecycle regression tests, related native/physics integration, all three type checks, actual Node dist smoke with collider rebuild and old ray cleared.
- Remote: genuine HTTP owner and 256-failed-create pressure test, falling object partial quaternion update preserving the solver's actual position; Python 183/183; explicit old-server fallback tested.
- Assets: actual built MCP HTTP save to file and separate Node SDK restore of four rigid bodies and cabinet articulation; repeat import; renderOnly has no collider. Managed checkpoint schema regression.
- Core/Extras: independent installed consumer and strict Node process, shared BVH refit, async/reentrant lifecycle cases; 14 targeted new checks and smoke evidence in [Core/Extras hardening](core-extras-hardening-2026-12-24.md).
- Commerce/Generation: 166 broad regression checks in one run, 42 focused final checks; real HTTP MCP order fulfillment; local stub Connector only, no model inference.
- Observatory: 132 existing suite cases after telemetry and resource consolidation; new teardown race reproduces 2 calls before the fix and 1 afterward; targeted probe regression covers stale disposal, duplicate in-flight requests, and replacement scene isolation.
- Studio: unit/integration, type checking, actual Vite build, Chromium workflows, and specific stale-history regression. See final integrated suite results below.
## Final integrated acceptance on PC2

Product source tree `8e9596f8` / test locator `911f8f0d`:

- Architecture, assets, actual world viability, all three TypeScript checks, generated operation reference: exit 0.
- Full offline Vitest: 653 files, 3,438 passed, 4 skipped, 1 timed out in the unchanged CI Git merge fixture (5-second default threshold under concurrent Windows load). Isolated retry with the original timeout passed all 5 tests in that file, including the merge case in 3.986 s. Thus all 3,439 executed unique cases ultimately passed; this is not a single-run all-green claim. No test timeout was relaxed. The two external model/provider tests were excluded.
- Python client, including real loopback MCP: 183 passed.
- Vite production build: exit 0. Existing bundle size warnings are not errors.
- SDK install and package boundaries: both passed, actual isolated npm install, 44 offline libraries, independent Core consumer, installed Studio HTTP CLI, native Three.js attach/detach and physics, fresh process state/asset restore and JS/GLSL multi-file projects. Packed Core/Engine/Studio each verified; no npm publication.
- Real Chromium SwiftShader: 53/53 in 6.1 min across 15 spec files. This includes preserved home prototype and responsive layout, real MCP/Studio pairing, Native host/physics/overlay, starter, semantic workshop, style package, Observatory labs, product workspace, and 300-object stale-history/paginated-selection regression.

All product modifications are included in a single integration branch. No user-owned worktree or unrelated branch was changed. No real LLM generation or paid GPU test was requested or executed.