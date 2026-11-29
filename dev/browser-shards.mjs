import { readdirSync, readFileSync } from 'node:fs';
import { resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '..');
const browserDir = resolve(root, 'tests/browser');

export function browserFiles(directory = browserDir) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? browserFiles(path) : entry.isFile() && entry.name.endsWith('.spec.js')
      ? [relative(root, path).split(sep).join('/')] : [];
  }).sort();
}

// Keep each spec together. Greedy longest-first scheduling minimizes the slowest
// shard without introducing shared browsers, parallel workers or test order changes.
export function planBrowserShards(files, weights, count) {
  if (!Number.isSafeInteger(count) || count < 1 || count > files.length || new Set(files).size !== files.length)
    throw new Error('Invalid browser shard count or duplicate spec files');
  const known = files.map(file => weights[file]).filter(value => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
  const fallback = known[Math.floor(known.length / 2)] ?? 30000;
  const jobs = files.map(file => ({
    file, ms: Number.isFinite(weights[file]) && weights[file] > 0 ? weights[file] : fallback
  })).sort((a, b) => b.ms - a.ms || a.file.localeCompare(b.file));
  const shards = Array.from({ length: count }, (_, i) => ({ index: i + 1, estimatedMs: 0, files: [] }));
  for (const job of jobs) {
    const target = shards.reduce((a, b) => a.estimatedMs <= b.estimatedMs ? a : b);
    target.files.push(job.file);
    target.estimatedMs += job.ms;
  }
  for (const shard of shards) shard.files.sort();
  return shards;
}

function runNode(args) {
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function fileFilter(file) {
  return file.split('/').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[/\\\\]') + '$';
}

function main() {
  const [mode, first, second] = process.argv.slice(2);
  if (!['plan', 'run', 'list'].includes(mode)) throw new Error('Usage: browser-shards.mjs plan <count> | run|list <index> <count>');
  const count = Number(mode === 'plan' ? first : second);
  const { files: weights } = JSON.parse(readFileSync(resolve(root, 'dev/browser-timings.json'), 'utf8'));
  const shards = planBrowserShards(browserFiles(), weights, count);
  if (mode === 'plan') { console.log(JSON.stringify(shards, null, 2)); return; }
  const shard = shards[Number(first) - 1];
  if (!shard || !Number.isSafeInteger(Number(first))) throw new Error('Invalid browser shard index');
  const args = ['node_modules/@playwright/test/cli.js', 'test', ...shard.files.map(fileFilter)];
  if (mode === 'list') { runNode([...args, '--list', '--reporter=json']); return; }
  console.log('Browser shard', shard.index + '/' + count, shard.files.length + ' specs',
    'historical estimate ' + Math.round(shard.estimatedMs / 1000) + 's');
  console.log(shard.files.join('\n'));
  runNode(args);
  const baselineArgs = ['dev/report-browser-baseline.mjs'];
  if (!shard.files.includes('tests/browser/performance.spec.js')) baselineArgs.push('--partial');
  runNode(baselineArgs);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
