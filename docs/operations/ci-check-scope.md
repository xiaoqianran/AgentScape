# CI checks and browser partitioning

All existing check names, six browser contexts, timeouts, one Playwright worker, no retries, release checks and protection settings are retained.

| Event | AgentScape Check |
|---|---|
| Feature-branch push | No full workflow. Open a PR or use manual dispatch when standalone verification is needed. The independent mirror workflow still runs. |
| Pull request | Full by default. Only regular non-executable additions/edits of report Markdown under docs/archive/history, docs/archive/research, docs/evidence or dev/benchmarks; JSON under docs/evidence; and named *-samples.csv under dev/benchmarks can skip browser execution. Runtime, packaging, audit, three test groups, Python SDK and asset compiler still run. Six browser checks log the reason and complete without installing/running Chromium. |
| Main push, tag push, manual dispatch | Full on every change, including documentation. The existing SDK release gate/artifact remain main-push-only. |
| Reverse sync actually advanced GitHub main | A distinct repository event requests full checks for the expected tip. See [CNB synchronization](cnb-github-sync.md). |

PR classification reads the **actual tested merge tree** against its verified first parent. Both parent SHAs must match the event. Only the classifier read from the verified base commit may grant a shortcut; first introduction or extraction/execution errors force full checks. Empty/ambiguous diffs, missing history, failed reads, unexpected file modes, renames or deletions default to full. Runtime/platform code, examples, tests, dependencies, lockfiles, executable benchmarks, decision records and any path not explicitly recognized also take the full path. No top-level PR path filter; no extra service or new credential.

## What the previous runs measured

Identical feature HEAD triggered both [a push](https://github.com/xiaoqianran/AgentScape/actions/runs/51340951174) and [a PR run](https://github.com/xiaoqianran/AgentScape/actions/runs/51340958362). Removing one duplicated full check avoids approximately one run's runner-time per such update, not half of all repository CI. One [main reference run](https://github.com/xiaoqianran/AgentScape/actions/runs/51346583577) used 58.85 cumulative job-minutes, including 50.55 browser minutes; first job start to last completion was 11.0 minutes. These are observed durations rather than a bill. Docs-only PRs can avoid most of the browser portion but still allocate six small checkout/classification jobs; actual savings depend on runner startup, caches and minute rounding. Main still runs in full.

`dev/browser-timings.json` uses six `test-results/browser/results.json` artifacts from that same run (commit 4ec8ab1a). Sum individual result durations per spec, not wall time or shard setup. The inventory is **167 discovered tests in 86 files: 164 passed, 3 skipped by existing test conditions**. No test or skip was edited. The old partition with these measured test weights spans 341.0–581.2 s; replaying the same weights on the new partition gives 439.0–441.4 s. That is an estimated 24% drop in longest test-body load, not a promised wall-time or runner-cost reduction. Use fresh hosted runs to judge actual balance; new specs always get the existing median fallback. No cross-run build artifact or reduced check scope for changes in shipping code.

Methods: `node dev/browser-shards.mjs plan 6`; after `npm ci`, compare unsharded Playwright --list with `node dev/browser-shards.mjs list N 6` for N=1..6. Run `vitest run tests/core/ci-browser-scope.test.js tests/core/browser-shards.test.js tests/core/npm-release-artifact.test.js` to check the merge classification, dispatch boundary and release artifact policy. The authority to change required status checks is not needed and no repository settings were changed.
