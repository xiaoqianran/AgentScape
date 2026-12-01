import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, extname, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { buildCodeProject } from './WorldCompiler.js';
import { WORLD_ROOT_HEADER, worldRootIdentity } from './WorldRuntimeRegistry.js';
import { WORLD_CATALOG_URL, isWorldSlug, parsePublishedWorldCatalog } from '../../../application/native-scene/ExampleWorldCatalog.js';

const defaultSlug=path=>basename(path,extname(path)).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const sourcePattern=/\.(?:m?js|m?ts)$/;

/** Import an explicit local entry as a portable world. Never change source files.
 * The manifest is published last, so live discovery cannot see a half-written world.
 */
export async function registerSourceWorld({directory,entry,slug,name}){
  entry=resolve(entry);
  const info=await stat(entry);
  const sourceName=info.isDirectory()?basename(entry):basename(entry,extname(entry));
  if(info.isDirectory()){
    const entries=[];
    for(const candidate of ['main.ts','main.js','main.mts','main.mjs','index.ts','index.js','index.mts','index.mjs']){
      if((await stat(resolve(entry,candidate)).catch(error=>{if(error.code==='ENOENT')return null;throw error;}))?.isFile())
        entries.push(resolve(entry,candidate));
    }
    if(entries.length!==1)throw new Error('WORLD_ENTRY_AMBIGUOUS: specify the JS or TS entry file');
    entry=entries[0];
  }else if(!info.isFile())throw new Error('WORLD_ENTRY_INVALID');
  if(!sourcePattern.test(entry))throw new Error('WORLD_ENTRY_INVALID');
  slug=slug||defaultSlug(sourceName);
  if(!isWorldSlug(slug))throw new Error('WORLD_SLUG_INVALID: use --slug with a-z, 0-9 and hyphens');
  const root=resolve(directory),target=resolve(root,slug);
  const id='world_'+randomUUID().replaceAll('-','');
  const project=await buildCodeProject({entry,id,name:name||sourceName});
  // Keep directory creation exclusive: a conflicting user project is never overwritten.
  await mkdir(target);
  try{
    await writeFile(resolve(target,'project.json'),JSON.stringify(project)+'\n',{flag:'wx'});
    const manifest={slug,id,name:project.name,description:'Imported local Three.js project',project:'project.json'};
    const temporary=resolve(target,'.world.example.json.tmp');
    await writeFile(temporary,JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
    await rename(temporary,resolve(target,'world.example.json'));
    return manifest;
  }catch(error){
    await rm(target,{recursive:true,force:true});
    throw error;
  }
}

const loopback=new Set(['localhost','127.0.0.1','::1','[::1]']);
function parseArgs(args){
  const positional=[],options={};
  for(let i=0;i<args.length;i++){
    const arg=args[i];
    if(arg==='--no-open'){options.noOpen=true;continue;}
    if(arg==='--json'){options.json=true;continue;}
    if(arg.startsWith('--')){
      if(!['--host','--port','--worlds','--slug','--name'].includes(arg)||!args[i+1]||args[i+1].startsWith('--'))
        throw new Error('Unknown or incomplete runtime option: '+arg);
      options[arg.slice(2)]=args[++i];
    }else positional.push(arg);
  }
  return {positional,options};
}

function runtimeOrigin(options){
  const host=options.host||process.env.AGENTSCAPE_WEB_HOST||'127.0.0.1';
  const port=Number(options.port||process.env.AGENTSCAPE_WEB_PORT||4173);
  if(!loopback.has(host)||!Number.isInteger(port)||port<1||port>65535)throw new Error('WORLD_RUNTIME_ADDRESS_INVALID');
  return 'http://'+(host==='::1'?'[::1]':host)+':'+port;
}

async function readCatalog(origin){
  const response=await fetch(origin+WORLD_CATALOG_URL,{signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error('WORLD_CATALOG_UNAVAILABLE: '+response.status);
  return {worlds:parsePublishedWorldCatalog(await response.json()),rootIdentity:response.headers.get(WORLD_ROOT_HEADER)};
}

async function launchBrowser(url){
  const [command,...args]=process.platform==='win32'?['rundll32.exe','url.dll,FileProtocolHandler',url]
    :process.platform==='darwin'?['open',url]:['xdg-open',url];
  await new Promise((done,fail)=>{
    const child=spawn(command,args,{stdio:'ignore',detached:true,shell:false});
    child.once('error',fail);
    child.once('spawn',()=>{child.unref();done();});
  });
}

/** One already-running loopback host. A CLI invocation never starts another server. */
export async function runWorldRuntimeCli(command,args){
  const {positional,options}=parseArgs(args);
  const origin=runtimeOrigin(options);
  let {worlds,rootIdentity}=await readCatalog(origin);
  if(command==='list'){
    if(positional.length)throw new Error('Usage: agentscape list [--port number] [--json]');
    if(options.json)console.log(JSON.stringify(worlds,null,2));
    else console.table(worlds.map(({slug,name,kind})=>({slug,name,kind})));
    return;
  }
  if(positional.length!==1)throw new Error('Usage: agentscape '+command+' <slug or entry> [--worlds directory] [--no-open]');
  const target=positional[0];
  let world=worlds.find(item=>item.slug===target);
  if(!world&&command==='run'){
    const directory=options.worlds||process.env.AGENTSCAPE_WORLDS_DIR;
    if(!directory)throw new Error('WORLD_RUNTIME_DIRECTORY_REQUIRED: use --worlds, matching the running host');
    if(!rootIdentity||worldRootIdentity(directory)!==rootIdentity)
      throw new Error('WORLD_RUNTIME_DIRECTORY_MISMATCH: use the running host world directory');
    // A pre-existing manifest may already be registered under the configured root.
    const manifest=await readFile(resolve(target,'world.example.json'),'utf8').then(JSON.parse)
      .catch(error=>{if(['ENOENT','ENOTDIR'].includes(error.code))return null;throw error;});
    if(manifest){
      world=worlds.find(item=>item.id===manifest.id&&item.slug===manifest.slug);
      if(!world)throw new Error('WORLD_NOT_REGISTERED: place the manifest directory inside the running host world directory');
    }else{
      const slug=options.slug||defaultSlug(target);
      if(slug&&worlds.some(item=>item.slug===slug))throw new Error('WORLD_REGISTRY_CONFLICT: '+slug);
      const registered=await registerSourceWorld({directory,entry:target,slug:options.slug,name:options.name});
      ({worlds}=await readCatalog(origin));
      world=worlds.find(item=>item.id===registered.id&&item.slug===registered.slug);
      if(!world)throw new Error('WORLD_NOT_REGISTERED: check that --worlds matches the running host directory');
    }
  }
  if(!world||!isWorldSlug(world.slug))throw new Error('WORLD_NOT_FOUND: '+target);
  const url=origin+'/studio/?page=world&codeWorld='+encodeURIComponent(world.slug);
  console.log(url);
  if(!options.noOpen){
    try{await launchBrowser(url);}catch(error){console.warn('Open the URL in your browser: '+error.message);}
  }
  return {slug:world.slug,url};
}
