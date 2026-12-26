# CI checks and browser partitioning

All existing check names, six browser contexts, timeouts, one Playwright worker, no retries, release checks and protection settings are retained.

| Event | AgentScape Check |
|---|---|
| Feature-branch push | No full workflow or mirror. Open a PR or use manual dispatch when standalone verification is needed. CNB1/CNB2/GitCode mirror the merged main and pushed tags only; deleted refs and manually selected feature branches are not mirrored. |
| Pull request | Full by default. Only regular non-executable additions/edits of report Markdown under docs/archive/history, docs/archive/research, docs/evidence or dev/benchmarks; JSON under docs/evidence; and named *-samples.csv under dev/benchmarks can skip browser execution. Runtime, packaging, audit, three test groups, Python SDK and asset compiler still run. Six browser checks log the reason and complete without installing/running Chromium. |
| Main push, tag push, manual dispatch | Full on every change, including documentation. The existing SDK release gate/artifact remain main-push-only. |
| Reverse sync actually advanced GitHub main | A distinct repository event requests full checks for the expected tip. See [CNB synchronization](cnb-github-sync.md). |

PR classification reads the **actual tested merge tree** against its verified first parent. Both parent SHAs must match the event. Only the classifier read from the verified base commit may grant a shortcut; first introduction or extraction/execution errors force full checks. Empty/ambiguous diffs, missing history, failed reads, unexpected file modes, renames or deletions default to full. Runtime/platform code, examples, tests, dependencies, lockfiles, executable benchmarks, decision records and any path not explicitly recognized also take the full path. No top-level PR path filter; no extra service or new credential.

## What the previous runs measured

