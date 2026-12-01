import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { buildCodeProject } from '../../apps/shared/node/WorldCompiler.js';
import { createWorldRegistry, createWorldRuntimeHandler } from '../../apps/shared/node/WorldRuntimeRegistry.js';
import { registerSourceWorld } from '../../apps/shared/node/WorldRuntimeCli.js';
import { compileCodeProjectModules } from '../../application/native-scene/CodeProjectModules.js';
import { startStudio } from '../../sdk/studio/cli.mjs';
import * as runtimeModule from '../../apps/shared/node/WorldRuntimeRegistry.js';

const runProcess=promisify(execFile);
const runtimeCli=fileURLToPath(new URL('../../dev/runtime-host.mjs',import.meta.url));
const cleanups=[];
afterEach(async()=>{for(const cleanup of cleanups.splice(0).reverse())await cleanup();});
async function fixture(){
  const root=await mkdtemp(join(tmpdir(),'agentscape-runtime-'));
  cleanups.push(()=>rm(root,{recursive:true,force:true}));
  return root;
}
async function writeWorld(root,slug,source='export function createProject(){return {answer:42}}'){
  const dir=join(root,slug);
  await mkdir(dir);
  const manifest={slug,id:'world_'+slug.charCodeAt(0).toString(16).padStart(32,'0'),
    name:slug,description:'Runtime fixture',entry:'main.ts'};
  await writeFile(join(dir,'main.ts'),source);
  await writeFile(join(dir,'world.example.json'),JSON.stringify(manifest));
  return manifest;
}
async function serve(registry){
  const handle=createWorldRuntimeHandler({registry});
  const server=createServer(async(req,res)=>{if(!await handle(req,res))res.writeHead(404).end();});
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  cleanups.push(()=>new Promise(done=>server.close(done)));
  return 'http://127.0.0.1:'+server.address().port;
}
async function execute(project){
  const source=await compileCodeProjectModules(project);
  const url='data:text/javascript;charset=utf-8,'+encodeURIComponent(source)+'#'+crypto.randomUUID();
  const module=await import(/* @vite-ignore */ url);
  try{return await module.createProject({THREE:{}});}
  finally{module.releaseProjectModules?.();}
}

