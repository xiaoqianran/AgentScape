# Committed observations in a headless host

Use the runtime's owner scheduler when several agents share **one live world in one
JavaScript host**. A turn is one managed edit, one detached snapshot observation,
or one explicit clock step. Turns execute in submission order, per world.
A different world has an independent lane. Direct native/Three.js calls remain
available and do not acquire it. This is a trusted-host scheduling primitive,
not authentication: remote callers still need normal session and role checks.

```js
import {createHeadlessWorld, getWorldScheduler} from 'agentscape3d-runtime';

const world = createHeadlessWorld();
try {
  await world.init();
  const lane = getWorldScheduler(world); // same handle for this world
  const seen = await lane.observe();
  await lane.mutate('place cup', () => world.commands.spawn('cup', {id:'cup'}),
    {expectedRevision:seen.revision});
  await lane.step();
  const current = await lane.observe();
  // current.revision is the managed edit revision; current.tick is the simulation clock.
} finally { world.dispose(); }
```

- The scheduler checks the expected managed revision **when a write starts**.
  With the same revision, after the first write changes the world, the second
  fails with `REVISION_CONFLICT` without executing its callback. A simulation
  step does not bump that revision. Observe again before deciding on a new edit.
- A cancelled queued turn never starts. After a write starts, optional
  `{signal}` is cooperative: pass it into cancellable operations yourself. If
  it has fired when the callback returns, the existing runtime mutation handles
  rollback. The next turn waits for settlement; abort cannot interrupt a stuck
  callback or undo a completed commit. Return or await every managed operation
  from the callback; never await another turn on the same lane from inside it.
- This orders cooperating callers only. Give the host exclusive control of
  clock steps, writes and snapshots if they must all agree on an order. Do not
  enable a separately advancing clock or write/observe native objects outside
  the lane and expect frame isolation. A known conflicting raw runtime write
  rejects scheduled access with `WORLD_MUTATION_BUSY`, not a partial snapshot.
- No rollback of external I/O, provider side effects or elapsed simulation.
  World disposal/quarantine is terminal for the lane. If a remote response is
  lost, that does **not** prove a write was rolled back: inspect the receipt
  with the original request ID or re-observe instead of blindly repeating it.
  MCP continues using its own existing authenticated session/request handling;
  this helper is not a distributed lock or a new wire protocol.
