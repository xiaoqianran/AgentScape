import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../apps/mcp-server/main.mjs';
import { connect } from '../../sdk/engine/client.mjs';

const cliPath = fileURLToPath(new URL('../../sdk/engine/cli.mjs', import.meta.url));

function cli(url, token, ...args) {
  let stdin = '', world = '';
  if (typeof args.at(-1) === 'object') ({ stdin = '', world = '' } = args.pop());
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliPath, ...args], { windowsHide: true, env: { ...process.env,
      AGENTSCAPE_MCP_TOKEN: token, AGENTSCAPE_MCP_URL: url, AGENTSCAPE_WORLD: world } });
    let stdout = '', stderr = '';
    const deadline = setTimeout(() => { child.kill(); reject(new Error('CLI subprocess exceeded test deadline')); }, 15000);
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.stdin.on('error', () => {});
    child.on('error', error => { clearTimeout(deadline); reject(error); });
    child.on('close', code => { clearTimeout(deadline); resolve({ code, stdout, stderr }); });
    child.stdin.end(stdin);
  });
}

function success(result) {
  expect(result.stderr).toBe('');
  expect(result.code, result.stderr || result.stdout).toBe(0);
  const data = JSON.parse(result.stdout);
  expect(data).toMatchObject({ version: 1, ok: true });
  return data;
}

function failure(result, exitCode, code) {
  expect(result.stdout).toBe('');
  expect(result.code, result.stderr).toBe(exitCode);
  const data = JSON.parse(result.stderr);
  expect(data).toMatchObject({ version: 1, ok: false, error: { code } });
  return data;
}

async function withServer(profile, test) {
  const root = await mkdtemp(join(tmpdir(), 'asc-cli-'));
  const token = randomUUID(), otherToken = randomUUID();
  let app;
  try {
    app = await startServer({ tokens: [{ identity: 'tester', token }, { identity: 'other', token: otherToken }],
      toolProfile: profile, port: 0, root, dataRoot: join(root, 'assets'), codeExecution: { mode: 'disabled' } });
    await test('http://127.0.0.1:' + app.port + '/mcp', token, otherToken);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true });
  }
}