Identical feature HEAD triggered both [a push](https://github.com/xiaoqianran/AgentScape/actions/runs/51340951174) and [a PR run](https://github.com/xiaoqianran/AgentScape/actions/runs/51340958362). Removing one duplicated full check avoids approximately one run's runner-time per such update, not half of all repository CI. One [main reference run](https://github.com/xiaoqianran/AgentScape/actions/runs/51346583577) used 58.85 cumulative job-minutes, including 50.55 browser minutes; first job start to last completion was 11.0 minutes. These are observed durations rather than a bill. Docs-only PRs can avoid most of the browser portion but still allocate six small checkout/classification jobs; actual savings depend on runner startup, caches and minute rounding. Main still runs in full.

`dev/browser-timings.json` uses six `test-results/browser/results.json` artifacts from that same run (commit 4ec8ab1a). Sum individual result durations per spec, not wall time or shard setup. The inventory is **167 discovered tests in 86 files: 164 passed, 3 skipped by existing test conditions**. No test or skip was edited. The old partition with these measured test weights spans 341.0–581.2 s; replaying the same weights on the new partition gives 439.0–441.4 s. That is an estimated 24% drop in longest test-body load, not a promised wall-time or runner-cost reduction. Use fresh hosted runs to judge actual balance; new specs always get the existing median fallback. No cross-run build artifact or reduced check scope for changes in shipping code.

Methods: `node dev/browser-shards.mjs plan 6`; after `npm ci`, compare unsharded Playwright --list with `node dev/browser-shards.mjs list N 6` for N=1..6. Run `vitest run tests/core/ci-browser-scope.test.js tests/core/browser-shards.test.js tests/core/npm-release-artifact.test.js` to check the merge classification, dispatch boundary and release artifact policy. The authority to change required status checks is not needed and no repository settings were changed.


## Affected CI: advisory only

For each PR, the existing Runtime job prints **one candidate plan** (`scope`, `reasons`, `workers`) to its job summary. It uses the code in the tested merge, so even the introduction PR can review it. It cannot select, skip or approve a job; a missing report changes no gate. The **separate, trusted base** browser classification remains the only active shortcut. There is no new job, dependency, secret, nightly run or branch-protection change.

These are reviewed ownership/consumer rules, not a general JavaScript import analyzer. The unit of selection is an **existing worker**, not a guessed individual Playwright scene:

- Preserve Runtime even for reports: it owns architecture, build, security, SDK packaging and the real Python-client/Node-owner MCP test.
- Python SDK implementation/tests: Runtime and Python SDK. Python asset-service source/tests: its service tests plus the JS build, package/GLB consumers and browser suites. SDK manifests, locks and cross-language schemas are not leaf changes.
- Optional host backends, Studio/Life and JS test fixtures: keep all JS workers, including both Pi/DSH installations in core, real consumers and all six browser shards. An isolated Vitest test edit selects the three unit suites plus Runtime; an isolated browser spec selects all six shards plus Runtime.
- Union selected workers for mixed known changes. Return **full** for an unknown file, shared fixture outside the allowlist, engine core, config/lock, delete, rename, executable change or unverifiable merge. Main, tags, release and manual/dispatch jobs do not consume a narrowed plan.

**Replay a real PR** from a clone containing the original merge and both parents:
```sh
node dev/ci-browser-scope.mjs --replay "$(git rev-parse 39b0a46f)"
```
At main `39b0a46f`, a first-parent replay of 26 historical GitHub PR merges (#70–#102, non-contiguous) proposed **23 full and 3 narrower** (#89, #100, #101). Against the *current* 13-worker PR layout this is 332 vs 338 worker selections: those three omit only the standalone Python SDK and Python asset-service workers. All 26 retain six browser shards. This is a planning comparison, **not measured time saved**, proof of zero missed failures, or a claim that historical workflow layouts were identical.

**Promotion gate:** retain full CI while comparing candidate skips to actual failures (including previously red PR heads, not only merged green commits). Audit downstream consumers before widening a rule. Enable only validated leaf rules using a base-trusted immutable plan, an always-running aggregate gate that fails on a missing/failed/cancelled **selected** worker, and full main/release coverage. Add periodic full verification before widening enforcement if main stops running in full. Rollback means ignoring the plan; this phase already does.

### Replay of failing PR heads

At main `47529558`, the latest six failed AgentScape Check PR runs since December 23, 2026 were sampled. For each, read the exact checked-out merge SHA and both parents from its Runtime job log, fetch that object into an isolated Git repository, and run `ci-browser-scope.mjs --replay` (not the current PR head or a newly constructed merge).

| Failed run | Tested merge (SHA prefix) | Candidate workers | Actual failed worker retained |
|---|---|---:|---|
| [51927846496](https://github.com/xiaoqianran/AgentScape/actions/runs/51927846496) | `25e6b064` | 13/13 | Tests / world |
| [51823056470](https://github.com/xiaoqianran/AgentScape/actions/runs/51823056470) | `3768ae58` | 11/13 | browser/5 |
| [51706826463](https://github.com/xiaoqianran/AgentScape/actions/runs/51706826463) | `31d38b69` | 13/13 | Tests / world |
| [51702421857](https://github.com/xiaoqianran/AgentScape/actions/runs/51702421857) | `db3c38b4` | 13/13 | browser/4 |
| [51566352235](https://github.com/xiaoqianran/AgentScape/actions/runs/51566352235) | `a9b79d9f` | 13/13 | browser/4 |
| [51259277640](https://github.com/xiaoqianran/AgentScape/actions/runs/51259277640) | `33213f62` | 13/13 | browser/5 |

All six known failing workers remained selected. The one narrowed plan omitted only the standalone Python SDK and asset-compiler service workers. These observations supplement the 26 merged-PR replays; they are not sufficient evidence to activate every candidate rule, particularly browser selection.

## Reduce test work before removing checks

The [#104 PR run](https://github.com/xiaoqianran/AgentScape/actions/runs/51929463764) had six software-rendered Chromium shards with about 52.1 cumulative runner-minutes. Its 189 successful test durations from job logs sum to about 47.4 minutes (91%; log durations are rounded). Build reuse is secondary until archive creation, transfer and restore cost is measured. [n8n's CI](https://github.com/n8n-io/n8n/blob/master/.github/workflows/ci-pull-requests.yml) demonstrates dynamic matrix selection and build-artifact reuse; [Three.js's deterministic screenshot tests](https://github.com/mrdoob/three.js/blob/dev/test/e2e/README.md) demonstrate reducing rendering noise. Do not freeze global clocks or animation frames in AgentScape's interactive, lease or physics tests.

For the observatory **delayed GLB / collision** test only, compare the same 1440×1000 CSS viewport with raster DPR 1 versus 0.5, using real software-rendered WebGL and the same route, 900 ms minimum delay plus observed physical entry, and fixed-step physics. The normal full-resolution round-trip test is unchanged.

| Setting | Test-body time, ABBA order (s) | Mean |
|---|---:|---:|
| DPR 1 | 47.169, 45.685 | 46.427 |
| DPR 0.5 | 22.028, 19.284 | 20.656 |

Four paired cloud runs passed; 25.771 s (55.5%) mean reduction for this test, not for the entire workflow. Canvas backing storage decreased from 1394×783 to 697×391 without changing the CSS dimensions. The actual delayed asset was pending at entry, verified movement ended at the same position and returned joint travel of about 0.075 m, 64 forest cells remained covered, and resources were fully released. Physics receipt ticks can differ with wall-clock scheduling. This is not pixel equivalence. The cloud experiment used official Chrome for Testing 159.0.8154.6 (same version as the pinned Playwright browser) with system FFmpeg 7.1.6 because the Playwright CDN was unavailable, not a hosted GitHub timing result. The exact final fixture override is checked again by the production CI suite.

Use the same narrow raster optimization for the companion **blocked ladder / retreat** acceptance, leaving the successful full-resolution climb unchanged. ABBA test-body times were DPR 1: 27.971, 26.253 s and DPR 0.5: 20.393, 20.220 s (27.112 → 20.307 s mean, 25.1% less). All four runs passed. Actual WebGL backing canvas 1100×1000 → 550×500, CSS unchanged; blocked docking did not lock, blocked climbing did not issue a verified receipt, all seven rung IDs and the 126-step retreat trajectory were equal, and the recovered actor was grounded and no longer occupied the ladder. Preserve the negative path, page-error checks and true WebGL evidence rather than reducing simulation steps. The two selected test bodies saved about 32.6 s combined on this cloud experiment; do not add that directly to the hosted shard replay estimate.

The integrated candidate's two exact changed Playwright cases then passed without skips, retries or page errors (20.077 s and 20.085 s; runner duration 53.690 s including setup). Evidence recorded both backing buffers, actual WebGL, observatory entry X=12.222 with 932 ms asset delay and verified receipt, blocked ladder unverified and recovery verified. The unchanged successful full-resolution sibling cases remain in the full CI suite.

**Refresh shard weights from real reports.** Parsed 18 official Playwright JSON artifacts from three completed runs. The 101 tracked spec files and 192 tests (189 pass, 3 existing skips) match each run's six assignments exactly. The new weights use the per-spec median of [#103 main](https://github.com/xiaoqianran/AgentScape/actions/runs/51929228804) and [#104 PR](https://github.com/xiaoqianran/AgentScape/actions/runs/51929463764). Keep [#104 main](https://github.com/xiaoqianran/AgentScape/actions/runs/51930654315) as independent holdout, not a training input. Replay the old and new schedules using its actual per-spec durations:

| Partition | Holdout per-shard test-body sum (s) | Maximum |
|---|---|---:|
| Old | 637.604, 582.513, 745.672, 613.382, 590.375, 425.528 | 745.672 |
| Updated | 656.725, 625.792, 596.286, 567.199, 521.569, 627.503 | 656.725 |

No files are omitted or duplicated; estimated longest test-body load improves 88.947 s (11.93%). Total test-body work is identical. This is a counterfactual held-out replay, not a promised hosted wall-clock reduction; actual timing includes scheduling, runner differences and asset preparation.

**Do not globally increase workers yet.** Four fixed existing Chromium specs (real MCP/physics, outliner, history, shared repository) passed 4/4 at both 1 and 2 workers, using the same software-rendered cloud browser and four-CPU affinity. One paired end-to-end run was 132.889 → 110.404 s (16.9% less wall time), but sampled peak descendant-tree RSS rose from about 2399 to 3398 MiB (shared pages may be double counted), and two overlapping rendering tests slowed by about 51% and 55%. The small sample does not establish full-suite isolation or hosted-CI benefit. Keep the one-worker default; the existing Playwright CLI `--workers=2` permits a controlled follow-up without adding configuration.

## Behavior first, rendering when evidence requires it

The default for new **behavior** regressions is a real Node-hosted scene with
`autoStart:false` and bounded fixed-step execution (`scene.step()`, or the
existing `tests/helpers/pumpScene.js` for asynchronous jobs). Assert the
actual solver state, collision/route, job terminal status, verification
receipt, ownership and recovery; never replace these with mocked success.
Do not change the production clock or bypass physics to speed up CI.

Keep the other two evidence layers:

- Render-dependent state: use the real asset/material/scene lifecycle and
  inspect resources or a real frame at the necessary checkpoint. A data
  check is not a pixel or GPU check.
- Browser integration: keep actual UI input, bridge/network and persistence
  integration, complete representative end-to-end actions, animation and
  image evidence when they are the acceptance contract. Do not globally
  disable rendering, reduce resolution or skip a browser shard.

### First two migrations (base f1237cbc)

The mountain observatory now exercises the outgoing trip just once in the
full-resolution browser, combining the actual delayed GLB request (minimum
900 ms and physical entry beyond x=12) with the original visual region
identity checks, round trip, blocked bridge, close and reopen. The Node
physical test now follows both directions through the actual waypoints,
checks the same actor and physical bridge support, verifies the station
interaction, and rejects the blocked repeat without altering its receipt.
It explicitly counts zero render calls. The browser checks that the east
robot is no longer resident after returning west and that close releases
everything; the direct east-resident close is covered by the production
asset/region module using actual Three geometry/texture disposal events
with a deterministic loader. That latter check is not a second GPU close.

The ladder example extracts the existing native job registration into
`ladder-actions.js`, used unchanged by both the live example and the Node
integration. The latter invokes real native dock, climb and recovery jobs:
a blocked dock can't lock, a blocked exit rejects arrival even after seven
rungs and retains the claim, and an independently verified retreat releases
it. The full-resolution successful browser climb, pose alignment, and
real blocked-docking UI plus corrected docking remain. The blocked-exit and
recovery button sequence is now exercised at the native job boundary,
rather than repeating the entire negative climb in the browser; no claim
is made that every browser control permutation is retained.

| Scenario (single paired cloud measurement) | Previous test body | Candidate test body |
|---|---:|---:|
| Observatory, browser + physical suite | 115.961 + 1.042 s | 88.869 + 1.577 s |
| Ladder negative, browser + new native job regression | 19.5 s | 11.4 + 0.836 s |

These are actual targeted measurements using pinned Chromium
159.0.8154.6 with software WebGL, not a statistically stable estimate or
whole-CI wall time. Observatory final positions and 0.074999971 m
station travel matched; the added asset lifecycle assertions retain actual
disposal verification. Ladder full positive browser remained unchanged,
including seven rungs and pose evidence. No global worker or clock change,
new dependency, added skip or test-only production switch.

Next candidates must be assessed assertion by assertion. Life economy and
native navigation/carry/articulation already have real headless engine
tests; retain real browser UI, snapshot-frame/receipt pairing, reload,
MCP bridge and permission integration. PBR's actual canvas screenshot
comparison is visual evidence; profile its preparation/apply steps rather
than trying to remove rendering. Keep cross-tab, input, GPU context-loss
and real storage/asset lifetime checks in their appropriate environment.

### Life: validate the post-transaction district route without drawing it

On base `bab3c44f`, the browser's full café workflow, wage, lamp purchase,
installation, actual save/reload, navigation UI, music hall piano/audio
control and creative workshop presentation remain. The repeated six-leg
post-reload route is covered by a real integration test on the **same**
district, not a fresh unrelated fixture: verified coffee, one wage, purchase
and installation, `scene.save()` / `openScenePackage` with the economy codec,
then verified solver arrivals within 0.3 m at all six destinations in the
original order. The saved/restored actor and lamp positions, balance 4,
stock 2, completed order and unchanged receipts are checked. The installed
lamp remains on the home desk and moves less than 1 cm through the route.
The browser checks its actual saved bundle and restored UI pose, and retains
real arrivals at the music hall and creative workshop, C4 input/audio and
the workshop control state. The full fresh-district integration test remains.

One controlled pair on the same four-CPU software-rendered Chromium
159.0.8154.6, one worker, production build, all real assertions passed:

| Test | Before | After |
|---|---:|---:|
| Browser test body | 115.347 s | 91.330 s |
| Browser runner including setup/build | 132.196 s | 108.030 s |
| Added real restored route | — | 0.756 s |

This is a single observed pair, not a whole-CI speedup estimate. The
duplicate route now uses the existing native `pumpScene` fixed-step helper;
no production clock, rendering, dependency, or CI-selection change.

### PBR profile: reject a worker that does not reduce actual work

At the same base, two diagnostic runs instrumented the unchanged real
PBR material browser assertions (97.207 s and 108.734 s test body). Textured
canvas screenshot took 20.802 s and 22.229 s, the wood asset's GLB
optimization pass 18.236 s in the per-pass run. Actual IndexedDB write took
11.1 ms; same 133712-byte wood/stone asset compiled in Node using the
memory-store path in roughly 8–22 ms (not equivalent browser persistence).

A further real-scene trace broke down the wood optimization: dedup 0.3 ms,
bitmap creation 1.2 ms, drawImage 0.1 ms, one 128×128
`OffscreenCanvas.getImageData()` call **22.220 s**, next pixel read 176.3 ms;
total prune 22.429 s, weld 0.9 ms and GLB serialization 0.6 ms. That is
observed wall time, not a GPU kernel benchmark. The installed
ndarray-pixels browser decoder creates its own Canvas context and glTF
Transform's prune has no supported decoder/readback-hint option.

An isolated alternative executed the same complete visual compilation in a
dedicated Worker, without changing dependencies, global Canvas behavior or
optimization semantics. Five solid/near-solid/alpha/wood/stone cases
produced identical optimized bytes, quality and resource metrics and
cancellation passed. However, the genuine Studio test was 100.124 s inline
versus 99.843 s in the worker; actual wood application was 26.532 versus
26.755 s. The worker did not eliminate shared graphics readback contention
and adds startup and lifecycle complexity. **Rejected**: no worker or
production PBR changes shipped. Keep actual pixel comparison, resource
validation and instance/revision verification. Future work should establish
a supported CPU texture-read path or measure a bounded presentation
submission strategy before changing production behavior.