describe('single-host world runtime',()=>{
  it('compiles TypeScript, cyclic static imports and shader text from memory',async()=>{
    const project=await buildCodeProject({id:'virtual',entry:'main.ts',files:{
      'main.ts':"import {answer} from './a.ts'; import text from './star.glsl?raw'; export function createProject(){return {answer:answer(),text}}",
      'a.ts':"import {value} from './b.ts'; export const answer=():number=>value()+1;",
      'b.ts':"import {answer} from './a.ts'; export const value=():number=>41; export const ref=()=>answer();",
      'star.glsl':'void main(){}'
    }});
    expect(await execute(project)).toEqual({answer:42,text:'void main(){}'});
  });
  it('rejects virtual imports escaping the declared files',async()=>{
    await expect(buildCodeProject({id:'virtual',entry:'main.ts',files:{
      'main.ts':"import x from '../secret.js'; export function createProject(){return x;}"
    }})).rejects.toThrow(/WORLD_VIRTUAL_IMPORT_NOT_FOUND/);
  });
  it('discovers additions, edits and removals without restarting the HTTP server',async()=>{
    const root=await fixture();
    const invalid=vi.fn();
    const registry=createWorldRegistry({directory:root,local:true,onInvalid:invalid});
    const origin=await serve(registry);
    const list=async()=>(await fetch(origin+'/code-projects/catalog.json')).json();
    expect(await list()).toEqual([]);
    const alpha=await writeWorld(root,'alpha');
    expect(await list()).toEqual([expect.objectContaining({id:alpha.id,local:true})]);
    let project=await (await fetch(origin+'/code-projects/catalog/alpha.json')).json();
    expect(await execute(project)).toEqual({answer:42});
    await writeFile(join(root,'alpha','main.ts'),'export function createProject(){return {answer:43}}');
    project=await (await fetch(origin+'/code-projects/catalog/alpha.json')).json();
    expect(await execute(project)).toEqual({answer:43});
    await writeWorld(root,'beta');
    await mkdir(join(root,'broken'));
    await writeFile(join(root,'broken','world.example.json'),'{');
    expect((await list()).map(world=>world.slug)).toEqual(['alpha','beta']);
    expect(invalid).toHaveBeenCalled();
    await rm(join(root,'alpha'),{recursive:true});
    expect((await list()).map(world=>world.slug)).toEqual(['beta']);
    expect((await fetch(origin+'/code-projects/catalog/alpha.json')).status).toBe(404);
    expect((await fetch(origin+'/code-projects/catalog.json',{method:'POST'})).status).toBe(405);
  });
  it('coalesces in-flight builds and recovers from a failed compilation without restarting',async()=>{
    const root=await fixture();
    await writeWorld(root,'alpha');
    await writeWorld(root,'beta');
    const registry=createWorldRegistry({directory:root,local:true});
    const alpha=registry.list().find(world=>world.slug==='alpha');
    const first=registry.build(alpha);
    expect(registry.build(alpha)).toBe(first);
    await expect(first).resolves.toMatchObject({id:alpha.id});
    const origin=await serve(registry);
    const project=slug=>fetch(origin+'/code-projects/catalog/'+slug+'.json');
    await writeFile(join(root,'alpha','main.ts'),'export function createProject( {');
    const failed=await project('alpha');
    expect(failed.status).toBe(500);
    expect(await failed.json()).toMatchObject({code:'WORLD_RUNTIME_BUILD_FAILED'});
    const unaffected=await project('beta');
    expect(unaffected.status).toBe(200);
    expect(await execute(await unaffected.json())).toEqual({answer:42});
    await writeFile(join(root,'alpha','main.ts'),'export function createProject(){return {answer:99}}');
    const recovered=await project('alpha');
    expect(recovered.status).toBe(200);
    expect(await execute(await recovered.json())).toEqual({answer:99});
    const head=await fetch(origin+'/code-projects/catalog.json',{method:'HEAD'});
    expect(head.status).toBe(200);
    expect(head.headers.get('cache-control')).toBe('no-store');
    expect(await head.text()).toBe('');
  });
  it('does not let a local manifest replace a built-in world with the same slug or id',async()=>{
    const root=await fixture();
    const alphaManifest=await writeWorld(root,'alpha');
    const [alpha]=createWorldRegistry({directory:root}).list();
    const builtin={...alpha,name:'Built-in alpha'};
    await writeFile(join(root,'alpha','world.example.json'),JSON.stringify({...alphaManifest,id:'world_'+'f'.repeat(32)}));
    const gammaManifest=await writeWorld(root,'gamma');
    await writeFile(join(root,'gamma','world.example.json'),JSON.stringify({...gammaManifest,id:alpha.id}));
    const invalid=vi.fn();
    const registry=createWorldRegistry({directory:root,local:true,baseWorlds:[builtin],onInvalid:invalid});
    await writeWorld(root,'beta');
    expect(registry.list().map(world=>[world.slug,world.name])).toEqual([['alpha','Built-in alpha'],['beta','beta']]);
    expect(invalid).toHaveBeenCalledWith(expect.objectContaining({message:'WORLD_REGISTRY_CONFLICT: alpha'}));
    expect(invalid).toHaveBeenCalledWith(expect.objectContaining({message:'WORLD_REGISTRY_CONFLICT: gamma'}));
  });
  it('uses the actual CLI to list, import and open on one already-running host',async()=>{
    const root=await fixture(),source=await fixture();
    const entry=join(source,'planet.ts');
    const code='export function createProject(){return {answer:42}}';
    await writeFile(entry,code);
    const origin=await serve(createWorldRegistry({directory:root,local:true}));
    const port=new URL(origin).port;
    const cli=(...args)=>runProcess(process.execPath,[runtimeCli,...args,'--host','127.0.0.1','--port',port],{timeout:30000});
    expect(JSON.parse((await cli('list','--json')).stdout)).toEqual([]);
    const wrongRoot=await fixture();
    await expect(cli('run',entry,'--worlds',wrongRoot,'--no-open')).rejects.toThrow(/WORLD_RUNTIME_DIRECTORY_MISMATCH/);
    expect(await readdir(wrongRoot)).toEqual([]);
    const imported=await cli('run',entry,'--worlds',root,'--no-open');
    const url=origin+'/studio/?page=world&codeWorld=planet';
    expect(imported.stdout.trim()).toBe(url);
    expect((await cli('open','planet','--no-open')).stdout.trim()).toBe(url);
    const rows=JSON.parse((await cli('list','--json')).stdout);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({slug:'planet',local:true});
    expect(await readFile(entry,'utf8')).toBe(code);
    const project=await (await fetch(origin+'/code-projects/catalog/planet.json')).json();
    expect(await execute(project)).toEqual({answer:42});
    await expect(cli('open','not-registered','--no-open')).rejects.toThrow(/WORLD_NOT_FOUND/);
  },60000);
  it('imports a standalone TS entry without modifying the original and refuses overwrite',async()=>{
    const root=await fixture(),source=await fixture(),entry=join(source,'portal.ts');
    const code='export function createProject(){return {answer:42}}';
    await writeFile(entry,code);
    const receipt=await registerSourceWorld({directory:root,entry,slug:'portal'});
    expect(await readFile(entry,'utf8')).toBe(code);
    const registry=createWorldRegistry({directory:root,local:true});
    const [world]=registry.list();
    expect(world.id).toBe(receipt.id);
    expect(await execute(await registry.build(world))).toEqual({answer:42});
    await expect(registerSourceWorld({directory:root,entry,slug:'portal'})).rejects.toThrow();
    expect(registry.list()[0].id).toBe(receipt.id);
  });
  it('uses the same dynamic handler from the standalone static Studio host',async()=>{
    const site=await fixture(),root=await fixture();
    await mkdir(join(site,'code-projects'));
    await writeFile(join(site,'code-projects','catalog.json'),'[]');
    await writeFile(join(site,'index.html'),'<html>Studio</html>');
    const {server,port}=await startStudio({siteRoot:site,port:0,worldsDir:root,runtimeModule});
    cleanups.push(()=>new Promise(done=>server.close(done)));
    const origin='http://127.0.0.1:'+port;
    expect(await (await fetch(origin)).text()).toBe('<html>Studio</html>');
    expect(await (await fetch(origin+'/code-projects/catalog.json')).json()).toEqual([]);
    await writeWorld(root,'alpha');
    expect((await (await fetch(origin+'/code-projects/catalog.json')).json())[0].slug).toBe('alpha');
    const response=await fetch(origin+'/code-projects/catalog/alpha.json');
    expect(await execute(await response.json())).toEqual({answer:42});
    await expect(startStudio({siteRoot:site,port:0,host:'0.0.0.0',worldsDir:root,runtimeModule})).rejects.toThrow('WORLD_RUNTIME_REQUIRES_LOOPBACK');
  });
  it('does not serve a static file reached through a link outside the site root',async()=>{
    const site=await fixture(),outside=await fixture();
    await writeFile(join(site,'index.html'),'<html>Studio</html>');
    await writeFile(join(outside,'private.txt'),'not a public asset');
    await symlink(outside,join(site,'linked'),process.platform==='win32'?'junction':'dir');
    const {server,port}=await startStudio({siteRoot:site,port:0});
    cleanups.push(()=>new Promise(done=>server.close(done)));
    const origin='http://127.0.0.1:'+port;
    const response=await fetch(origin+'/linked/private.txt');
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain('not a public asset');
    expect(await (await fetch(origin)).text()).toBe('<html>Studio</html>');
  });
});

it('declares the independent host and reports unconfigured capabilities without proxying',async()=>{
  const root=await fixture();
  await writeFile(join(root,'index.html'),'<html>Runtime</html>');
  const instance=await startStudio({siteRoot:root,port:0});
  cleanups.push(()=>new Promise(resolve=>instance.server.close(resolve)));
  const origin='http://127.0.0.1:'+instance.port;
  const status=await fetch(origin+'/api/capabilities');
  expect(status.status).toBe(200);expect(status.headers.get('cache-control')).toBe('no-store');
  expect(await status.json()).toEqual({hostMode:'standalone',capabilities:{agent:{available:false},'asset.compile':{available:false}}});
  const health=await fetch(origin+'/api/capabilities/health');
  expect(await health.json()).toEqual({hostMode:'standalone',capabilities:{agent:{state:'unconfigured'},'asset.compile':{state:'unconfigured'}}});
  expect((await fetch(origin+'/api/capabilities',{method:'HEAD'})).status).toBe(200);
  expect((await fetch(origin+'/api/capabilities',{method:'POST'})).status).toBe(405);
});
