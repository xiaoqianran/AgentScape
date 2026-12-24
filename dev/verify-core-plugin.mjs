// Invoked by npm --prefix sdk/typescript run verify:plugin. No registry or worktree install.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, cpSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
const root = resolve(import.meta.dirname, '..');
const tmp = mkdtempSync(join(tmpdir(), 'agentscape-extension-test-'));
const npm = (args, cwd) => execFileSync(process.execPath, [process.env.npm_execpath, '--no-update-notifier', '--registry=http://127.0.0.1:9', ...args], {
  cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit']
});
try {
  const core = join(root, 'sdk/typescript'), fixture = join(root, 'tests/fixtures/third-party-core-plugin');
  execFileSync(process.execPath, [join(root, 'dev/build-sdk.mjs'), '--core'], { stdio: 'inherit' });
  const pack = cwd => {
    const name = JSON.parse(readFileSync(join(cwd, 'package.json'))).name;
    const result = JSON.parse(npm(['pack', '--json', '--silent', '--ignore-scripts', '--offline', '--pack-destination', tmp], cwd));
    return Array.isArray(result) ? result[0] : result[name];
  };
  const packed = pack(core);
  assert(packed.size < 100_000, 'Core exceeds 100 KB compressed');
  const files = [packed, pack(fixture), pack(join(root, 'node_modules/three'))];
  const consumer = join(tmp, 'consumer');
  mkdirSync(consumer);
  writeFileSync(join(consumer, 'package.json'), '{"name":"clean-core-plugin-consumer","private":true,"type":"module"}');
  npm(['install', '--offline', '--cache', join(tmp, 'cache'), '--ignore-scripts', '--no-audit', '--no-fund',
    ...files.map(f => join(tmp, f.filename))], consumer);
  const tree = JSON.parse(readFileSync(join(consumer, 'package-lock.json')));
  assert.deepEqual(Object.keys(tree.packages).sort(), ['', 'node_modules/agentscape3d', 'node_modules/example-agentscape-indicator', 'node_modules/three']);
  cpSync(join(fixture, 'consumer.mjs'), join(consumer, 'consumer.mjs'));
  execFileSync(process.execPath, ['consumer.mjs'], { cwd: consumer, stdio: 'inherit' });
  console.log('Packed Core + external plugin installed and exercised offline; Core', packed.size, 'bytes compressed.');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
