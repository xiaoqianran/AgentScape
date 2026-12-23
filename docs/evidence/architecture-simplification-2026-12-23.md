# AgentScape architecture simplification: verified scope

Baseline: `8feb8c8d449515ffbd370919f7cd0201d4b2e581` (#51). The goal is less code **for the same externally observable behavior**. Removing tests, examples, world content, browser backends, documented entry points or moving code into generated files does not count.

## Denominator and result

Count non-empty lines in tracked `.js .jsx .mjs .cjs .ts .tsx .py .css .html` under `apps application modules foundation services sdk api MCP-StarBay`. Exclude path components `test tests fixtures __tests__`, `test_*` basenames and `.test.` / `.spec.` files. Do not count test, docs or fixture additions as new product code (but keep and run them).

| Product path | Baseline lines |
| --- | ---: |
| apps | 51,668 |
| modules | 50,090 |
| application | 11,643 |
| sdk (non-test) | 3,353 |
| foundation + services + api + MCP-StarBay | 1,113 |
| **Total (871 files)** | **117,867** |

Use `git ls-files` on each commit (not directory sizes); sum `bool(line.strip())` for the above files. Whole-repository source baseline by the same extensions is 211,283 nonblank lines; it includes 68,084 test, 16,225 dev and 8,566 example lines. These are not disposable product code.

| Independently reversible slice | Before | After | Removed |
| --- | ---: | ---: | ---: |
| Three v1 asset stores including their new shared code | 224 | 141 | 83 (37.1%) |
| Five Observatory lab controllers including their new shared code | 972 | 570 | 402 (41.4%) |
| Refactor subtotal | 117,867 | 117,382 | 485 |
| Repair existing AgentTools fixed-step adapter | 117,382 | 117,383 | −1 |
| **Whole product (final)** | **117,867** | **117,383** | **484 (0.41%)** |

A literal 50% reduction requires 58,934 lines, leaving 58,450 after the refactors and repair. We found no evidence for deleting that much without withdrawing capabilities. No runtime speedup is inferred from this count.

## What actually converged

- Manifest and library stores share v1 database opening, out-of-line record keys, cloned records, commit/abort handling and per-operation connection lifetime. The compiled-bytes store reuses only database opening: its lazy streams, registered sources, byte budget and metadata keep separate ownership. No IndexedDB version, key, table name, persistence format or caller import changed.
- Five live labs share viewport setup, rendering cadence, loop, checkpoint/replay and disposal. They still own distinct scenario contexts, debug overlays and telemetry; PhysicsCompare manually drives PhysicsLab frames. The `legacy` flag is not proof of dead code: WorkspaceRegistry / direct lab URLs still activate these labs.
- The new store unit test distinguishes transaction completion from queuing a request, abort from memory fallback and copy from alias. The Chromium compatibility test creates three v1 databases with raw IndexedDB APIs **before** using the actual persistence modules. Existing production asset import/workbench tests cover integrated behavior. The lab browser test checks the old canvas detaches, exactly one new canvas exists, ten steps advance and a checkpoint can restore the frame.
- Validation in a fresh Linux clone: 348 asset/Observatory unit tests in 75 files, architecture boundaries, and all three TypeScript builds passed. A regression test on the exact #51 baseline first reproduced `this.context.step is not a function` in AgentToolsLab. The fix delegates one runner tick to the existing interaction context’s `advance(1)`; the same test now checks ten physical and interaction updates, not just a clock increment. The production-browser checks are separate and must be green before merge. Earlier Windows PC2 terminal results for the browser suite were not recovered; do not treat them as a pass.

## Next candidates and stop conditions

1. **Persistence, next:** eight IndexedDB owners were identified in the baseline. Review open/close/error handling, not a universal transaction facade. Authoring has versioned transactions, optimistic revisions and blob blocks; preview has conditional writes; artifacts have multi-store atomicity; overlays have checkpoint semantics. Add upgrade/blocked-open/abort/competing-writer fixtures before moving a second owner.
2. **Studio / MCP / SDK:** browser and headless transports already fan into SceneFacade / WorldRuntime. Similar method names are not proof of duplication. Actor-only visibility, session identity, paused jobs and manual headless stepping differ; only small pure value adapters look immediately interchangeable. Check candidate adapters with cross-host replay and error parity before combining.
3. **World content and public artifacts:** the Suzhou standalone shell (~604 lines) has no first-party HTML entry point but the SDK build recursively distributes its modules and its README references it. Keep until the published subpath contract is verified. Magic Cabin's 6,801-line contents file encodes live authored data. Rapier and Jolt implement distinct backends, not duplicate substitutes. Do not delete any of them for a percentage.
