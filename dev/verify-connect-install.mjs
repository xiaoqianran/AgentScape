// Run via npm --prefix sdk/connect run verify. Installs a real tarball outside the repo.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { startServer } from '../apps/mcp-server/main.mjs';

const run = promisify(execFile);
const root = resolve(import.meta.dirname, '..'), npm = process.env.npm_execpath;
if (!npm) throw new Error('Run npm --prefix sdk/connect run verify');
const base = await mkdtemp(join(tmpdir(), 'agentscape-connect-'));
let app;
try {
  const src = join(root, 'sdk/connect'), consumer = join(base, 'consumer');
  await mkdir(consumer);
  await writeFile(join(consumer, 'package.json'), '{"private":true,"type":"module"}');
  const name = 'agentscape3d-connect';
  const packed = await run(process.execPath, [npm, 'pack', '--silent', '--pack-destination', base], { cwd: src });
  const tar = join(base, packed.stdout.trim().split(/\r?\n/).at(-1));
  await run(process.execPath, [npm, 'install', '--ignore-scripts', '--no-fund', '--no-audit', tar], { cwd: consumer });
  const mod = join(consumer, 'node_modules', name);
  for (const file of ['client.mjs', 'client.d.mts', 'remote.mjs'])
    assert.deepEqual(await readFile(join(mod, 'dist', file)), await readFile(join(root, 'sdk/engine', file)));
  const lock = JSON.parse(await readFile(join(consumer, 'node_modules/.package-lock.json'), 'utf8'));
  const deps = Object.keys(lock.packages).filter(Boolean);
  for (const pkg of ['three', 'agentscape3d-engine', '@modelcontextprotocol/server', '@dimforge/rapier3d-compat', 'sharp', 'rolldown'])
    assert.ok(!deps.some(path => path.endsWith('node_modules/' + pkg)), 'Unexpected installed dependency: ' + pkg);

  const token = randomUUID(), other = randomUUID();
  app = await startServer({ port: 0, root: join(base, 'sessions'), dataRoot: join(base, 'assets'), toolProfile: 'scene',
    tokens: [{ identity: 'owner', token }, { identity: 'other', token: other }], codeExecution: { mode: 'disabled' } });
  const env = { ...process.env, NODE_PATH: '', AGENTSCAPE_WORLD: '', AGENTSCAPE_MCP_URL: 'http://127.0.0.1:' + app.port + '/mcp', AGENTSCAPE_MCP_TOKEN: token };
  const exec = (args, extra) => run(process.execPath, args, { cwd: consumer, env: { ...env, ...extra }, timeout: 30000 });
  const created = await exec(['--input-type=module', '-e', `
    import { connect } from 'agentscape3d-connect';
    const client = await connect({ url: process.env.AGENTSCAPE_MCP_URL, token: process.env.AGENTSCAPE_MCP_TOKEN });
    try { console.log(JSON.stringify(await client.execute('world.create'))); } finally { await client.close(); }
  `]);
  const world = JSON.parse(created.stdout).data.worldSessionId;
  assert.ok(world);
  const cli = join(mod, 'cli.mjs');
  const inspected = JSON.parse((await exec([cli, 'inspect', 'agent_01', '--world', world])).stdout);
  assert.equal(inspected.ok, true);
  await assert.rejects(exec([cli, 'inspect', 'agent_01', '--world', world], { AGENTSCAPE_MCP_TOKEN: other }),
    e => e.code === 1 && JSON.parse(e.stderr).error.code === 'SESSION_NOT_FOUND');
  await assert.rejects(exec([cli, 'navigation', 'move', 'agent_01', '--to', '4,0,2', '--world', world]),
    e => e.code === 2 && JSON.parse(e.stderr).error.code === 'REVISION_REQUIRED');
  console.log(JSON.stringify({ installedPackagesIncludingConnect: deps.length, byteIdenticalToEngine: true,
    sdkCreate: true, cliInspect: true, crossOwnerRejected: true, missingRevisionRejected: true }));
} finally {
  try { await app?.close(); } finally { await rm(base, { recursive: true, force: true, maxRetries: 3 }); }
}
