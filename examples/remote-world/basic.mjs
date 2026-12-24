// Run against an authorized owner endpoint. Creates and closes only its own
// fresh headless session; no model provider, browser or GPU is needed.
import { connect } from '../../sdk/engine/client.mjs';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

const client = await connect({
  token: process.env.AGENTSCAPE_MCP_TOKEN,
  url: process.env.AGENTSCAPE_MCP_URL
});
let world;
try {
  world = (await client.execute('world.create')).data.worldSessionId;
  const first = await client.snapshot(world);
  const created = await client.execute('object.create',
    { id: 'exampleCup', asset: 'builtin://cup', position: [4, 1, 4] },
    { world, requestId: randomUUID(), expectedRevision: first.revision });
  const table = await client.execute('object.create',
    { id: 'exampleTable', asset: 'builtin://table', position: [6, 0, 6] },
    { world, requestId: randomUUID(), expectedRevision: created.revision });
  const cursor = (await client.revisions(world)).data.cursor;
  assert.equal(cursor.revision, table.revision);
  const transforms = [
    { id: 'exampleCup', transform: { position: [5, 1, 4] } },
    { id: 'exampleTable', transform: { position: [7, 0, 6] } }
  ];
  const options = { expectedRevision: cursor.revision, requestId: randomUUID() };
  const receipt = await client.transformTransaction(world, transforms, options);
  assert.equal(receipt.mutation, 'committed');
  assert.equal(receipt.revision, cursor.revision + 1);
  assert.deepEqual(await client.transformTransaction(world, transforms, options), receipt);
  const changed = (await client.revisions(world, { after: cursor })).data;
  assert.deepEqual(changed.revisions, [receipt.revision]);
  const snapshot = await client.snapshot(world);
  for (const { id, transform } of transforms) {
    assert.deepEqual(snapshot.objects.find(object => object.id === id)?.transform.position, transform.position);
  }
  console.log(JSON.stringify({ world, revision: snapshot.revision, transaction: receipt.mutation, notified: changed.revisions }));
} finally {
  try { if (world) await client.execute('world.close', {}, { world }); }
  finally { await client.close(); }
}
