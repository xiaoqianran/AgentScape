# Single-target visibility and verified pickup

A named target supplied to Studio does not need discovery. The actor/target checks still use current visual bounds, the same angle/range gates, live native binding and physical rays. For ray, sweep, pose and character queries the filter resolves *only the excluded IDs* to current root/part collider keys; this set is local to the call. Querying which object was actually hit is unchanged.

## What was measured

Windows PC2, Intel Core i5-12400F, Node v24.24.0, same Rapier backend in both trees. Baseline: `8feb8c8d449515ffbd370919f7cd0201d4b2e581`. PC2 timed production blobs (before making the filter truly private): WorldPerception `7c72c5ea4b56368ef9fbe877120e9e60b1268fa0`, PhysicsSystem `9d52f325eaf80f76b3ac6bba37f076113f792a4f`. The final PhysicsSystem differs by the `#` private marker on the helper definition and its four call sites, retaining the existing public API. The Windows timings below are for the measured precursor, not a new timing of that private-name revision.

Use the same version of `dev/benchmarks/actor-target-visibility.mjs` in both runs; build libraries and install the locked dependencies in both worktrees first. Example from the candidate worktree (POSIX syntax):
```sh
BENCH_ROOT=/path/to/base node dev/benchmarks/actor-target-visibility.mjs
BENCH_ROOT=/path/to/candidate node dev/benchmarks/actor-target-visibility.mjs
```

The parallel depot has 8 native components at baseline. The scaling workloads add stationary, physically registered shelves off the path to reach 128 or 1,024 components. Each process runs all three sizes. Named actor-visibility queries: 12 warmups, then 31 groups of eight; the per-process query statistic below is the median of the 31 **group means**. The full action measurement is one real in-process Studio bridge request per size and process, until its pickup job is verified and the actor holds the intended parcel. Includes action admission, actual simulation steps and verification; excludes scene construction, rendering, network and LLM time. No dependency versions or solver settings changed.

Six fresh processes in the order shown; each cell is query / full pickup, milliseconds (rounded at capture):

| Process | 8 | 128 | 1,024 |
|---|---:|---:|---:|
| 1 baseline | 0.142 / 120.2 | 0.817 / 82.2 | 10.184 / 435.4 |
| 2 candidate | 0.061 / 115.8 | 0.107 / 90.2 | 0.439 / 279.1 |
| 3 candidate | 0.059 / 131.1 | 0.107 / 78.9 | 0.428 / 284.5 |
| 4 baseline | 0.115 / 120.0 | 0.862 / 90.1 | 10.309 / 431.3 |
| 5 baseline | 0.113 / 119.0 | 0.895 / 92.0 | 10.553 / 453.9 |
| 6 candidate | 0.052 / 117.6 | 0.088 / 84.8 | 0.445 / 283.3 |

Three-process medians at 1,024: query **10.309 → 0.439 ms (23.5×)**; complete verified pickup **435.4 → 283.3 ms (1.54×)**. For 8 and 128, full pickups have substantial run-to-run overlap; small median changes are not evidence of a reliable end-to-end gain. In all eighteen successful jobs the intended target and outcome matched, with exactly 181, 289 and 301 steps at the respective scales. This is neither 100× nor a general world or frame-rate improvement.

## Negative control

`BENCH_COUNTS=4096 node dev/benchmarks/actor-target-visibility.mjs --action-only` exercises a larger, held-out pressure case. On both versions the action failed, after one step, with `NATIVE_PHYSICS_SNAPSHOT_INVALID`. The v1 native-physics snapshot validation has a 1,024-body limit. The benchmark intentionally exits non-zero on unverified jobs. **There is no 4,096-component successful-pickup speed ratio.** The snapshot contract was not loosened.
