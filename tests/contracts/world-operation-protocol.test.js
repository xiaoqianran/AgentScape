import { expect, it, vi } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { startServer } from '../../apps/mcp-server/main.mjs';
import { dispatchWorldOperation, listWorldOperations } from '../../application/scene/WorldOperationProtocol.js';

const request = (operation, params = {}, context = {}) => ({ version: 1, operation, params, ...context });

it('only advertises operations whose underlying tool is available and rejects invalid envelopes before dispatch', async () => {
  expect(listWorldOperations(tool => tool === 'scene_observe').map(x => x.name)).toEqual(['object.inspect', 'query.objects']);
  const invoke = vi.fn();
  for (const [input, code] of [
    [{ ...request('world.list'), version: 2 }, 'INVALID_ARGUMENTS'],
    [request('constructor'), 'UNKNOWN_OPERATION'],
    [request('query.objects', { limit: 0 }), 'INVALID_ARGUMENTS'],
    [request('world.status'), 'WORLD_SESSION_REQUIRED'],
    [request('world.create', {}, { requestId: randomUUID() }), 'REQUEST_ID_UNSUPPORTED'],
    [request('object.remove', { id: 'cup' }), 'REQUEST_ID_REQUIRED'],
    [request('query.objects', {}, { expectedRevision: 0 }), 'EXPECTED_REVISION_UNSUPPORTED'],
    [request('query.objects', { worldSessionId: randomUUID() }), 'INVALID_ARGUMENTS']
  ]) expect(await dispatchWorldOperation(input, invoke)).toMatchObject({ ok: false, error: { code } });
  expect(invoke).not.toHaveBeenCalled();
});

it('never interprets acceptance, rollback, cancellation or a skill error as a completed edit', async () => {
  const input = request('object.remove', { id: 'test' }, { requestId: randomUUID() });
  for (const [body, code] of [
    [{ status: 'accepted' }, 'INVALID_OPERATION_RESULT'],
    [{ status: 'cancelled' }, 'ACTION_CANCELLED'],
    [{ committed: false, rolledBack: true, reason: 'BATCH_NOT_COMMITTED' }, 'BATCH_NOT_COMMITTED'],
    [{ success: false, error: { code: 'invalid_input' } }, 'INVALID_ARGUMENTS']
  ]) expect(await dispatchWorldOperation(input, () => body)).toMatchObject({ ok: false, requestId: input.requestId, error: { code } });
  const hidden = await dispatchWorldOperation(input, () => { throw new Error('internal user file path'); });
  expect(hidden.error).toEqual({ code: 'RUNTIME_ERROR' });
  expect(JSON.stringify(hidden)).not.toContain('internal user');
});

