# Home Actor Memory (source preview)

Opt-in application memory for the Home episode runner. It does not change the Core, Runtime,
world save format or default policy. Bind a private store to the same authenticated actor
and world as the perception/act adapters in the host. The scope is a storage namespace,
**not** an authentication mechanism.

```js
import {runRememberedHomeEpisode} from './apps/agent-host/HomeMemory.js';
import {loadHomeMemory, saveHomeMemory} from './apps/agent-host/HomeMemoryFile.mjs';

const config = {
  worldId: 'home-demo', actorId: 'ada',
  labels: ['Blue cup'], landmarks: ['Kitchen', 'Desk'], goals: ['deliver-cup']
};
// A host-controlled private directory; never supplied by the model.
const memory = await loadHomeMemory('./local-private/actor-memory', config);
const result = await runRememberedHomeEpisode(memory, 'deliver-cup', {
  objective: 'Bring the blue cup to the desk.', observe, act, decide, verify
});
await saveHomeMemory('./local-private/actor-memory', memory);
```

Use the existing Home perception, policy and independent goal verifier as the four callbacks.
The model adapter, if configured, receives `memory` in addition to its normal current view.
Without the wrapper its request is unchanged. The memory adapter neither calls a model
nor accesses the network. To use a different storage backend, save `memory.snapshot()`
as a JSON object and pass the parsed object as the second argument to `createHomeMemory`.

- **Seen:** up to 32 recently observed, explicitly allowlisted public labels; a known current
  landmark is recorded only if the actor observation actually identifies one. Duplicate labels
  describe a category and cannot identify a specific object.
- **Visited:** up to 16 current landmarks actually observed or reached through an applied
  host-verified navigation action. An offered route alone is not a visit. For a navigation
  receipt, the revision is that of the offered view, not a later observation at the destination.
- **Completed:** up to 16 named goals previously verified by this actor's trusted host judge.
  A historic record may indicate the goal was already satisfied at episode start; it does
  not prove the actor caused it. Every new episode still calls the live verifier.
- Records store episode numbers and actor-view revisions, not wall-clock times or global
  world revisions. The view counter can restart. Seeing a label again refreshes its entry;
  when full, the oldest entry is discarded. No arbitrary memories, raw notes, secrets,
  coordinates, handles, page content, artifact exports, history transcripts or screenshots.
  The host must supply a **nonsecret** allowlist; do not derive it from arbitrary page text.
- Version 1 imports reject unknown keys, scope/version/allowlist mismatch and corrupt or
  excessive data; a missing file starts empty. Write atomically replaces one scope's file
  and does not write another scope. **Single trusted writer per (world,actor)**; use an
  external lock or a database transaction if multiple host processes write the same scope.
  Workspaces/artifact files are exported separately; memory is not their backup.
- Shape validation is not a signature: import only from an authorized host store. Even a
  valid snapshot is merely history. No stale offer is replayed and no action is authorized by
  a remembered label or previous success. Changed layouts always require fresh observation.

Run `node node_modules/vitest/vitest.mjs run tests/agent-host/home-memory.test.js` for
two-actor isolation, fresh Node process reopen, stale layout, and corrupt/oversize coverage.

## Stable residents (Home application, source preview)

Bind once per actor/world in the trusted host. Only pass an already authenticated principal
and a private directory. Do not accept those values as model or browser request fields.

```js
import {bindHomeResident} from './apps/agent-host/HomeResident.mjs';
const home = bindHomeResident({directory, worldId: 'home', actorId: 'ada', principal, signal});
const resident = await home.open(principal, {
  roomId: 'study', workspaceId: 'desk', adapterId: 'pi', modelId: 'example/alpha'
});
await home.select(principal, {adapterId: 'dsh', modelId: 'example/beta'});
```

`residentId` is the stable actor ID within the world, not a credential. Reopening preserves
the saved selection and requires the same room/workspace references. `read(principal)`
never creates a missing resident. A room/desk reference neither creates a room nor opens
a live workspace. Pass the same world/actor IDs to existing memory and artifact stores.
The host validates adapter availability against its existing registry when starting a run;
changing the selection neither calls a model nor changes an already-running job.

Use public adapter/model identifiers only, never provider URLs with credentials or secrets.
Revocation is a host operation: abort the binding signal to deny new calls, and revoke
the separate workspace/agent session if applicable. A fresh process must authenticate
again and open a new lease. Snapshots contain neither principals, grants nor browser
handles. Like HomeMemory, this assumes one host writer for each world/actor pair; it
does not provide a cross-process write lock, cross-store transactions or power-loss guarantees.