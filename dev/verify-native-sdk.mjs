// Run manually from the repo root. No network, publishing or dependency installation.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const cwd = fileURLToPath(new URL('../',import.meta.url));
function run(...args) {
  const result = spawnSync(process.execPath,args,{cwd,stdio:'inherit'});
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
if (process.argv.includes('--scale')) process.env.AGENTSCAPE_SCALE = '1';
run('node_modules/vitest/vitest.mjs','run',
  'tests/integration/native-object-sdk.test.js',
  'tests/integration/native-scene.test.js',
  'tests/integration/native-carry.test.js',
  'tests/integration/native-physics-persistence.test.js',
  'tests/contracts/sdk-package-boundaries.test.js');
run('node_modules/typescript/bin/tsc','-p','sdk/engine/tsconfig.json','--noEmit');
run('dev/build-sdk.mjs','--engine');
run('--input-type=module','-e',`
  import { physics } from './sdk/engine/dist/physics.js';
  import { attach } from './sdk/engine/dist/index.js';
  if (typeof physics !== 'function' || typeof attach !== 'function') throw Error('SDK_EXPORT_MISSING');
`);