it('uses one authenticated headless world across real HTTP MCP, Node client and CLI subprocesses', async () => {
  await withServer('full', async (url, token, otherToken) => {
    const run = (...args) => cli(url, token, ...args);
    const tokenlessHelp = await cli(url, '', '--help');
    expect(tokenlessHelp.code).toBe(0);
    expect(tokenlessHelp.stdout).toContain('object update');
    const info = success(await run('--json', 'connect'));
    expect(info.data.operations.map(item => item.name)).toEqual(expect.arrayContaining([
      'object.create', 'object.setTransform', 'object.remove', 'query.objects', 'world.save', 'scene.interact', 'task.status'
    ]));
    expect(info.data.tools).toContain('scene_apply');
    expect(JSON.stringify(info)).not.toContain(token);
    const world = success(await run('world', 'open')).data.worldSessionId;
    const config = { world };
    expect(success(await run('world', 'list', config)).data.sessions).toHaveLength(1);
    expect(success(await run('status', config)).data.worldSessionId).toBe(world);
    expect(success(await run('doctor', config)).data).toMatchObject({
      authorized: true, worldOperationVersion: 1, world: { worldSessionId: world }
    });
    const client = await connect({ url, token });
    const other = await connect({ url, token: otherToken });
    try {
      const page = success(await run('query', '--limit', '2', config));
      expect(page.data.objects).toHaveLength(2);
      expect(page.data.nextOffset).toBe(2);
      expect(success(await run('op', 'query.objects', '--stdin', { ...config, stdin: '{"limit":1}' })).data.objects).toHaveLength(1);
      const requestId = randomUUID();
      const createArgs = ['object', 'create', 'cup', '--name', 'cli_cup', '--position', '4,1,4',
        '--expected-revision', String(page.revision), '--request-id', requestId, config];
      const added = success(await run(...createArgs));
      expect(added).toMatchObject({ operation: 'object.create', mutation: 'committed', requestId });
      expect(success(await run(...createArgs))).toEqual(added);
      expect((await client.call('scene_observe', { target: 'cli_cup' }, { world })).data.id).toBe('cli_cup');
      await expect(other.execute('object.inspect', { id: 'cli_cup' }, { world })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
      const rejected = await cli(url, randomUUID(), 'connect');
      failure(rejected, 1, 'AUTHENTICATION_FAILED');
      expect(rejected.stderr).not.toContain(token);
      failure(await run('object', 'delete', 'cli_cup', '--expected-revision', String(page.revision), config), 1, 'REVISION_CONFLICT');
      failure(await run('object', 'delete', 'cli_cup', '--request-id', requestId, config), 1, 'IDEMPOTENCY_CONFLICT');
      failure(await run('object', 'create', 'box', '--expected-revision', String(added.revision), config), 2, 'INVALID_ARGUMENTS');
      failure(await run('object', 'create', 'box', '--request-id', randomUUID(), config), 2, 'INVALID_ARGUMENTS');
      failure(await run('call', 'scene_observe', '--stdin', { ...config, stdin: '[invalid' }), 2, 'INVALID_ARGUMENTS');
      success(await run('object', 'create', 'box', '--name', 'cli_box', '--position', '5,1,-5', config));
      success(await run('object', 'scale', 'cli_box', '--uniform', '2', config));
      success(await run('object', 'update', 'cli_box', '--position', '4,2,-5', config));
      expect(success(await run('inspect', 'cli_box', config)).data.id).toBe('cli_box');
      const list = success(await run('object', 'list', config));
      const box = list.data.objects.find(item => item.id === 'cli_box');
      expect(box.transform).toMatchObject({ position: [4, 2, -5], scale: 2 });
      expect(box.transform.quaternion).toHaveLength(4);
      const batch = failure(await run('op', 'scene.batch', '--stdin', { ...config, stdin: JSON.stringify({
        operations: [
          { type: 'add', model: { id: 'cli_partial', asset: 'builtin://cup', position: [7, 1, 7] } },
          { type: 'add', model: { id: 'cli_partial', asset: 'builtin://cup', position: [8, 1, 8] } }
        ]
      }) }), 1, 'DUPLICATE_ID');
      expect(batch.details).toMatchObject({ mutation: 'partial', data: { appliedCount: 1, failedIndex: 1 } });
      expect(success(await run('inspect', 'cli_partial', config)).data.id).toBe('cli_partial');

      const scene = success(await run('scene', 'observe', config));
      expect(scene.data.objects.some(item => item.id === 'cli_box')).toBe(true);
      const bundle = success(await run('scene', 'save', config));
      expect(bundle.data.value.project.objects.some(item => item.id === 'cli_cup')).toBe(true);
      failure(await run('world', 'save', config), 1, 'WORLD_ASSET_NOT_PUBLISHED');
      success(await run('object', 'delete', 'cli_box', config));
      failure(await run('object', 'get', 'cli_box', config), 1, 'OBJECT_NOT_FOUND');
      const saved = success(await run('world', 'save', config));
      const restored = success(await run('world', 'restore', saved.data.saveId, config));
      expect(restored.data.worldSessionId).not.toBe(world);
      expect(success(await run('object', 'get', 'cli_cup', { world: restored.data.worldSessionId })).data.id).toBe('cli_cup');
      success(await run('world', 'close', { world: restored.data.worldSessionId }));

      const started = success(await run('scene', 'interact', '--stdin', {
        ...config, stdin: JSON.stringify({ action: 'open', actor: 'agent_01', target: 'cabinet_01' })
      }));
      expect(started.verification).toBeUndefined();
      expect(started.data.id).toMatch(/^job_/);
      const reported = success(await run('task', 'status', started.data.id, config));
      expect(reported.data.status).toMatch(/^(running|succeeded)$/);
      success(await run('task', 'cancel', started.data.id, config));

      success(await run('object', 'delete', 'cli_cup', config));
      success(await run('world', 'close', config));
      expect(success(await run('world', 'list', config)).data.sessions).toEqual([]);
    } finally { await Promise.all([client.close(), other.close()]); }
  });
}, 90000);

it('filters the canonical catalog and execution identically, without adding operations to restricted routes', async () => {
  await withServer('scene', async (url, token) => {
    const client = await connect({ url, token });
    try {
      const names = (await client.operations()).map(item => item.name);
      expect(names).toContain('scene.save');
      expect(names).not.toContain('world.save');
      expect(names).not.toContain('world.restore');
      expect(client.tools.some(tool => tool.name === 'world_save')).toBe(false);
      const { data: { worldSessionId: world } } = await client.execute('world.create');
      failure(await cli(url, token, 'world', 'save', { world }), 2, 'OPERATION_UNAVAILABLE');
      await expect(client.call('world_operation_execute', {
        version: 1, operation: 'world.save', params: {}, worldSessionId: world
      })).rejects.toMatchObject({ code: 'OPERATION_UNAVAILABLE' });
      const request = async (path, method, params, bearer = token) => fetch(new URL(path, url), {
        method: 'POST', headers: { Authorization: 'Bearer ' + bearer, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
      });
      const restricted = await (await request('/agent-mcp', 'tools/list', {})).json();
      expect(restricted.result.tools.some(tool => tool.name.startsWith('world_operation_'))).toBe(false);
      const denied = await (await request('/agent-mcp', 'tools/call', {
        name: 'world_operation_execute', arguments: { version: 1, operation: 'world.create', params: {} }
      })).json();
      expect(denied.error).toBeTruthy();
      expect((await request('/actor-mcp', 'tools/list', {})).status).toBe(401);
      const legacy = await connect({ url: new URL('/agent-mcp', url).href, token });
      try {
        expect(await legacy.operations()).toEqual([]);
        const page = await legacy.call('scene_observe', { limit: 1 }, { world });
        expect(page.data.objects).toHaveLength(1);
      } finally { await legacy.close(); }
      await client.execute('world.close', {}, { world });
    } finally { await client.close(); }
  });
}, 45000);

it('advances exactly the requested fixed ticks through the scene-profile CLI and replays without advancing again', async () => {
  await withServer('scene', async (url, token, otherToken) => {
    const client = await connect({ url, token });
    const other = await connect({ url, token: otherToken });
    try {
      const spec = (await client.operations()).find(item => item.name === 'simulation.step');
      expect(spec).toMatchObject({ mode: 'simulation', worldSessionId: 'required', requestId: 'required',
        supportsExpectedRevision: true, inputSchema: { properties: { steps: { minimum: 1, maximum: 600 } } } });
      const { data: { worldSessionId: world, tick } } = await client.execute('world.create');
      const { revision } = await client.execute('query.objects', { limit: 1 }, { world });
      expect(Number.isSafeInteger(revision)).toBe(true);
      const requestId = randomUUID();
      const args = ['simulate', 'step', '--steps', '4', '--request-id', requestId, '--expected-revision', String(revision), { world }];
      const first = success(await cli(url, token, ...args));
      expect(first).toMatchObject({ operation: 'simulation.step', requestId, worldSessionId: world, data: { value: { advanced: 4 } } });
      expect(first.verification).toEqual({ status: 'not-requested', evidence: null });
      expect(success(await cli(url, token, ...args))).toEqual(first);
      await expect(client.execute('simulation.step', { steps: 5 }, { world, requestId, expectedRevision: revision }))
        .rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
      await expect(client.execute('simulation.step', { steps: 1 }, { world, expectedRevision: revision + 1 }))
        .rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
      await expect(other.execute('simulation.step', { steps: 1 }, { world }))
        .rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
      failure(await cli(url, token, 'simulate', 'step', '--steps', '601', { world }), 2, 'INVALID_ARGUMENTS');
      expect((await client.execute('world.status', {}, { world })).data.tick).toBe(tick + 4);
      await client.execute('world.close', {}, { world });
    } finally { await Promise.all([client.close(), other.close()]); }
  });
}, 45000);

it('reports a bounded real network timeout and refuses to send bearer credentials over remote HTTP', async () => {
  let requests = 0;
  const slow = createServer(() => { requests++; });
  await new Promise(resolve => slow.listen(0, '127.0.0.1', resolve));
  const token = randomUUID(), url = 'http://127.0.0.1:' + slow.address().port + '/mcp';
  try {
    const result = await cli(url, token, 'connect', '--timeout', '250');
    failure(result, 124, 'TIMEOUT');
    expect(result.stderr).not.toContain(token);
    expect(requests).toBeGreaterThan(0);
    failure(await cli('http://example.invalid/mcp', token, 'connect'), 2, 'INVALID_ARGUMENTS');
    failure(await cli(url + '?secret=value', token, 'connect'), 2, 'INVALID_ARGUMENTS');
    failure(await cli(url, token, 'bogus'), 2, 'UNKNOWN_COMMAND');
  } finally {
    slow.closeAllConnections();
    await new Promise(resolve => slow.close(resolve));
  }
}, 20000);
