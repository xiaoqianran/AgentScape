// A clean consumer must install only the selected existing capability packages.
// Run their real acceptance fixtures, never resolve from repository node_modules.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {capabilitySelection,packCapabilities} from './pack-capabilities.mjs';

const root=resolve(import.meta.dirname,'..'),npm=process.env.npm_execpath;
if(!npm)throw Error('Run npm run sdk:verify:capabilities');
const temp=mkdtempSync(join(tmpdir(),'agentscape-capabilities-'));
const env={...process.env,NODE_PATH:'',NODE_OPTIONS:''};
function run(cwd,...args){execFileSync(process.execPath,args,{cwd,env,stdio:'inherit'});}
function bytes(dir){return readdirSync(dir,{withFileTypes:true}).reduce((n,file)=>{
  const path=join(dir,file.name);
  return n+(file.isDirectory()?bytes(path):file.isFile()?statSync(path).size:0);
},0);}
try{
  assert.deepEqual(capabilitySelection([]),['runtime']);
  assert.deepEqual(capabilitySelection(['jolt','jolt','gaussian']),['runtime','jolt','gaussian']);
  assert.deepEqual(capabilitySelection(['gaussian']),['gaussian']);
  assert.deepEqual(capabilitySelection(['asset-compiler']),['asset-compiler']);
  assert.throws(()=>capabilitySelection(['unknown']),/Unknown capability/);
  const packed=packCapabilities(['jolt','gaussian','asset-compiler'],join(temp,'archives'));
  const archives=new Map(packed.map(p=>[p.id,p.archive]));
  // The compiler's transitive Sharp is tested at the same version as the checkout.
  const sharp=JSON.parse(readFileSync(join(root,'package-lock.json'),'utf8')).packages['node_modules/sharp'].version;
  const dependencies={
    runtime:['agentscape3d-runtime'],
    jolt:['agentscape3d-physics-jolt','jolt-physics'],
    gaussian:['agentscape3d-gaussian','@sparkjsdev/spark','three-gsmesh'],
    'asset-compiler':['agentscape3d-asset-compiler','@gltf-transform/core','@gltf-transform/functions','@gltf-transform/extensions']
  };
  const combined=['jolt','gaussian','asset-compiler'];
  const profiles=process.argv.includes('--combined')?[combined]:[[],['jolt'],['gaussian'],['asset-compiler'],combined];
  for(const profile of profiles){
    const selected=capabilitySelection(profile),cwd=join(temp,profile.join('-')||'runtime');
    mkdirSync(cwd);writeFileSync(join(cwd,'package.json'),JSON.stringify({name:'capability-consumer',private:true,type:'module',overrides:selected.includes('asset-compiler')?{sharp}:{}}));
    run(cwd,npm,'install','--no-audit','--no-fund','--ignore-scripts',...selected.map(id=>archives.get(id)));
    const lockPaths=Object.keys(JSON.parse(readFileSync(join(cwd,'package-lock.json'),'utf8')).packages).filter(Boolean);
    const names=lockPaths.filter(p=>existsSync(join(cwd,p,'package.json'))).map(p=>p.split('node_modules/').at(-1));
    for(const [id,packages] of Object.entries(dependencies))
      for(const pkg of packages)assert.equal(names.includes(pkg),selected.includes(id),pkg);
    for(const pkg of ['agentscape3d-engine','agentscape3d-studio','@modelcontextprotocol/server','@dimforge/rapier3d-compat','@recast-navigation/core','vite','react'])
      assert(!names.includes(pkg),pkg);
    assert.equal(names.filter(name=>name==='three').length,selected.some(id=>id==='gaussian'||id==='asset-compiler')?1:0,'only visual capabilities install a single Three.js host');
    for(const id of ['jolt','gaussian','asset-compiler']){
      const name=dependencies[id][0];
      if(!selected.includes(id))run(cwd,'--input-type=module','-e',
        `import assert from 'node:assert/strict';await assert.rejects(import(${JSON.stringify(name)}),{code:'ERR_MODULE_NOT_FOUND'});`);
    }
    if(selected.includes('runtime')){
      for(const file of ['installed.mjs','forbid-three.mjs','extension-roundtrip.mjs'])
        copyFileSync(join(root,'sdk/runtime/test',file),join(cwd,file));
      run(cwd,'installed.mjs',selected.includes('jolt')?'jolt':'transform');
    }
    if(selected.includes('gaussian')){
      copyFileSync(join(root,'tests/fixtures/render-adapters/gaussian.mjs'),join(cwd,'gaussian.mjs'));
      run(cwd,'gaussian.mjs');
    }
    if(selected.includes('asset-compiler')){
      copyFileSync(join(root,'tests/fixtures/asset-compiler-accept.mjs'),join(cwd,'asset-compiler-accept.mjs'));
      run(cwd,'asset-compiler-accept.mjs',join(root,'public/assets/cabinet.glb'));
    }
    console.log(JSON.stringify({selected,installedPackages:names.length,lockEntries:lockPaths.length,installedBytes:bytes(join(cwd,'node_modules'))}));
  }
}finally{rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:250});}
