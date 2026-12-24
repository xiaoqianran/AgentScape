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

The revision reflects managed scene edits; native transforms, physics and observations may evolve between pages at the same revision. This is a revision-checked object projection, **not a frame-atomic simulation snapshot**, event-history cursor or guarantee of physical verification.
