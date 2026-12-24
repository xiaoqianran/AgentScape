// Run with npm run sdk:audit:install [-- --registry-version=1.0.1 --output=local.json].
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { inspectArchive, boundaryFailures } from './sdk-entry-audit.mjs';

const root = resolve(import.meta.dirname,'..');
const json = file => JSON.parse(readFileSync(file,'utf8'));
const arg = prefix => process.argv.slice(2).find(x=>x.startsWith(prefix))?.slice(prefix.length);
const packageDirs={'agentscape3d':'sdk/typescript','agentscape3d-engine':'sdk/engine','agentscape3d-studio':'sdk/studio'};
const folderArg=arg('--folder=');
if (folderArg) {
  if (!/^sdk\/[a-z][a-z0-9-]*$/.test(folderArg)) throw new Error('Expected local sdk/<package-directory>');
  const manifest=json(join(root,folderArg,'package.json')); packageDirs[manifest.name]=folderArg;
}
const only=arg('--only=') || (folderArg && json(join(root,folderArg,'package.json')).name);
if (only && !Object.hasOwn(packageDirs,only)) throw new Error('Unknown package: '+only);
const withPeers=process.argv.includes('--with-optional-peers');
const trial=process.argv.includes('--trial-without-ui');
if (trial && only && only!=='agentscape3d-engine') throw new Error('UI trial applies to Engine only');
const registryVersion = arg('--registry-version=');
if (registryVersion && !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(registryVersion)) throw new Error('Use an exact registry version');
const npm = process.env.npm_execpath;
if (!npm) throw new Error('Run via npm run sdk:audit:install');
const runNpm = (cwd,...args) => execFileSync(process.execPath,[npm,...args],{cwd,encoding:'utf8',maxBuffer:16*1024*1024});
const temporary = mkdtempSync(join(tmpdir(),'agentscape-sdk-audit-'));
const baseline = json(resolve(arg('--baseline=') || join(root,'dev/sdk-entry-baseline.json')));
const output = {schema:1,platform:process.platform,arch:process.arch,node:process.version,npm:runNpm(temporary,'-v').trim(),source:registryVersion?'registry':'local',trialWithoutUi:trial,withOptionalPeers:withPeers,packages:{}};
const failures = [];
function treeBytes(directory) {
  let bytes=0;
  for (const file of readdirSync(directory,{withFileTypes:true})) {
    const name=join(directory,file.name);
    if (file.isDirectory()) bytes+=treeBytes(name);
    else if (file.isFile()) bytes+=statSync(name).size;
  }
  return bytes;
}
try {
  for (const [name,folder] of Object.entries(packageDirs)) {
    if (only && name!==only || trial && name!=='agentscape3d-engine') continue;
    const dest=join(temporary,name); mkdirSync(dest);
    const response=JSON.parse(runNpm(join(root,folder),'pack',...(registryVersion?[name+'@'+registryVersion,'--registry=https://registry.npmjs.org/']:[]),'--json','--ignore-scripts','--pack-destination',dest));
    let pack=response[name]??response[0];
    let archive=join(dest,pack.filename);
    if (trial) {
      const staging=join(dest,'trial'), patched=join(dest,'packed'); mkdirSync(staging); mkdirSync(patched);
      execFileSync('tar',['-xf',archive,'--strip-components=1','-C',staging]);
      const path=join(staging,'package.json'), m=json(path);
      for (const dep of ['react','react-dom','zustand']) delete m.dependencies[dep];
      writeFileSync(path,JSON.stringify(m,null,2)+'\n');
      const encoded=JSON.parse(runNpm(staging,'pack','--json','--ignore-scripts','--pack-destination',patched));
      pack=encoded[name]??encoded[0]; archive=join(patched,pack.filename);
    }
    writeFileSync(join(dest,'package.json'),JSON.stringify({name:'isolated-sdk-audit',private:true,type:'module'}));
    const start=performance.now();
    const packageManifest=json(join(root,folder,'package.json'));
    if (folderArg && registryVersion) throw new Error('Use local --folder or registry-version, not both');
    const extraPeerSpecs=withPeers ? Object.entries(packageManifest.peerDependenciesMeta??{}).filter(([,v])=>v.optional)
      .map(([id])=>id+'@'+packageManifest.peerDependencies[id]) : [];
    runNpm(dest,'install','--ignore-scripts','--no-audit','--no-fund','--prefer-offline',archive,...extraPeerSpecs);
    const ms=Math.round(performance.now()-start), moduleRoot=join(dest,'node_modules'), dir=join(moduleRoot,name), manifest=json(join(dir,'package.json'));
    const graph=inspectArchive(dir,pack.files.map(f=>f.path),manifest);
    const api={},requiresOptionalPeers={};
    for (const [key,value] of Object.entries(manifest.exports??{})) {
      const specifier=key==='.'?name:name+'/'+key.slice(2);
      for (const mode of (value?.browser ? ['node','browser'] : ['node'])) {
        // Browser condition verifies public ESM resolution and export names, not rendering in a browser.
        const target = typeof value==='string' ? value : (mode==='browser' && value.browser) || value.node || value.import || value.default;
        const edge = graph.entries[key+'#'+mode] ?? graph.entries[key+'#import'] ?? graph.entries[key+'#default'] ?? graph.entries[key];
        const absentPeers=(edge?.initial.external??[]).filter(id=>manifest.peerDependenciesMeta?.[id]?.optional && !existsSync(join(moduleRoot,id,'package.json')));
        if (absentPeers.length) {requiresOptionalPeers[key+'#'+mode]=absentPeers; continue;}
        const script='import assert from "node:assert/strict";'
          +'assert.equal(import.meta.resolve('+JSON.stringify(specifier)+'),'+JSON.stringify(pathToFileURL(join(dir,target)).href)+');'
          +'const m=await import('+JSON.stringify(specifier)+'); console.log(JSON.stringify(Object.keys(m).sort()))';
        const args=[...(mode==='browser'?['--conditions=browser']:[]),'--input-type=module','--eval',script];
        const stdout=execFileSync(process.execPath,args,{cwd:dest,encoding:'utf8',timeout:45000});
        api[key+'#'+mode]=JSON.parse(stdout.trim().split(/\r?\n/).at(-1));
      }
    }
    if (trial) {
      for (const id of ['react','react-dom','zustand']) {
        try { statSync(join(moduleRoot,id)); throw new Error('Trial still installed '+id); } catch(error) { if(error.code!=='ENOENT') throw error; }
      }
      const script = [
        "import assert from 'node:assert/strict';",
        "import {AgentScape,createFiberCanvas} from 'agentscape3d-engine'; import * as THREE from 'three';",
        "const scene=new THREE.Scene(),node=new THREE.Group(); scene.add(node); const world=AgentScape.extend(scene);",
        "world.register(node,{id:'test',type:'model'}); assert.equal(world.inspect('test').type,'model'); world.dispose();",
        "assert.equal(typeof createFiberCanvas({forwardRef:x=>x},{Canvas(){},useThree(){},useFrame(){}}),'function');"
      ].join('\n');
      execFileSync(process.execPath,['--input-type=module','--eval',script],{cwd:dest});
    }

    const policy=baseline[name] ?? {entries:[],deps:Object.keys(manifest.dependencies??{})};
    const notes=boundaryFailures(manifest,graph,policy);
    for (const [entry,names] of Object.entries(policy.api??{})) {
      for (const symbol of names) if (!api[entry]?.includes(symbol)) notes.push('Removed public export '+entry+': '+symbol);
    }
    for (const note of notes) failures.push(name+' '+note);
    const lock=json(join(dest,'package-lock.json'));
    output.packages[name]={policy:baseline[name]?'pinned':'inventory-only',deps:Object.keys(manifest.dependencies??{}).sort(),version:manifest.version,integrity:pack.integrity,packedBytes:pack.size,unpackedBytes:pack.unpackedSize,files:pack.files.length,
      install:{packages:Object.keys(lock.packages).filter(k=>k&&lock.packages[k].version).filter(k=>{
        try {return statSync(join(dest,k)).isDirectory()} catch(error){if(error.code==='ENOENT')return false;throw error}
      }).length,bytes:treeBytes(moduleRoot),elapsedMs:ms},api,requiresOptionalPeers,...graph};
    console.log(name,pack.size+' packed bytes;',output.packages[name].install.packages+' installed packages;',ms+' ms');
  }
  const target=arg('--output=');
  if (target) writeFileSync(resolve(target),JSON.stringify({...output,failures},null,2)+'\n');
  if (failures.length && !registryVersion) throw new Error(failures.join('\n'));
  if (failures.length && registryVersion) console.warn('Historical differences from current policy:',failures);
} finally {rmSync(temporary,{recursive:true,force:true,maxRetries:3,retryDelay:200});}
