# Headless Home host: local workshop

A trusted Node supervisor can keep one **workshop** world alive without a tab, model, GPU, paid worker, or browser. The owner may leave after submitting a finite job. A single existing `HeadlessWorldHost` owns the physical scene; it does not advance simulation ticks when idle. The supervisor process itself must remain running. It is not a 24/7 scheduling service.

From the repository root (Node 24, installed repository dependencies):

```sh
npm run libraries:build
node apps/mcp-server/examples/persistent-home.mjs ../private-home-data
```

Keep this directory outside published roots and version control. Run `view`, `open`, then `receipt <returned id>`. After `quit`, repeat the command with the same private directory: the door is still open. The console is local-only. The acceptance test below uses **separate** client and supervisor processes.

## Embed

`withPersistentHome({directory,worldId,ownerId,principal}, async home => { ... })` keeps the world until the callback completes; return from the callback on **supervisor shutdown**, not viewer disconnect. The outer authenticated host supplies a stable non-secret owner ID and opaque principal object; it must never derive either from a client-supplied actor field. No remote route or auth policy is enabled by importing the module.

- `home.observe(principal)` gives the current session epoch, task sequence version, phase, simulation tick and the **last committed door readback**, not another actor's scene or a whole world dump.
- `await home.submit(principal,{id,epoch,expectedVersion,task})` first records the intent, then acknowledges acceptance. One bounded `open-cabinet` or `close-cabinet` runs via the existing owner session, with its normal navigation, physical settling, step and time limits. `accepted` is **not** success; consult `home.receipt(principal,id)`. An unrelated concurrent write is rejected. An identical ID and intent returns its existing receipt, never repeats the work.
- The managed scene snapshot and terminal receipt are replaced together in the existing bounded owner file. After a process restart, observe for a fresh epoch. An interrupted intent becomes `unknown`; the host restores the previous *committed* snapshot and does not resume the command. Read the door before deciding whether a **new** intent is necessary. A failed execution or checkpoint stops new writes until reopen.
- One OS-backed lock per local owner/world prevents two authoritative writers, including across processes. Only the existing SQLite file-lock primitive is used, not a new data store. Receipts are limited to 128 per world and never silently evicted; a full ledger refuses new work. Graceful shutdown drains one bounded job. Process restart is tested, not machine power failure.
- This slice uses the built-in workshop and its fixed cabinet/actor. It **does not** promise arbitrary imported projects, portable browser scripts, full four-room Home, archived GLB dependencies, exact solver clock continuation, general agent policies, multiplayer transport or a distributed lock. No executable code, credential or old session grant is serialized.

Run `node node_modules/vitest/vitest.mjs run tests/mcp/persistent-home.test.js` for independent client exit, physical completion, idle ticks, restart/live hinge readback, owner isolation, stale/conflicting requests, concurrent writer refusal and forced termination without replay.
