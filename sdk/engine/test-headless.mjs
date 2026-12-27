// Exercise the actual public exports after pack+install, outside the repository.
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,copyFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
const pkg=import.meta.dirname,dir=mkdtempSync(join(tmpdir(),'agentscape-engine-headless-'));
const npmCli=process.env.npm_execpath;
if(!npmCli)throw new Error('Run npm --prefix sdk/engine run verify:headless');
const run=(args,cwd=dir,env=process.env)=>execFileSync(process.execPath,args,{cwd,env,encoding:'utf8',stdio:['ignore','pipe','inherit']});
try {
  run([npmCli,'run','prepack'],pkg);
  const [pack]=JSON.parse(run([npmCli,'pack','--ignore-scripts','--json','--pack-destination',dir],pkg));
  assert.ok(pack.files.some(f=>f.path==='dist/runtime/sdk/runtime/src/index.js'));
  console.log(JSON.stringify({package:pack.name,tarballBytes:pack.size}));
  writeFileSync(join(dir,'package.json'),JSON.stringify({name:'engine-consumer',private:true,type:'module'}));
  run([npmCli,'install','--ignore-scripts','--prefer-offline','--no-fund','--no-audit',join(dir,pack.filename)]);
  for(const file of ['installed.mjs','forbid-three.mjs','extension-roundtrip.mjs'])copyFileSync(resolve(pkg,'../runtime/test',file),join(dir,file));
  const types=readFileSync(resolve(pkg,'../runtime/test/consumer-types.mts'),'utf8').replaceAll('agentscape3d-runtime','agentscape3d-engine/headless');
  writeFileSync(join(dir,'consumer.mts'),types);
  run([resolve(pkg,'../../node_modules/typescript/bin/tsc'),'--strict','--noEmit','--module','NodeNext','--target','ES2022','consumer.mts']);
  // The legacy full-engine root remains importable in its own normal Node process.
  run(['--input-type=module','-e',"import assert from 'node:assert/strict';import {AgentScape} from 'agentscape3d-engine';assert.equal(typeof AgentScape.open,'function');assert.equal(typeof AgentScape.attach,'function');"]);
  for(const profile of ['transform','rapier','jolt'])console.log(run(['installed.mjs',profile,'--recast'],dir,{...process.env,AGENTSCAPE_VERIFY_ENGINE:'1'}).trim());
}finally{rmSync(dir,{recursive:true,force:true,maxRetries:3,retryDelay:150});}
