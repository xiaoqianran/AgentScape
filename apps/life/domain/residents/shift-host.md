# Trusted resident shift host (M4B)

A Node supervisor can open one real headless **Life district** per owner/world and give residents a read-only view. A due studio shift means “walk to the assigned work mark,” not “the job was completed offline.” This is a host API, not another CLI or a public MCP endpoint.

```js
import {withResidentShiftHost} from './apps/life/domain/residents/ShiftHost.mjs';

const owner = {}, resident = {}; // replace with identities from your authenticated host
await withResidentShiftHost({
  directory: './private-world-data', worldId: 'town', ownerId: 'owner', principal: owner,
  grants: new Map([[resident, 'life_resident_a']])
}, async host => {
  const {epoch, revision} = host.observe(owner);
  await host.schedule(owner, {epoch, expectedRevision: revision, id: 'opening-shift-1',
    residentId: 'life_resident_a', dueMinute: 15});
  // Serve your existing app until shutdown. Only return the detached view to this resident.
  await serveUntilShutdown(() => host.observe(resident));
});
```

The existing owner-scoped ResidentClock holds the OS file lock and calendar. Its embedded polling is disabled here: the supervisor's single interval advances the clock and admits at most one due shift each wake. No outstanding shift means no physics steps. A stopped host runs nothing; the next process reconciles elapsed minutes without replaying offline frames. An explicit trusted `wake(owner)` uses the same serialized lane as the timer. Only the owner can schedule or wake; a resident may observe **only their own** pending calendar rows, receipts and last committed position. Clock revision/epoch guard calendar writes; the stored receipt is the physical result, not the calendar's due status.

The host opens one existing SceneFacade from the authored district or its saved bundle. Before issuing a bounded real navigation job it persists a started intent. Successful verification requires both the Engine's verified job and proximity of the real body to the mark. The resulting scene bundle and receipt are written in one atomic owner snapshot. Readers see the last committed physical positions until it succeeds. Previously verified IDs are not dispatched again. If the process died with a started intent, the next host restores the last committed bundle and marks the job **unknown**; there is no blind retry, inferred completion, or wage. This intentionally conservative result requires operator review. The calendar retains its existing 256-obligation limit.

**Boundary:** this is authoritative for clients of this host only. The ordinary browser Life player's local save is not the same server-owned world. No multi-device transport/UI, owner login, remote MCP grants, recurring jobs, needs, friendships, payments, external models or Sandboxes are added. A host must supply a private data directory and trusted authentication; do not treat a caller-supplied resident ID as an identity. Do not use this small fixed-scene store for externally imported large projects.

Regression: `npx vitest run tests/server/life-resident-shift-host.test.js` runs independent Node processes against the real district and a loopback test transport. The clock uses controlled wall timestamps; navigation and checkpoint writes are real.

## Additional verified obligations (M4C)

The existing schedule accepts an optional closed activity enum: shift (default, unchanged), break (navigate to the actor's home mark), meeting (navigate both actors to distinct studio marks and verify both bodies are present together). An activity is bound to its existing calendar event ID, so a retry with another activity conflicts. The v1 checkpoint's old shift receipts remain valid. Meeting receipts add a second verified job and position; both positions and the result commit in one atomic bundle. The owner view includes both physical proofs. A resident receives only its own receipt positions and a bounded history of shared meeting IDs and peer identity. The activity view is derived from verified receipts and calendar labels, not a second mutable store. Pending or unknown work is excluded.

Home-break history proves arrival home, not sitting, sleeping, elapsed rest or a measured biological need. The current managed district has no registered seated posture capability; the native example's separate project-level capability cannot be silently imported into this persisted scene. Meeting history proves co-presence, not friendship sentiment, conversation or autonomous reasoning. Nothing changes wages or health because a day passed offline. The same host, timer, calendar and atomic persistence remain in place.

Each real navigation has a trusted host step budget (default/max 6000 per action). On exhaustion the host cancels its own job and drains up to 240 cooperative steps before teardown. The accepted intent remains unknown on reopen, without replay or publishing partial motion. The shorter host-only budget used by the regression exercises actual SceneFacade cancellation and close, not a mocked engine. A runtime that cannot settle even after cancellation fails closed; the supervisor must terminate it rather than retry in the same running world.
