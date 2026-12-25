// Run via npm --prefix sdk/connect run verify. Installs a real tarball outside the repo.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = resolve(import.meta.dirname, '..'), npm = process.env.npm_execpath;
if (!npm) throw new Error('Run npm --prefix sdk/connect run verify');
const released = process.argv.includes('--released-server');
if (process.argv[2] === '--installed-host-worker') {
  await verify(process.argv[3]);
} else {
  const base = await mkdtemp(join(tmpdir(), 'agentscape-connect-'));
  try {
    // Windows cannot remove the old Engine's native DLLs until its process exits.
    if (released) {
      const { stdout } = await run(process.execPath, [import.meta.filename, '--installed-host-worker', base, '--released-server']);
      process.stdout.write(stdout);
    } else await verify(base);
  } finally { await rm(base, {recursive:true, force:true, maxRetries:3}); }
}

async function verify(base) {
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
  let serverModule = new URL('../apps/mcp-server/main.mjs', import.meta.url);
  if (released) {
    // The old server is a separate host; its dependencies must never satisfy client imports.
    const host = join(base, 'released-host');
    await mkdir(host);
    await writeFile(join(host, 'package.json'), '{"private":true,"type":"module"}');
    await run(process.execPath, [npm, 'install', '--ignore-scripts', '--no-audit', '--no-fund',
      'agentscape3d-engine@1.1.0', 'three@0.187.0'], {cwd:host});
    // Accept a registry mirror only when its tarball matches the pinned public release.
    const oldLock = JSON.parse(await readFile(join(host, 'package-lock.json'), 'utf8'));
    assert.equal(oldLock.packages['node_modules/agentscape3d-engine'].integrity,
      'sha512-d9ZS01ESAN5AAZPj+g0uv8LoG3t7Eh1AVX6/Fzx4ifw4YhOktTDTWZA7G050NKTgVE3xYzSmN5oqWk46/PnWEA==');
    const entry = join(host, 'server.mjs');
    await writeFile(entry, "export { startServer } from 'agentscape3d-engine/mcp';");
    serverModule = pathToFileURL(entry);
  }
  const {startServer} = await import(serverModule.href);
  const app = await startServer({ port: 0, root: join(base, 'sessions'), dataRoot: join(base, 'assets'), toolProfile: 'scene',
    tokens: [{ identity: 'owner', token }, { identity: 'other', token: other }], codeExecution: { mode: 'disabled' } });
  try { await verifyClient({app, token, other, consumer, mod, deps}); }
  finally { await app.close(); }
}

async function verifyClient({app, token, other, consumer, mod, deps}) {
  const env = { ...process.env, NODE_PATH: '', AGENTSCAPE_WORLD: '', AGENTSCAPE_MCP_URL: 'http://127.0.0.1:' + app.port + '/mcp', AGENTSCAPE_MCP_TOKEN: token };
  const exec = (args, extra) => run(process.execPath, args, { cwd: consumer, env: { ...env, ...extra }, timeout: 30000 });
  await copyFile(join(root, 'tests/fixtures/connect-consumer/accept.mts'), join(consumer, 'accept.mts'));
  await exec([join(root, 'node_modules/typescript/bin/tsc'), '--strict', '--skipLibCheck', 'false',
    '--module', 'NodeNext', '--target', 'ES2022', '--outDir', 'out', 'accept.mts']);
  const created = await exec(['--input-type=module', '-e', `
    import { exercise } from './out/accept.mjs';
    console.log(JSON.stringify(await exercise(process.env.AGENTSCAPE_MCP_URL, process.env.AGENTSCAPE_MCP_TOKEN)));
  `]);
  const {world, first, replay, expectedRevision, revision} = JSON.parse(created.stdout);
  assert.equal(first.ok, true);
  assert.deepEqual(replay, first);
  assert.equal(revision, expectedRevision + 1);
  assert.ok(world);
  const cli = join(mod, 'cli.mjs');
  const inspected = JSON.parse((await exec([cli, 'inspect', 'agent_01', '--world', world])).stdout);
  assert.equal(inspected.ok, true);
  await assert.rejects(exec([cli, 'inspect', 'agent_01', '--world', world], { AGENTSCAPE_MCP_TOKEN: other }),
    e => e.code === 1 && JSON.parse(e.stderr).error.code === 'SESSION_NOT_FOUND');
  await assert.rejects(exec([cli, 'navigation', 'move', 'agent_01', '--to', '4,0,2', '--world', world]),
    e => e.code === 2 && JSON.parse(e.stderr).error.code === 'REVISION_REQUIRED');
  console.log(JSON.stringify({ installedPackagesIncludingConnect: deps.length, byteIdenticalToEngine: true,
    server:released ? 'npm:agentscape3d-engine@1.1.0' : 'source', strictExternalTypes:true, exactReplay:true,
    sdkCreate: true, cliInspect: true, crossOwnerRejected: true, missingRevisionRejected: true }));
}
