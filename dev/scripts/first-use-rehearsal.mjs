// Automated first-use rehearsal: clean consumer dir -> npm registry install
// (agentscape3d latest + three) -> core attach/invoke smoke, each phase timed.
// This rehearses the install path only. It does NOT substitute for the human
// first-use record in docs/first-use-check.md.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const keep = process.argv.includes('--keep');
const consumer = mkdtempSync(join(tmpdir(), 'agentscape-first-use-'));
const phases = {};
const timed = (name, fn) => { const t = performance.now(); const r = fn(); phases[name] = Math.round(performance.now() - t); return r; };
const npm = (args, cwd) => {
  const cli = process.env.npm_execpath;
  if (cli) return execFileSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'] });
  const r = spawnSync('npm', args, { cwd, encoding: 'utf8', shell: true });
  if (r.status !== 0) throw new Error('npm ' + args.join(' ') + ' failed: ' + r.stderr);
  return r.stdout;
};
try {
  writeFileSync(join(consumer, 'package.json'), JSON.stringify({ name: 'agentscape-first-use-consumer', private: true, type: 'module' }));
  timed('installMs', () => npm(['install', '--no-audit', '--no-fund', 'agentscape3d', 'three'], consumer));
  const installed = JSON.parse(readFileSync(join(consumer, 'package.json'), 'utf8')).dependencies;
  writeFileSync(join(consumer, 'smoke.mjs'), `
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { attach } from 'agentscape3d';
const scene = new THREE.Scene();
const door = new THREE.Group(); scene.add(door);
const world = attach(scene);
world.register(door, { id: 'door', type: 'custom-door',
  read: () => ({ angle: door.rotation.y }),
  actions: { open: () => { door.rotation.y = -Math.PI / 2; } } });
await world.invoke('door', 'open');
assert.equal(door.rotation.y, -Math.PI / 2);
world.dispose();
console.log('first-use smoke passed');
`);
  const out = timed('smokeMs', () => execFileSync(process.execPath, ['smoke.mjs'], { cwd: consumer, encoding: 'utf8' }));
  if (!out.includes('passed')) throw new Error('smoke output missing pass marker');
  console.log(JSON.stringify({
    schema: 'agentscape.first-use-rehearsal', schemaVersion: 1,
    date: new Date().toISOString(), node: process.version, platform: process.platform,
    installed, phases, totalMs: phases.installMs + phases.smokeMs,
    consumerDir: keep ? consumer : null,
    note: 'Automated install-path rehearsal only; not a human first-use record.'
  }, null, 2));
} finally {
  if (!keep) rmSync(consumer, { recursive: true, force: true });
}
