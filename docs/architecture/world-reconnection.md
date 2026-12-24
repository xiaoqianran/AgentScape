# Remote object snapshot recovery

After a transport failure, keep the **same authorized headless world session ID**. Close the old client and authenticate a new connection; do not create or restore another world implicitly.

```js
import { connect } from 'agentscape3d-engine/client';

const client = await connect({ url, token });
try {
  const snapshot = await client.snapshot(worldSessionId);
  // Replace the local object's projection as a unit, not incrementally.
  console.log(snapshot.revision, snapshot.objects);
  // If an action receipt was retained before disconnecting, read the job.
  // await client.execute('task.status', { jobId }, { world: worldSessionId });
} finally {
  await client.close();
}
```

`snapshot(world, options)` uses only the discovered, authenticated `world.status` and `query.objects` operations. The status read must resolve the explicit ID in the headless session manager. Live Studio is deliberately unsupported because non-code observations have no stable runtime binding and a project may switch runtimes without changing session ID or revision; any projectBinding in a page fails with SNAPSHOT_SCOPE_UNSUPPORTED. It checks the returned session, page schema, revision, total, offsets and distinct object IDs. The result is returned only after all pages match; a change in revision or total discards the partial attempt and starts from offset zero. It defaults to 100 objects/page, up to 100,000 objects, 1,000 pages per attempt and at most three attempts. Options `pageSize`, `maxObjects`, `attempts` can choose stricter limits (page size 1–1000; max objects 1–100000; attempts 1–3). The connection timeout bounds the whole snapshot; an optional signal can cancel it.

A missing or inaccessible session is an error, not permission to create a replacement. Malformed pages fail closed. An exhausted limit returns SNAPSHOT_LIMIT, repeated revision changes REVISION_CONFLICT. Authentication/transport errors are not retried. There is no resend of an unresolved edit, automatic reconnect, event replay, or persistent recovery journal. Use the returned revision when explicitly submitting a subsequent supported edit.

The revision reflects managed scene edits; native transforms, physics and observations may evolve between pages at the same revision. This is a revision-checked object projection, **not a frame-atomic simulation snapshot** or guarantee of physical verification.

## Bounded revision invalidations

Start the journal with `client.revisions(worldSessionId)`. It returns `snapshot-required` and a cursor bound to that headless session. Read the snapshot, replace the local projection, then poll with `{ after: { worldSessionId, revision: snapshot.revision } }`. If the page contains revisions or requires a snapshot, refresh the projection again; never replay a write. Save the last applied snapshot's cursor, not a cursor returned before refreshing. A changed or expired session cannot be resumed as another world implicitly.

The journal begins on first read, retains 128 revision numbers per observed runtime and is released with that runtime. A read returns at most 128 entries (32 by default), `hasMore` and a cursor. Missing history, a future or foreign cursor, or a detected revision gap returns `snapshot-required`. It does not retain object payloads, historical world state, job events, or physical frames; a revision invalidation means **read current state**, not apply a delta. It is polling on demand, not a push subscription. Runtime closure and owner isolation are enforced by the same headless session manager.

CLI equivalents:

```sh
agentscape world revisions --world UUID
agentscape world snapshot --world UUID --page-size 100
agentscape world revisions --world UUID --after-revision N --limit 32
```

Use the revision from the completed snapshot for `N`. A response with `status: 'snapshot-required'` is a successful read request, not a successful synchronization.
