# 并发配送站 / Parallel depot

## 途中改向

运行 `npm run dev`，在开发服务器打开 [途中改向](./?mode=movement)。选第 10、30、60 步发出模拟召回声，或关闭信号后手动改向。A 根据自己听到的场景事件决定是否折返，B 沿原路线前进。等两人结束后可以一起撤销、重做。此模式不启动 MCP 连接，不播放真实音频。

[演示逻辑](movement-trial.js)的 `select(packet)` 只接收角色观察与选项，可同步或异步返回选项编号，也可返回 `null` 弃权。默认使用本地规则。运行 `node dev/benchmarks/actor-movement.mjs` 复测移动性能，详见[重构记录](../../planning/jev-movement-refactor-2027-01-01.md)。

## Parcel delivery

Independent native-physics loading scenario: two operators collect and deliver distinct parcels to their own receiving stations without disturbing a shared spare part. Open `/examples/parallel-depot/` in the current Studio build, connect the local MCP, and use owner-issued role grants for `west-loader` and `east-loader`. Each role sees only its own actor perception and may start its own scoped pickup, navigation or placement. The page evaluator is not available through role tools.

## Acceptance
- Actual body movement on shared fixed simulation ticks: at least 15 common samples with both horizontal displacements > 4 mm. This is not promise overlap.
- Both parcels rest on the corresponding station with solver-contact evidence; both are released.
- Shared parcel retains its original support and never moves > 5 cm or is held in sampled fixed steps.
- Actor separation exceeds .6 m. This separated work-area fixture is not a proof of safety for arbitrary crowded corridors.
- Negative tests: competing pickup rejected before movement; cancelling A physically stops only A while B continues and matches a B-only control endpoint. Unexpected engine exception aborts cohort and restores one shared snapshot, without successful receipts. A stale early success is checked again before shared commit.

## Concurrency contract

The role-only Scene path shares one bounded (up to eight accepted members) world mutation/history transaction, using existing per-actor locomotion ownership and target leases plus resource keys for actor, target, held object and pickup's supporting objects. A conflict returns the existing role busy code. Legacy owner editing/undo/persistence and arbitrary project callbacks remain exclusive. There is never a separate snapshot rollback for each concurrent role. Normal domain refusal/cancellation retains actual progress and other actors' outcomes; unexpected errors roll back the entire cohort before any successful receipts escape. Cancel stops only the matching movement owner, including pending route construction; after a place already releases a held object, physical settlement still completes. Each member is rechecked at the common commit. Public terminal receipts wait until the cohort drains and commits, and history undo/redo is atomic for the cohort. This deliberately does not permit independent successive action chains while another member is uncommitted. Browser RPC dispatch is short and serialized, but admitted physical actions progress together.

`tests/integration/parallel-actor-actions.test.js` tests real deterministic fixed-step physics, cancellation, history, fatal rollback and stale completion. `tests/browser/parallel-actor-actions.spec.js` tests two actual HTTP role bearers against production Chromium. No additional model benchmark, external asset or dependency is required.

The fixed-tick evaluator invalidates continuous-motion claims after scene/simulation reset or restore; undo/redo is tested separately against re-settled physical state. The other actor's end position is compared to an isolated B-only run rather than merely checking two accepted jobs.
