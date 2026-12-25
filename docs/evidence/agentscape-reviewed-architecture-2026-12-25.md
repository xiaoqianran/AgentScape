# AgentScape reviewed architecture: P0–P3 implementation evidence (2026-12-25)

Baseline: `6266c97d9275fdc93b97749b62d2bb062302fcde`. Integrated functional/test candidate: `9a97e0f11538ab9cb281f592a400595e05e94013`. Six independent GPT-6.2 Astra workstreams used separate PC2 worktrees. No npm version changed, no paid compute, real private account/session, or LLM traffic was used.

## Decisions and results

| Workstream | Delivered and verified | Boundary |
|---|---|---|
| P0 provider | Distinct read-only profiles vs installable adapters; rejected profile-only JS factory before passing it to the kernel, released invalid factory product, preserved borrowed assets; strict TS negative fixtures. 11 targeted tests passed; five independent installed configurations: 4/6/6/8/12 packages. | Shape/conformance of tested official providers, not a full arbitrary third-party solver ABI. |
| P0 scheduler | `getWorldScheduler(world)` 66 lines, explicit per-world queue for observations, CAS edits and fixed steps. Two same-revision edits: one commits, other rejects; failed/aborted turns do not poison queue. 21 targeted source and real HTTP MCP/CLI tests passed; five installed combinations passed. | Trusted cooperating host only, no global/distributed transaction, no automatic rewind of ticks or external I/O; direct native calls unchanged. |
| P1 Home | New optional [interactive desk](../../examples/interactive-home/README.md), existing house/mission reused. Two clean installed consumer runs (98 packages; final strict offline install), actual Chromium 159, fixed owned guest/owner pages, 3 grants, 4 frames, 0 page errors. | Deterministic mission, not LLM autonomy. Page reload in same temporary browser profile, not cross-device or browser-session restore. |
| P1 Bench | 17 independent tests for plain-data judge plus actual final sample regraded: after 6/6, reopening/expiry/reauthorization/missing all incomplete as intended. | Trusted fixture evidence, not arbitrary data authenticity or full intervening-state proof. |
| P2 optionalization | [Thermal A/B](./agentscape-thermal-optionality-2026-12-25.md): -11,352 B whole install (0.0373%), package count unchanged, CPU step median 0.248→0.248 µs; experimental split rejects existing heat archive. | Rejected; **production Thermal unchanged**. No performance promise. |
| P3 package gates | Connect 14 packages, strict external TS, real SDK create/update plus exact replay (one revision), CLI/owner isolation and missing-revision rejection against current source and pinned official Engine 1.1.0 independently. Packed local display renders exact green RGBA [0,255,0,255], restores original material, no worker/network/socket/page error. | Only tested workflow/server/versions; all private previews remain private. |

Final [Home observation](./home-workspace-p1-2026-12-25.json) SHA256 `d44d8cc6e6b632577293d13b20eed156cb92acf1f4290fea8708034e9b61a383`. Before rev5/tick105: cup not supported by study-desk, 0 contacts, owner and guest lamp off. After rev16/tick831: cup ON study-desk.top, 1 solver contact plus support geometry, cabinet ~−1.35 rad, house light off, owner lamp on, guest lamp off. Reopened runtime retains contact/cabinet/house light/display hidden but has new revision/tick; no automatic session grant. TTL expiry causes local fallback, new explicit grant creates an initial off page, missing cup support is unknown. Independent grade did not modify the evidence bytes. [Screenshot](./home-workspace-p1-2026-12-25.png) is from the actual test scene.

## Integrated acceptance

- Architecture, assets, viability, three TypeScript checks, production build, SDK installed-restore and package boundaries passed.
- Root integrated targeted 9 files/36 tests passed. Full offline suite on PC2 Node 24.24/npm 11.21.3: 677/677 files, 3,563 passed, 4 skipped, 0 failed (185.22 s). External paid/generated-cup/DSH live fixtures excluded. First concurrent full run was 3,562 passed/1 timeout (unchanged Studio source-folder TS/JSON/shader roundtrip); targeted retry passed in 870 ms, then complete unchanged suite passed. No timeout was weakened.
- Extension acceptance: packed Core+Display, Connect, Runtime/provider five-family installation, standalone scene MCP and code/asset compilers, GS and Fiber real installed behavior all passed. The first Windows full extension run failed only on final native Rolldown binding temp cleanup after browser assertions. Reproduced exactly: same tracked file stayed locked until original process exit. `9a97e0f1` separates verification child and parent-owned strict cleanup; the same real browser gate passed, and intentionally missing Chromium still fails without temp leakage. Independent root repeat with `--browser --webgpu` passed: pixels 0→846→0, same host Three instance, errors [], R3F registry cleared; no native cleanup error. Adapter name unknown, no GPU performance claim.

## Release and architecture boundaries

- Core and Runtime remain independent entry points; only explicit binding crosses borrowed/managed authority. Engine continues to be the compatibility/full default package. No new ECS, forced renderer or duplicate world runtime.
- Current package versions and release allowlist unchanged. Connect is a promotion candidate after support scope/maintenance/release review, not a published package. Runtime/provider exact preview group is not a blanket version compatibility claim.
- Software-only local browser demonstration accepts only a fixed owned page and PNG clicks; no arbitrary internet URLs, terminal, remote video, real Modal or untrusted script execution.
