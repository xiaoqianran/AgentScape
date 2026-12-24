import { execFileSync } from 'node:child_process';

// Count reproducibly from a Git revision, never from generated build output.
const ref = process.argv[2] || 'HEAD';
const revision = execFileSync('git', ['rev-parse', '--verify', `${ref}^{commit}`], { encoding: 'utf8' }).trim();
const paths = execFileSync('git', ['ls-tree', '-r', '--name-only', '-z', revision], { encoding: 'utf8' }).split('\0');
const sources = paths.filter(path =>
  /^(apps|application|modules|foundation|services|sdk)\//.test(path) &&
  /\.(js|mjs|cjs|ts|mts|cts|tsx|py|jsx|css|html|rs|go|wgsl|glsl)$/i.test(path) &&
  !/(^|\/)(dist|build|test|tests|__tests__|fixtures|examples|vendor|generated|node_modules|public\/assets)\//.test(path) &&
  !/\.(test|spec)\./.test(path));
const blobs = execFileSync('git', ['cat-file', '--batch'], {
  input: sources.map(path => `${revision}:${path}\n`).join(''), maxBuffer: 100 * 1024 * 1024
});
const groups = {};
const categories = {};
let offset = 0;
for (const path of sources) {
  const end = blobs.indexOf(10, offset);
  const header = blobs.toString('utf8', offset, end);
  const match = /^[\da-f]+ blob (\d+)$/.exec(header);
  if (!match) throw new Error(`Cannot count ${path}: ${header}`);
  const length = Number(match[1]);
  const body = blobs.toString('utf8', end + 1, end + 1 + length);
  offset = end + 2 + length;
  const loc = body.split(/\r?\n/).filter(line => line.trim()).length;
  const group = path.split('/').slice(0, 2).join('/');
  const category = path.startsWith('modules/world/content/') ? 'world-content' :
    path.startsWith('apps/spline-home/') ? 'home-ui' : path.startsWith('apps/observatory/') ? 'observatory' :
    path.startsWith('apps/studio/') || path.startsWith('sdk/studio/') ? 'studio' : 'runtime-sdk-and-services';
  for (const [table, key] of [[groups, group], [categories, category]]) {
    table[key] ??= { files: 0, nonemptyLines: 0 };
    table[key].files++;
    table[key].nonemptyLines += loc;
  }
}
const total = Object.values(groups).reduce((sum, value) => sum + value.nonemptyLines, 0);
console.log(JSON.stringify({ revision, files: sources.length, totalNonemptyLines: total, categories, groups }, null, 2));