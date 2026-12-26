// Exercise isolated npm consumers, not merely import graphs or repository source.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const npm = process.env.npm_execpath;
if (!npm) throw new Error('Run npm run sdk:verify:extensions');
const root = resolve(import.meta.dirname, '..');
const browser = process.argv.includes('--browser');
const checks = [
  ['sdk/typescript', 'verify:plugin', ...(browser ? ['--', 'stable', '--browser'] : [])],
  ['sdk/connect', 'verify'],
  ['sdk/runtime', 'verify'],
  ['sdk/mcp-server', 'verify'],
  ['sdk/fiber', 'verify', ...(browser ? ['--', '--browser'] : [])],
];
for (const [folder, task, ...args] of checks) {
  console.log(`\n=== ${folder}: ${task} ===`);
  execFileSync(process.execPath, [npm, '--prefix', folder, 'run', task, ...args], {
    cwd: root, stdio: 'inherit',
  });
}

console.log('\n=== Optional capability consumer profiles ===');
execFileSync(process.execPath, [npm, 'run', 'sdk:verify:capabilities', '--', '--combined'], {cwd:root,stdio:'inherit'});

if (browser) {
  console.log('\n=== Independent workspace screen HTTP acceptance ===');
  execFileSync(process.execPath, ['examples/digital-workspace/demo.mjs'], {cwd:root,stdio:'inherit'});
}
