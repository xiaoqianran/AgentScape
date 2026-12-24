# Watch managed world revisions

Use this when a headless client's cached view needs invalidating as soon as another
client edits the scene. A watch does **not** send every physics frame, object data,
actor actions, Studio edits, or a durable event log. Native Three.js edits that never
commit a managed revision do not wake subscribers.

## CLI

Set the usual `AGENTSCAPE_MCP_URL`, `AGENTSCAPE_MCP_TOKEN`, and `AGENTSCAPE_WORLD`.
Run `agentscape world watch` in one terminal; edit the world from another client.
Each stdout line is a JSON revision page. Use Ctrl+C to exit.

```sh
agentscape world watch --after-revision 12 --limit 32 --count 2
```

Use the real last processed revision (12 is an example). The first line acknowledges
the cursor: it may be an empty `ok` page, a page of missed revisions, or
`snapshot-required`. `--count` counts all pages, including that first line.
Without `--count` the stream stays open; an explicit `--timeout` bounds the run.

## Node

```js
const controller = new AbortController();
try {
  for await (const page of client.watchRevisions(world, { after: savedCursor, signal: controller.signal })) {
    if (page.status === 'snapshot-required' || page.revisions.length) {
      const snapshot = await client.snapshot(world);
      render(snapshot.objects); // application callback
    }
    await saveCursor(page.cursor); // persist only after successfully handling this page
  }
} finally {
  await client.close();
}
```

For an unattended watcher, reconnect explicitly with backoff after a network error.
Pass the last **processed** cursor unchanged. A new/restored world needs a snapshot;
never reinterpret the old revision as belonging to the new ID. A refresh can include
edits newer than the notification; refreshing twice is safe. Do not replay writes.
Abort the signal to interrupt a pending read; breaking the loop or closing the
client releases the stream. A closed session or quarantined world ends the stream.

## HTTP and limits

`POST /world-events` takes the same owner bearer and host/origin checks as owner
MCP. It is a sibling route to `/mcp` on the same port. Send
`{"worldSessionId":"<uuid>","after":{"worldSessionId":"<uuid>","revision":12},"limit":32}`;
`after` and `limit` are optional. It returns UTF-8 NDJSON, not WebSockets,
SSE, or an extra MCP tool. Actor capabilities and project-scoped requests cannot
watch owner worlds. The ordinary `world.revisions` operation remains available.

Up to 8 simultaneous readers per world share its 128-revision journal. Active
readers are notified on commit. A full response buffer pauses delivery; when it
drains, the sender reads the journal again, sending `snapshot-required` if
retention was exceeded. Blank keepalives every 20 s neither read world state
nor renew the session TTL. A still-backpressured socket is closed at a heartbeat.
Proxies must allow streaming responses without buffering.
