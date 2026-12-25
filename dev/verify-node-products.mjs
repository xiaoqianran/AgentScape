// Run from npm (npm --prefix sdk/mcp-server run verify). No services, assets or repo
// node_modules are available to the installed processes; the client is the external driver.
import assert from 'node:assert/strict';
import {execFile,spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,readFile,readdir,rm,stat,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {promisify} from 'node:util';
import {createInterface} from 'node:readline';
import {connect} from '../sdk/engine/client.mjs';
const run=promisify(execFile),root=resolve(import.meta.dirname,'..'),npm=process.env.npm_execpath;
if(!npm)throw Error('Use npm --prefix sdk/mcp-server run verify');
const tmp=await mkdtemp(join(tmpdir(),'agentscape-node-products-'));
const env={...process.env,NODE_PATH:'',NODE_OPTIONS:''},results={},tars={};
const callNpm=(args,cwd)=>run(process.execPath,[npm,...args],{cwd,env,maxBuffer:4e6,timeout:240000});
async function size(path){
  let total=0;
  for(const file of await readdir(path,{withFileTypes:true})){
    const item=join(path,file.name);if(file.isDirectory())total+=await size(item);
    else if(file.isFile())total+=(await stat(item)).size;
  } return total;
}
async function install(folder,extra=[],target=folder){
 const cwd=join(tmp,target);await mkdir(cwd,{recursive:true});
 await writeFile(join(cwd,'package.json'),JSON.stringify({private:true,type:'module'}));
 await callNpm(['install','--no-audit','--no-fund','--ignore-scripts',tars[folder],...extra],cwd);
 const modules=join(cwd,'node_modules'),lock=JSON.parse(await readFile(join(modules,'.package-lock.json'),'utf8'));
 const paths=Object.keys(lock.packages);
 const forbidden={
  'mcp-server':['@modelcontextprotocol/client','quickjs-emscripten','rolldown','react','jolt-physics','three-gsmesh','@sparkjsdev/spark',
   ...(extra.length?[]:['agentscape3d-asset-compiler','@gltf-transform/functions','@gltf-transform/core','sharp'])],
  'code-compiler':['@modelcontextprotocol/server','@dimforge/rapier3d-compat','sharp','@gltf-transform/functions','react'],
  'asset-compiler':['@modelcontextprotocol/server','@dimforge/rapier3d-compat','rolldown','react']
 }[folder];
 for(const name of ['agentscape3d-engine','agentscape3d-studio',...forbidden])assert(!paths.some(path=>path.endsWith('node_modules/'+name)),folder+' unexpectedly installs '+name);
 if(!extra.length)Object.assign(results[folder],{installedPackages:paths.length,installedBytes:await size(modules),directDependencies:Object.keys(JSON.parse(await readFile(join(cwd,'node_modules','agentscape3d-'+folder,'package.json'))).dependencies).length});
 return cwd;
}
async function program(cwd,code,...args){let p=await run(process.execPath,['--input-type=module','-e',code,...args],{cwd,env,timeout:60000});return p.stdout;}
async function exerciseServer(cwd,withCompiler,externalBundle){
 const owner=randomUUID(),other=randomUUID(),tokens=[{identity:'alice',token:owner},{identity:'bob',token:other}];
 const child=spawn(process.execPath,[join(cwd,'node_modules/agentscape3d-mcp-server/cli.mjs')],{cwd,env:{...env,AGENTSCAPE_MCP_PORT:'0',AGENTSCAPE_MCP_TOKENS:JSON.stringify(tokens)},stdio:['ignore','pipe','pipe']});
 const lines=createInterface({input:child.stdout});let errors='';child.stderr.on('data',data=>{errors+=data;});
 const closed=once(child,'exit');let a,b;
 try{
   const line=await Promise.race([once(lines,'line',{signal:AbortSignal.timeout(25000)}).then(([line])=>line),closed.then(()=>{throw Error('Server exited during launch: '+errors);})]);
   const url=line.match(/http:\/\/127\.0\.0\.1:\d+\/mcp/)?.[0];assert(url,line);
   a=await connect({url,token:owner});b=await connect({url,token:other});
   const {data:{worldSessionId:world}}=await a.execute('world.create');
   assert((await a.execute('object.inspect',{id:'agent_01'},{world})).ok);
   await assert.rejects(b.execute('world.status',{},{world}),e=>e.code==='SESSION_NOT_FOUND');
   // Ordinary users can edit, export and reopen the bundled workshop without
   // installing a compiler for its host-shipped cabinet.
   const builtIn={id:'test_builtin_cup',asset:'builtin://cup',position:[1.5,2,-1.5]};
   assert((await a.execute('object.create',builtIn,{world})).ok);
   const save=async()=> (await a.execute('scene.save',{format:'inline'},{world})).data.value;
   const stocked=await save();
   assert(stocked.assets.length>0,'exercise the actual included GLB, not just procedural assets');
   const revisionBefore=(await a.snapshot(world)).revision;
   let restored;
   try{
     restored=(await a.execute('world.create')).data.worldSessionId;
     const importBundle=bundle=>a.call('scene_import',{bundle},{world:restored});
     assert((await importBundle(stocked)).ok);
     const reopened=await a.snapshot(restored,{pageSize:2});
     assert.equal(reopened.total,5);
     assert(reopened.objects.some(o=>o.id===builtIn.id));
     assert.equal((await a.inspectPhysics(restored,'cabinet_01')).data.source,'solver');
     // The restored template remains exportable and can be re-imported again.
     const second=(await a.execute('scene.save',{format:'inline'},{world:restored})).data.value;
     assert((await importBundle(second)).ok);
     const before=await a.snapshot(restored);
     const bad=structuredClone(second);
     bad.lock.content='0'.repeat(64);
     await assert.rejects(importBundle(bad),e=>e.code==='PROJECT_INTEGRITY_MISMATCH');
     assert.deepEqual(await a.snapshot(restored),before);
     if(externalBundle){
       await assert.rejects(importBundle(externalBundle),e=>e.code==='ASSET_COMPILER_REQUIRED');
       assert.deepEqual(await a.snapshot(restored),before);
     }
   }finally{if(restored)await a.execute('world.close',{},{world:restored});}
   assert.equal((await a.snapshot(world)).revision,revisionBefore);
   const recipe={id:'test_recipe',asset:{schema:'agentscape.asset-recipe',schemaVersion:1,id:'example/visual',parts:[{id:'body',geometry:{type:'box',size:[1,1,1]}}]}};
   const create=()=>a.call('scene_add_model',{model:recipe,worldSessionId:world,requestId:randomUUID()});
   let compiled;
   if(withCompiler){
     assert((await create()).ok);
     assert((await a.execute('object.inspect',{id:'test_recipe'},{world})).ok);
     compiled=await save();
     assert.equal(compiled.assets.length,stocked.assets.length+1);
   }else{
     const before=await a.snapshot(world);
     assert(Number.isSafeInteger(before.revision));
     await assert.rejects(create(),error=>error.code==='ASSET_COMPILER_REQUIRED');
     assert.deepEqual(await a.snapshot(world),before);
   }
   assert((await a.execute('world.close',{},{world})).ok);
   return compiled;
 }finally{
   await a?.close();await b?.close();lines.close();child.kill();await closed;
 }
}
try{
 for(const folder of ['mcp-server','asset-compiler','code-compiler']){
   const {stdout}=await callNpm(['pack','--json','--pack-destination',tmp],join(root,'sdk',folder));
   const [p]=JSON.parse(stdout);tars[folder]=join(tmp,p.filename);results[folder]={packedBytes:p.size,unpackedBytes:p.unpackedSize,files:p.entryCount};
 }

 const assets=await install('asset-compiler');
 const fixture=join(root,'public/assets/cabinet.glb');
 await program(assets,`
   import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
   import {compileVisualAsset} from 'agentscape3d-asset-compiler';
   const data=new Uint8Array(await readFile(process.argv[1]));
   const result=await compileVisualAsset({bytes:data,assetId:'cabinet_visual'});
   assert.equal(result.manifest.id,'cabinet_visual');assert.equal(result.manifest.capabilityLevel,'visual');
   assert.equal(Buffer.from(result.optimizedBytes.subarray(0,4)).toString(),'glTF');
   await assert.rejects(compileVisualAsset({bytes:data.slice(0,7),assetId:'bad'}));
 `,fixture);
 const compiled=await exerciseServer(await install('mcp-server',[tars['asset-compiler']],'mcp-with-compiler'),true);
 await exerciseServer(await install('mcp-server'),false,compiled);
 const code=await install('code-compiler');
 await program(code,`
   import assert from 'node:assert/strict';import {buildCodeProject} from 'agentscape3d-code-compiler';
   const out=await buildCodeProject({id:'standalone',entry:'main.ts',files:{
    'main.ts':"import {v} from './value.ts';export function createProject(){return v}",
    'value.ts':'export const v:number=37;'
   }});
   assert.equal(out.schema,'agentscape.code-project');assert.equal(out.id,'standalone');
   const module=await import('data:text/javascript;base64,'+Buffer.from(out.source).toString('base64'));assert.equal(module.createProject(),37);
   await assert.rejects(buildCodeProject({id:'bad',entry:'main.ts',files:{'main.ts':"import './missing.js';"}}));
 `);
 console.log(JSON.stringify({products:results,sceneServer:true,builtinInlineRestore:true,missingCompilerRestoreRejected:true,missingCompilerRejected:true,installedCompilerRecipe:true,visualGLB:true,typescriptProject:true},null,2));
}finally{await rm(tmp,{force:true,recursive:true,maxRetries:3});}
