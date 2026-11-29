import {readdirSync,readFileSync,statSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {resolve,relative,sep} from 'node:path';
import {createExampleCatalog} from '../application/native-scene/ExampleWorldCatalog.js';
import {buildCodeProject} from './build-code-project.mjs';

export function discoverExampleWorlds(root){
  const entries=[];
  function visit(directory){
    for(const item of readdirSync(directory,{withFileTypes:true})){
      if(item.name.startsWith('.')||item.name==='node_modules')continue;
      const file=resolve(directory,item.name);
      if(item.isDirectory())visit(file);
      else if(item.isFile()&&item.name==='world.example.json'){
        entries.push([relative(root,file).split(sep).join('/'),JSON.parse(readFileSync(file,'utf8'))]);
      }
    }
  }
  visit(resolve(root,'examples'));
  const worlds=createExampleCatalog(entries);
  for(const world of worlds){
    for(const file of [world.entry,world.projectFile,world.resourcesFile,world.previewFile].filter(Boolean)){
      if(!statSync(resolve(root,file)).isFile())throw Error('EXAMPLE_WORLD_FILE_INVALID: '+file);
    }
  }
  return worlds;
}

/** The only production packaging path for opted-in source examples.
 * Portable fixtures may have historic non-Studio IDs; only unsigned repository
 * fixtures can be reidentified, never a signed/saved user world.
 */
export async function packageExampleWorld(root,world){
  if(world.entry){
    const resources=world.resourcesFile?JSON.parse(await readFile(resolve(root,world.resourcesFile),'utf8')):{};
    return buildCodeProject({entry:resolve(root,world.entry),id:world.id,name:world.name,resources});
  }
  const project=JSON.parse(await readFile(resolve(root,world.projectFile),'utf8'));
  if(project.schema!=='agentscape.code-project'||project.schemaVersion!==1||typeof project.source!=='string')
    throw Error('EXAMPLE_WORLD_PROJECT_INVALID: '+world.slug);
  if(project.id===world.id)return project;
  if(project.integrity||project.runtime||project.state||project.machines||project.edits)
    throw Error('EXAMPLE_WORLD_SAVED_ID_MISMATCH: '+world.slug);
  return {...project,id:world.id,name:world.name};
}

/** New compatible examples need only a local manifest; no Studio list edits.
 * Development compiles on request; production emits immutable build outputs.
 * New/removed manifests require a dev-server restart (also updates HTML inputs).
 */
export function exampleWorldPlugin({root,worlds}){
  const routes=new Map(worlds.map(w=>[w.projectUrl,w]));
  const previews=new Map(worlds.filter(w=>w.previewFile).map(w=>[resolve(root,w.previewFile),w]));
  const inFlight=new Map();
  function packageOnce(world){
    if(!inFlight.has(world.slug)){
      const promise=packageExampleWorld(root,world).finally(()=>inFlight.delete(world.slug));
      inFlight.set(world.slug,promise);
    }
    return inFlight.get(world.slug);
  }
  return {
    name:'agentscape-example-worlds',
    configureServer(server){
      server.middlewares.use(async(req,res,next)=>{
        const pathname=req.url?.split('?',1)[0];
        const world=routes.get(pathname);
        if(!world)return next();
        if(!['GET','HEAD'].includes(req.method)){res.statusCode=405;res.end();return;}
        try{
          const data=JSON.stringify(await packageOnce(world));
          res.setHeader('Content-Type','application/json; charset=utf-8');
          res.setHeader('Cache-Control','no-store');
          res.end(req.method==='HEAD'?undefined:data);
        }catch(error){
          server.config.logger.error('Example world '+world.slug+': '+error.message);
          res.statusCode=500;res.end(JSON.stringify({code:'EXAMPLE_WORLD_BUILD_FAILED'}));
        }
      });
    },
    async generateBundle(){
      for(const world of worlds){
        const project=await packageOnce(world);
        this.emitFile({type:'asset',fileName:world.projectUrl.slice(1),source:JSON.stringify(project)+'\n'});
      }
    },
    transformIndexHtml(_html,ctx){
      const world=ctx.filename&&previews.get(resolve(ctx.filename));
      if(!world)return;
      return [
        {tag:'style',children:'.example-studio-link{position:fixed;z-index:100;top:16px;right:16px;display:inline-flex;align-items:center;gap:8px;padding:9px 13px;border:1px solid #ffffff40;border-radius:7px;background:#101827e6;color:#f7f7fa;font:500 12px/1.4 system-ui;text-decoration:none;box-shadow:0 3px 16px #0004}.example-studio-link:hover,.example-studio-link:focus-visible{background:#f0f3fa;color:#182131}.example-studio-link:focus-visible{outline:2px solid #89baff;outline-offset:3px}',injectTo:'head'},
        {tag:'a',attrs:{class:'example-studio-link',href:world.studioUrl,'data-open-in-studio':world.slug},children:'在 Studio 中打开 ↗',injectTo:'body'}
      ];
    }
  };
}
