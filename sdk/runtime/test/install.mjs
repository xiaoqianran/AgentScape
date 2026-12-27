import { execFileSync } from 'node:child_process';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { satisfies } from 'semver';

const sdk = resolve(import.meta.dirname,'..');
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error('Run npm --prefix sdk/runtime run verify');
const root = mkdtempSync(join(tmpdir(),'agentscape-headless-'));
const npm = (args,cwd) => execFileSync(process.execPath,[npmCli,...args],{cwd,encoding:'utf8',stdio:['ignore','pipe','inherit']});
const json = path => JSON.parse(readFileSync(path,'utf8'));
const families = ['rapier','jolt','recast'];
const info = new Map();
const rootLock = json(resolve(sdk,'../../package-lock.json')).packages;
const solverVersions = new Map();
// Count regular file bytes only. No filesystem blocks, cache, or symlink targets.
function bytes(dir) {return readdirSync(dir).reduce((sum,name)=>{
  const p=join(dir,name),stat=lstatSync(p);
  return sum+(stat.isDirectory()?bytes(p):stat.isFile()?stat.size:0);
},0);}
try {
  for (const id of ['runtime',...families]) {
    const dir=id==='runtime'?sdk:resolve(sdk,'../providers',id);
    const manifest=json(join(dir,'package.json'));
    const [pack]=JSON.parse(npm(['pack','--json','--pack-destination',root],dir));
    info.set(id,{...manifest,tar:join(root,pack.filename)});
    console.log(JSON.stringify({package:manifest.name,packed:pack.size,unpacked:pack.unpackedSize,files:pack.entryCount}));
    if (id==='recast') assert.ok(pack.files.some(f=>f.path==='dist/StaticTileWorker.js'));
    if (id==='runtime') assert.ok(!pack.files.some(f=>/StaticTileWorker|RecastNavigationBackend|JoltPhysicsBackend|RapierPhysicsBackend/i.test(f.path)));
  }
  for (const id of families) {
    const p=info.get(id),host=info.get('runtime');
    assert.equal(p.peerDependencies[host.name],host.version);
    assert.equal(host.peerDependencies[p.name],p.version);
    assert.equal(host.peerDependenciesMeta[p.name]?.optional,true);
    // Repository behavior/performance gates use the root lock. Pin only these
    // existing transitive solver dependencies in the isolated test consumers so
    // package behavior is measured at those same versions, even after a new
    // compatible patch is published. Do not override an incompatible range.
    const versions = {};
    for (const [pkg,range] of Object.entries(p.dependencies)) {
      const version=rootLock['node_modules/'+pkg]?.version;
      assert.ok(version&&satisfies(version,range),pkg+' provider range '+range+' must admit the tested root lock version '+version);
      versions[pkg]=version;
    }
    solverVersions.set(id,versions);
  }
  for (const ids of [[],['rapier'],['jolt'],['recast'],families]) {
    const cwd=join(root,ids.join('-')||'default'); mkdirSync(cwd);
    const overrides = Object.assign({},...ids.map(id=>solverVersions.get(id)));
    writeFileSync(join(cwd,'package.json'),JSON.stringify({name:'clean-headless-consumer',private:true,type:'module',overrides}));
    for (const file of ['installed.mjs','forbid-three.mjs','extension-roundtrip.mjs','consumer-types.mts','storage-roundtrip.mjs','scheduler.mjs'])
      copyFileSync(join(sdk,'test',file),join(cwd,file));
    npm(['install','--ignore-scripts','--no-audit','--no-fund',info.get('runtime').tar,...ids.map(id=>info.get(id).tar)],cwd);
    const installed=json(join(cwd,'package-lock.json')).packages;
    const names=Object.keys(installed).filter(Boolean).map(k=>k.split('node_modules/').at(-1)).sort();
    for (const [pkg,version] of Object.entries(overrides)) {
      const matches=Object.entries(installed).filter(([k])=>k.endsWith('node_modules/'+pkg));
      assert.deepEqual(matches.map(([,v])=>v.version),[version],pkg+' tested solver version');
    }
    assert.equal(names.filter(n=>n==='agentscape3d-runtime').length,1);
    assert.ok(!names.some(n=>n==='three'||n==='three-mesh-bvh'),'headless installs must not include renderer packages');
    if (!ids.length) assert.deepEqual(names,['agentscape3d-runtime','zod']);
    for (const id of families) {
      const p=info.get(id);
      for (const pkg of [p.name,...Object.keys(p.dependencies)]) assert.equal(names.includes(pkg),ids.includes(id),pkg);
    }
    const run=(...args)=>execFileSync(process.execPath,args,{cwd,stdio:'inherit'});
    const typecheck = file => run(resolve(sdk,'../../node_modules/typescript/bin/tsc'),'--strict','--noEmit','--skipLibCheck','false','--module','NodeNext','--target','ES2022',file);
    if (!ids.length) {typecheck('consumer-types.mts');run('storage-roundtrip.mjs');run('scheduler.mjs');} // old optional import type signatures still resolve
    if (ids.length===3) {
      const source=readFileSync(join(cwd,'consumer-types.mts'),'utf8').replace(/agentscape3d-runtime\/(rapier|jolt|recast)/g,(_,id)=>info.get(id).name);
      writeFileSync(join(cwd,'provider-types.mts'),source); typecheck('provider-types.mts');
    }
    for (const id of families) {
      const spec='agentscape3d-runtime/'+id,name=info.get(id).name;
      const check=ids.includes(id)?`const a=await import(${JSON.stringify(spec)}),b=await import(${JSON.stringify(name)});for(const k of Object.keys(b))assert.equal(a[k],b[k]);`:
        `await assert.rejects(import(${JSON.stringify(spec)}),e=>e.code==='ERR_MODULE_NOT_FOUND'&&e.message.includes(${JSON.stringify(name)}));`;
      run('--input-type=module','-e',"import assert from 'node:assert/strict';"+check);
    }
    const profiles=ids.filter(id=>id!=='recast');
    for (const profile of profiles.length?profiles:['transform']) run('installed.mjs',profile,...(ids.includes('recast')?['--recast']:[]));
    console.log(JSON.stringify({installed:ids.length?ids:['runtime only'],count:names.length,solvers:overrides,regularFileBytes:bytes(join(cwd,'node_modules'))}));
  }
} finally { rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:250}); }
