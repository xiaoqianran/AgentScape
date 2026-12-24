import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import { toWebRequest } from '@modelcontextprotocol/node';
import * as z from 'zod/v4';
import { worldOperationRequestSchema, listWorldOperations } from '../../application/scene/WorldOperationProtocol.js';
import { connect } from '../../sdk/engine/client.mjs';
import { startServer } from '../../apps/mcp-server/main.mjs';

it('re-authenticates into the existing world and recovers its paginated object state without replaying writes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'as-recovery-'));
  const token = randomUUID(), otherToken = randomUUID();
  let app, client, other, world;
  try {
    app = await startServer({ tokens: [{ identity: 'owner', token }, { identity: 'other', token: otherToken }],
      port: 0, root, dataRoot: join(root, 'assets'), codeExecution: { mode: 'disabled' } });
    const url = 'http://127.0.0.1:' + app.port + '/mcp';
    client = await connect({ url, token });
    world = (await client.execute('world.create')).data.worldSessionId;
    const before = await client.snapshot(world, { pageSize: 1 });
    expect(before.objects.length).toBe(before.total);
    const added = await client.execute('object.create', { id: 'recovery_cup', asset: 'builtin://cup', position: [4, 1, 4] },
      { world, expectedRevision: before.revision });
    await client.close();
    client = await connect({ url, token });
    const after = await client.snapshot(world, { pageSize: 1 });
    expect(after.worldSessionId).toBe(world);
    expect(after.revision).toBe(added.revision);
    expect(after.total).toBe(before.total + 1);
    expect(after.objects.filter(o => o.id === 'recovery_cup')).toHaveLength(1);
    expect((await client.execute('world.list')).data.sessions).toHaveLength(1);
    await expect(client.snapshot(world, { maxObjects: 1 })).rejects.toMatchObject({ code: 'SNAPSHOT_LIMIT' });
    await expect(client.snapshot(world, { signal: AbortSignal.abort() })).rejects.toMatchObject({ code: 'CANCELLED' });
    other = await connect({ url, token: otherToken });
    await expect(other.snapshot(world)).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
    await client.execute('world.close', {}, { world });
    await expect(client.snapshot(world)).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
  } finally {
    await other?.close();
    await client?.close();
    await app?.close();
    await rm(root, { recursive: true, force: true });
  }
}, 20000);

it('restarts only reads on changed revisions and rejects invalid or permanently changing pages', async () => {
  const token = randomUUID(), world = randomUUID();
  const calls = [];
  let mode = 'recover', revision = 5;
  const http = createServer(async (req, res) => {
    const handler = createMcpHandler(() => {
      const server = new McpServer({ name: 'snapshot-fixture', version: '1' });
      server.registerTool('world_operation_list', { description: 'List', inputSchema: z.object({}) },
        async () => ({ content: [{ type: 'text', text: JSON.stringify({ version: 1, operations: listWorldOperations(n => ['scene_observe', 'session_status', 'scene_revision_read'].includes(n)) }) }] }));
      server.registerTool('world_operation_execute', { description: 'Execute', inputSchema: worldOperationRequestSchema },
        async args => {
          if (args.operation === 'world.status') {
            const status = mode === 'studio' ? { ok: false, error: { code: 'SESSION_NOT_FOUND' } } : { ok: true, data: { worldSessionId: args.worldSessionId } };
            return { content: [{ type: 'text', text: JSON.stringify({ version: 1, operation: args.operation,
              worldSessionId: args.worldSessionId, ...status }) }] };
          }
          if (args.operation === 'world.revisions') {
            const cursor = { worldSessionId: world, revision: 6 };
            const data = mode === 'revision-gap' ? { status:'ok', cursor:{...cursor,revision:7}, revisions:[7],hasMore:false } :
              mode === 'revision-stalled' ? { status:'ok',cursor:{...cursor,revision:5},revisions:[],hasMore:true } :
              mode === 'revision-foreign' ? { status:'snapshot-required',cursor:{...cursor,worldSessionId:randomUUID()},revisions:[],hasMore:false } :
              {status:'snapshot-required',cursor,revisions:[6],hasMore:false};
            return {content:[{type:'text',text:JSON.stringify({version:1,operation:args.operation,worldSessionId:world,ok:true,data})}]};
          }
          const { offset } = args.params;
          calls.push([args.operation, offset]);
          if (mode === 'unstable' || (mode === 'recover' && calls.length === 2)) revision++;
          const id = mode === 'duplicate' ? 'duplicate' : 'r' + revision + '-' + offset;
          const data = { schema: 'agentscape.scene-object-page', schemaVersion: 1, revision, offset,
            total: 2, objects: [{ id }], nextOffset: offset === 0 ? (mode === 'invalid' ? 0 : 1) : null,
            ...(mode === 'binding' && offset === 1 ? { projectBinding: { projectId: 'new-project', projectRevision: 1,
              runningRevision: 1, runtimeId: 'different-runtime' } } : {}) };
          return { content: [{ type: 'text', text: JSON.stringify({ version: 1, operation: args.operation,
            worldSessionId: args.worldSessionId, revision, ok: true, data }) }] };
        });
      return server;
    });
    res.on('close', () => handler.close().catch(() => {}));
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      const response = await handler.fetch(await toWebRequest(req, body), { parsedBody: body });
      res.writeHead(response.status, Object.fromEntries(response.headers)).end(Buffer.from(await response.arrayBuffer()));
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  let client;
  try {
    await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
    client = await connect({ url: 'http://127.0.0.1:' + http.address().port + '/mcp', token });
    expect(await client.snapshot(world, { pageSize: 1 })).toEqual({ worldSessionId: world, revision: 6, total: 2,
      objects: [{ id: 'r6-0' }, { id: 'r6-1' }] });
    expect(calls).toEqual([0, 1, 0, 1].map(offset => ['query.objects', offset]));
    mode = 'unstable'; calls.length = 0;
    await expect(client.snapshot(world, { pageSize: 1, attempts: 2 })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
    expect(calls).toEqual([0, 1, 0, 1].map(offset => ['query.objects', offset]));
    mode = 'invalid';
    await expect(client.snapshot(world, { pageSize: 1 })).rejects.toMatchObject({ code: 'INVALID_OBJECT_PAGE' });
    mode = 'duplicate';
    await expect(client.snapshot(world, { pageSize: 1 })).rejects.toMatchObject({ code: 'INVALID_OBJECT_PAGE' });
    mode = 'binding'; calls.length = 0;
    // A different runtime can have identical revision and total; reject it.
    await expect(client.snapshot(world, { pageSize: 1 })).rejects.toMatchObject({ code: 'SNAPSHOT_SCOPE_UNSUPPORTED' });
    expect(calls).toEqual([0, 1].map(offset => ['query.objects', offset]));
    mode = 'studio'; calls.length = 0;
    await expect(client.snapshot(world)).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
    expect(calls).toEqual([]);
    for (const invalid of ['revision-gap','revision-stalled','revision-foreign','revision-reset-with-entries']) {
      mode = invalid;
      await expect(client.revisions(world,{ after:{worldSessionId:world,revision:5} })).rejects.toMatchObject({code:'INVALID_REVISION_PAGE'});
    }
  } finally {
    await client?.close();
    http.closeAllConnections();
    await new Promise(resolve => http.close(resolve));
  }
}, 20000);
