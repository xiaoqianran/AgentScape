import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { buildCodeProject } from '../../apps/shared/node/WorldCompiler.js';
import { createWorldRegistry, createWorldRuntimeHandler } from '../../apps/shared/node/WorldRuntimeRegistry.js';
import { registerSourceWorld } from '../../apps/shared/node/WorldRuntimeCli.js';
import { compileCodeProjectModules } from '../../application/native-scene/CodeProjectModules.js';
import { startStudio } from '../../sdk/studio/cli.mjs';
import * as runtimeModule from '../../apps/shared/node/WorldRuntimeRegistry.js';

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
});
