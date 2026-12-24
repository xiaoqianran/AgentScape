import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const sdk = resolve(import.meta.dirname,'..');
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error('Run npm --prefix sdk/runtime run verify');
const consumer = mkdtempSync(join(tmpdir(),'agentscape-headless-'));
const npm = (args,cwd) => execFileSync(process.execPath,[npmCli,...args],{cwd,encoding:'utf8',stdio:['ignore','pipe','inherit']});
const install = (...args) => npm(['install','--ignore-scripts','--no-audit','--no-fund',...args],consumer);
const smoke = (...args) => execFileSync(process.execPath,['installed.mjs',...args],{cwd:consumer,stdio:'inherit'});
try {
  execFileSync(process.execPath,['build.mjs'],{cwd:sdk,stdio:'inherit'});
  const [packed] = JSON.parse(npm(['pack','--ignore-scripts','--json','--pack-destination',consumer],sdk));
  writeFileSync(join(consumer,'package.json'),JSON.stringify({name:'clean-headless-consumer',private:true,type:'module'}));
  copyFileSync(new URL('./installed.mjs',import.meta.url),join(consumer,'installed.mjs'));
  copyFileSync(new URL('./extension-roundtrip.mjs',import.meta.url),join(consumer,'extension-roundtrip.mjs'));
  install('./'+packed.filename);
  const lock = JSON.parse(readFileSync(join(consumer,'package-lock.json'),'utf8'));
  const names = Object.keys(lock.packages).filter(Boolean).map(id=>id.split('node_modules/').at(-1)).sort();
  assert.deepEqual(names,['agentscape3d-runtime','three','three-mesh-bvh','zod']);
  copyFileSync(new URL('./consumer-types.mts',import.meta.url),join(consumer,'consumer-types.mts'));
  execFileSync(process.execPath,[resolve(sdk,'../../node_modules/typescript/bin/tsc'),'--strict','--noEmit','--module','NodeNext','--target','ES2022','consumer-types.mts'],{cwd:consumer,stdio:'inherit'});
  smoke('transform');
  const { peerDependencies:peers, peerDependenciesMeta:optional } = JSON.parse(readFileSync(join(sdk,'package.json'),'utf8'));
  install(...Object.keys(optional).map(name=>name+'@'+peers[name]));
  smoke('rapier','--recast'); smoke('jolt','--recast');
  console.log(JSON.stringify({ packedBytes:packed.size, unpackedBytes:packed.unpackedSize, files:packed.entryCount, defaultInstall:names }));
} finally { rmSync(consumer,{recursive:true,force:true,maxRetries:5,retryDelay:250}); }