it('reuses owner-scoped headless execution, real scene revision, bounded replay, failures and verification evidence', async () => {
  const root = await mkdtemp(join(tmpdir(), 'world-operation-'));
  const tokens = ['owner', 'other'].map(identity => ({ identity, token: randomBytes(32).toString('hex') }));
  const server = await startServer({ root, dataRoot: join(root, 'data'), tokens, port: 0 });
  const clients = [];
  async function connect(token) {
    const client = new Client({ name: 'world-operation-test', version: '1' });
    clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${server.port}/mcp`), {
      requestInit: { headers: { Authorization: 'Bearer ' + token } }
    }));
    return async input => dispatchWorldOperation(input, async (name, args) => {
      const result = await client.callTool({ name, arguments: args });
      return JSON.parse(result.content[0].text);
    });
  }
  try {
    const run = await connect(tokens[0].token), other = await connect(tokens[1].token);
    const created = await run(request('world.create'));
    expect(created.ok).toBe(true);
    const context = { worldSessionId: created.data.worldSessionId };
    expect((await other(request('world.list'))).data.sessions).toEqual([]);
    expect(await other(request('world.status', {}, context))).toMatchObject({ ok: false, error: { code: 'SESSION_NOT_FOUND' } });
    const initial = await run(request('query.objects', { limit: 1 }, context));
    expect(initial).toMatchObject({ ok: true, data: { objects: [expect.any(Object)] } });
    const write = { ...context, requestId: randomUUID(), expectedRevision: initial.revision };
    const create = request('object.create', { id: 'protocolCup', asset: 'builtin://cup', position: [4, 1, 4] }, write);
    const added = await run(create);
    expect(added).toMatchObject({ ok: true, mutation: 'committed', verification: { status: 'not-requested' } });
    expect(added.revision).toBeGreaterThan(initial.revision);
    expect(await run(create)).toEqual(added);
    expect(await run(request('object.remove', { id: 'protocolCup' }, write))).toMatchObject({ ok: false, error: { code: 'IDEMPOTENCY_CONFLICT' } });
    expect(await run(request('object.remove', { id: 'protocolCup' }, { ...write, requestId: randomUUID() }))).toMatchObject({ ok: false, error: { code: 'REVISION_CONFLICT' } });
    const duplicate = await run(request('object.create', create.params, { ...context, requestId: randomUUID() }));
    expect(duplicate).toMatchObject({ ok: false, mutation: 'none', revision: added.revision, error: { code: 'DUPLICATE_ID' } });
    const moved = await run(request('object.setTransform', { id: 'protocolCup', transform: { position: [6, 1, 6] } },
      { ...context, requestId: randomUUID(), expectedRevision: added.revision }));
    expect(moved).toMatchObject({ ok: true, mutation: 'committed' });
    const page = await run(request('query.objects', {}, context));
    expect(page.data.objects.find(object => object.id === 'protocolCup').transform.position).toEqual([6, 1, 6]);
    expect(await run(request('object.inspect', { id: 'protocolCup' }, context))).toMatchObject({ ok: true });
    const saved = await run(request('world.save', {}, context));
    expect(saved).toMatchObject({ ok: true, data: { saveId: expect.any(String) } });
    const restore = request('world.restore', { saveId: saved.data.saveId }, { requestId: randomUUID() });
    const restored = await run(restore);
    expect(restored.ok).toBe(true);
    expect(restored.data.worldSessionId).not.toBe(context.worldSessionId);
    expect((await run(restore)).data.worldSessionId).toBe(restored.data.worldSessionId);
    expect((await other(restore)).ok).toBe(false);
    const copy = { worldSessionId: restored.data.worldSessionId };
    expect((await run(request('object.inspect', { id: 'protocolCup' }, copy))).ok).toBe(true);
    expect((await run(request('world.close', {}, copy))).ok).toBe(true);
    const bundle = await run(request('scene.save', { format: 'inline' }, context));
    expect(bundle).toMatchObject({ ok: true, data: { value: { project: { objects: expect.any(Array) } } } });
    const archived = await run(request('scene.save', { format: 'world-file' }, context));
    expect(archived).toMatchObject({ ok: true, data: { value: { fileId: expect.any(String), bytes: expect.any(Number) } } });

    const interaction = request('scene.interact', { interaction: { action: 'open', actor: 'agent_01', target: 'cabinet_01' } },
      { ...context, requestId: randomUUID() });
    const accepted = await run(interaction);
    expect(accepted).toMatchObject({ ok: true, data: { id: expect.stringMatching(/^job_/) } });
    expect(accepted.verification).toBeUndefined();
    expect((await run(interaction)).data.id).toBe(accepted.data.id);
    const job = { jobId: accepted.data.id };
    let outcome;
    for (let i = 0; i < 200; i++) {
      outcome = await run(request('task.status', job, context));
      if (outcome.data?.status !== 'running') break;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    expect(outcome).toMatchObject({ ok: true, data: { status: 'succeeded' }, verification: { status: 'verified' } });
    expect((await run(request('task.cancel', job, context))).data.status).toBe('succeeded');
    expect(await run(request('task.status', { jobId: 'job_000' }, context))).toMatchObject({ ok: false, error: { code: 'JOB_NOT_FOUND' } });
    expect(await run(request('object.remove', { id: 'protocolCup' }, { ...context, requestId: randomUUID() }))).toMatchObject({ ok: true });
    expect(await run(request('object.inspect', { id: 'protocolCup' }, context))).toMatchObject({ ok: false, error: { code: 'OBJECT_NOT_FOUND' } });
    expect(await run(request('world.close', {}, context))).toMatchObject({ ok: true, data: { state: 'closed' } });
    expect((await run(request('world.list'))).data.sessions).toEqual([]);
  } finally {
    await Promise.all(clients.map(client => client.close()));
    await server.close();
    await rm(root, { recursive: true, force: true });
  }
}, 60000);
