# Native transaction restore: same rollback, less repeated work

Base `c12288f21f4b53fa9d099196580debbd40c83e59`, candidate runtime `a70dd65aef021d89d99ba95f4992d7918597ee5f`. The measured path uses the real headless Studio bridge, parallel depot, and Rapier. No new document format, transport, dependency, or rollback authority.

## Transaction boundary

`SceneActorActionBatch` admits up to eight disjoint actor/resource reservations into one `WorldRuntime.mutate`. The world captures a full portable scene (including live native registration identity), solver checkpoint and authority. `CommandHistory` detaches its before and after images; successful action verification is not published before the common commit. On an unexpected exception, the world compares/restores its canonical state and restores solver state and authority. Normal cancellation of one actor can preserve the other actor's progress; this is deliberately different from a cohort fault.

**Rejected:** snapshotting only declared actor/target IDs, sharing consecutive history snapshots, unconditionally lifting the 1024-component limit. Host code can change Three objects outside a command; unrelated dynamic bodies advance during an action; native bindings can disappear and be recreated with the same ID. State also includes held anchors, kinematic poses, project attachments and external history consumers. A small affected-set based only on declared targets would silently lose changes. The portable quota remains 1024 roots **plus links**; it is not a general limit on the number of decorative meshes. No larger durable world or sparse history implementation is claimed.

## What changes

- Native snapshot capture needs current records, not exported deep-copied metadata. The standard registry skips cloning metadata for this internal traversal only. Public list results stay detached; no long-lived index or stale binding is introduced.
- A single restore can parse and structurally validate its owned native data once. It checks the **current** managed owners, native registration identity, signature, hierarchy and part membership again across manifest registration before the solver is replaced. Prepared mutable rows are consumed once, never cached across calls. Custom validate/apply hooks cannot opt into sharing the detached data across their boundary. Legacy saves, standalone apply and rollback still preflight; no trust is placed in definitions supplied by a save.
- Siblings reuse the decomposition of an identical world matrix within one apply only; all 16 elements are compared after refreshing the parent. Current scale/shear rejection and actual parent.worldToLocal conversion still run as applicable. Solver/authority backup, previous-scene recovery, failure quarantine, detached history and saved wire format are unchanged.

## Measured results

Node 24.24.0, cloud Linux Xeon Platinum 8573C. Eight sequential fresh processes: baseline/candidate/candidate/baseline/baseline/candidate/candidate/baseline, four per revision. Each runs an untimed-for-report 16-component warmup and three fresh worlds with 64, 256, 1024 native components. The original scene has eight real native components; added shelves are fixed, not decorative drawables. P50 = median of four observations; raw [process samples](native-transaction-samples.csv) include warmup. Same three target scales respectively used 289, 289 and 301 physical steps for both versions. No profiler, instrumentation wrappers, networking, rendering or concurrent benchmark.

Median milliseconds, baseline → candidate:

|Native components|Full verified pickup|Undo (detaches load)|Redo (held again)|Failed transaction / rollback|
|---:|---:|---:|---:|---:|
|64|123.3 → 143.3|14.4 → 11.9|13.1 → 11.0|13.2 → 9.1|
|256|236.1 → 205.3|31.4 → 24.5|35.5 → 26.1|31.1 → 24.3|
|1024|831.7 → 732.5|125.3 → 91.6|119.6 → 100.1|99.1 → 79.6|

Undo, redo and failed-transaction medians decrease at all tested scales. At 1024 this is about 27%, 16% and 20% respectively. Complete pickup is **not uniformly faster**: 64 worsened ~16%, while 1024's ranges overlap (592–865 vs 638–877 ms). New-process JIT/GC and fixed-step scheduling matter; four trials are not an SLO. Work remains O(whole world). This does not measure heap retention or imply 100× action speedup.

A separate, instrumented baseline investigation (one process, not part of the speed comparison) timed the transaction inside that same action. At 64/256/1024 bodies, begin-history copies took **1.2/4.5/17.9 ms**, commit-history copies **2.0/4.4/12.0 ms**; before→after full-scene serialization took **3.0→3.2 / 3.7→4.3 / 13.8→6.8 ms**, and solver capture **1.1→0.6 / 1.6→1.2 / 4.0→2.8 ms**. These are sampled phase durations, not an exhaustive breakdown or a claim that capture/commit became those percentages faster. Public history copies were deliberately retained.

Each pickup must receive a verified result with actual held ownership. Undo/redo checks release and reattachment. The failure branch writes an unrelated dynamic parcel then throws; its original position, held item and undo depth must all survive. Use the same harness in both clean worktrees (same install/runtime):

```sh
BENCH_ROOT=/path/to/base node dev/benchmarks/native-transaction.mjs
BENCH_ROOT=/path/to/candidate node dev/benchmarks/native-transaction.mjs
```

Additional coverage: native physics persistence and content-addressed overlay; fresh host reopen and source-edit migration; detached input, consumed output and same-ID re-registration; custom hook input corruption and previous-world recovery; aggregate articulated quota; partial cancellation vs group exception; independent mutable Three state and batched edit; world history/serialization; two-role and separate archive-search HTTP browser workflows.
