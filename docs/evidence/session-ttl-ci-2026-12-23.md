# Session TTL CI reproduction — 2026-12-23

The [Core job for PR #42](https://github.com/xiaoqianran/AgentScape/actions/runs/51268738441/job/158368132394) failed at `tests/mcp/session-manager.test.js:28`. It expected the next injected runtime error but the session no longer existed. Neither that test nor SessionManager changed in #42.

Controlled probe on PC2 at base 1c3fc150: create the real host, impose the existing one-step navigation timeout, confirm `ACTION_TIMEOUT`, session still present and mutationOwner null, wait 25 ms, then submit an operation that throws "runtime failure".

| Session TTL | After timeout | Operation after 25 ms idle |
| --- | --- | --- |
| 10 ms (original test) | session present, mutationOwner null | SESSION_NOT_FOUND |
| 900,000 ms (production non-local default) | session present, mutationOwner null | runtime failure |

In the second probe, explicitly aging lastUsed beyond the TTL and calling reap removed the session. This controlled timing reproduces the CI failure signature, not the exact runner scheduling history. The production manager correctly expires idle sessions at their configured lifetime; no production timeout or cleanup policy was modified.

The regression test uses realistic lifetime during real WASM operations, explicitly ages an active session to prove reap preserves it, verifies the timed-out-but-clean session remains reusable, then explicitly ages the idle session and asserts physical Runtime and directory cleanup. No timeout/cancellation/TTL assertions were removed. Five independent repeat runs (7 tests each) passed on PC2; full core suite checked separately.
