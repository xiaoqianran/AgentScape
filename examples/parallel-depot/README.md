# 并发配送站 / Parallel depot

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
