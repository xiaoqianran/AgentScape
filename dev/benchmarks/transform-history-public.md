# Transform history: public edit at 1,000 and 10,000 indexed entities

**Decision: reject the candidate.** A smaller equality check is correct for the
tested edits, but the real public operation is not consistently faster. Do not
generalize the 10,000-indexed result to 10,000 native or simulated bodies.

Baseline `82aa06e8dc9ddb0d47ee3df2083c199c565f7567`. Candidate: the [rejected
patch](transform-history-public.rejected.patch), not active runtime code. It only
skips the two whole-snapshot JSON equality checks in `CommandHistory.commit`
when the detached before/after snapshots already prove a changed transform
for the actual changed ID. Missing, misordered, or unchanged objects still use
the original comparison. Full scene capture, solver capture, snapshot copies,
history limits, and restore/rollback behavior are unchanged. No new cache or
dirty-array authority.

## Workload and verification

The [harness](transform-history-public.mjs) uses the existing real parallel depot,
the public Scene.apply transform, the bounded WorldObservation relations read,
and public Scene.history undo/redo. It has no GPU renderer, remote API/model
call, or raised quotas.

|Indexed fixture instances|Managed physical agents|Native physics roots|Semantic inventory only|
|---:|---:|---:|---:|
|1,000|2|128|870|
|10,000|2|128|9,870|

There are 125 fixed native components and 3 dynamic parcels; both managed
agents are physical. The static enclosure is additional infrastructure, not
an indexed fixture instance. The 1,024 native root-plus-link durable capacity
is untouched. The harness checks that the portable native snapshot contains
exactly 128 roots and the graph contains exactly the stated number of
HAS_INSTANCE edges. All semantic instances are synthetic inventory facts, not
physical objects, shaders, or renderable meshes.

In each round: change the actual actor transform, read the bounded relation
page, undo, redo, repeat the same transform as a no-op, inject a post-write
exception through Scene.apply, and verify rollback. The untimed assertions
compare actor pose, solver pose, history depth, ordered full graph including
provenance, failure status, and a digest of all portable native body states
(excluding per-session binding UUIDs). Every run independently checks state.
The final proof matches across all eight fresh processes per scale:

- 1,000: `93da01b93c43764ba456c0277e5a6f90a382f5b262fd9c1fd047c7cf2a96c4eb`
- 10,000: `7b87de5d215d1cd1b424122860dab14bd8fa3479b16d737173cad7c6087614e7`

The candidate also passed 19 existing/new unit and public history regressions
in three files before measurement.

## Measurement

Windows 11, Intel Core i5-12400F (12 logical CPUs), Node 24.24.0, December 24
2026 local time. Two baseline-only profile processes (excluded from the A/B)
measure the full history commit stage, including the mandatory copies.
At 1,000/10,000 indices, its median is 0.989/0.782 ms versus complete edit plus
bounded relation read 4.368/6.975 ms (~22.6%/~11.2% of the corresponding median).
This describes the stage budget, not the cost of the two comparisons alone.

Main comparison: ABBA BAAB, four fresh processes per variant and each scale,
alternating scale order between trials, 2 warmup and 6 measured rounds each.
No development/test task was intentionally run in parallel. CPU monitoring
sampled system busy time minus the benchmark child CPU and competing
Node/Robocopy/Python CPU across each process. The run rejected a trial for
competing work (>0.3 core across the trial or Robocopy present) or sustained
background usage >60% of system capacity (two samples, or any sample for a
trial of at most two samples). One competing-process A/1000 trial was rejected,
with its raw samples retained; one retry passed. No user task was stopped.
Brief high-load bursts and ordinary desktop/background activity still occur.
The measured median background utilization at 1,000 was 20.0% A / 24.4% B;
at 10,000 it was 20.7% A / 32.0% B. Short-lived processes can evade the
per-process start/end counters; aggregate CPU samples are not an exhaustive
load profile. This is not an isolated laboratory machine or an SLO.

Median of the four process medians, in milliseconds (lower is better):

|Indexed|Edit + bounded relation read|Undo|Redo|No-op|Injected failure / rollback|
|---:|---:|---:|---:|---:|---:|
|1,000|3.337 → 3.891 (+16.6%)|9.191 → 11.769|9.751 → 12.687|3.720 → 4.098|7.777 → 8.821|
|10,000|7.934 → 7.029 (-11.4%)|33.856 → 30.364|32.227 → 31.804|7.124 → 7.048|32.618 → 32.438|

For edit + relation read, the ranges of process medians are 2.997–3.954 A
versus 3.052–5.839 B at 1,000, and 6.898–9.517 A versus 6.532–7.355 B
at 10,000. Within adjacent balanced process pairs the candidate is faster in
1/4 and 4/4, respectively. The predeclared gate required at least 5%
improvement at **both** scales, three favorable pairs at each scale, exact
proof agreement and no consistent control regression. It fails. Undo/redo
at 1,000 also slow down, even though the candidate only changes history commit;
therefore independent controls do not support attributing the full timing
difference to the candidate. [Raw process samples](transform-history-public.results.json)
include the rejected trial and CPU observations, with local process IDs omitted.

Do not ship this optimization on these data. At most it is a possible
high-load micro-optimization that needs a quieter, repeatable, representative
public-path result. Keep the simpler existing equality and full rollback
authority. No evidence here warrants sparse histories, changed quotas,
new catalog indices or physical-capacity claims.

## Reproduce

Use the same locked dependencies and Node version in clean, isolated baseline
and candidate worktrees. Copy the harness into both worktrees at the same
relative path; apply the linked candidate patch only to the candidate using
`git apply --unidiff-zero`. In
PowerShell, run each scale in a fresh process:

```powershell
$env:NATIVE='128'; $env:ROUNDS='6'; $env:PROFILE='0'
$env:INDEXED='1000'; node dev/benchmarks/transform-history-public.mjs
$env:INDEXED='10000'; node dev/benchmarks/transform-history-public.mjs
```

Repeat the balanced sequence, reverse scale order on alternate trials and
verify exact SHA agreement across processes. Record the `MEASURE` JSON lines.
For separate baseline-only diagnostics use `PROFILE=1` and `ROUNDS=3`.
Do not combine those diagnostic timings with the candidate comparison.
