import {resolve} from 'node:path';
import { discoverWorlds, packageWorld, createWorldRegistry, createWorldRuntimeHandler, WORLD_CATALOG_URL } from '../apps/shared/node/WorldRuntimeRegistry.js';

export const discoverExampleWorlds=root=>discoverWorlds(resolve(root,'examples'));
export const packageExampleWorld=(root,world)=>packageWorld(resolve(root,'examples'),world);

/** New compatible examples need only a local manifest; no Studio list edits.
 * Development compiles on request; production emits immutable build outputs.
 * Studio catalogue and project routes rediscover on each request; production HTML inputs stay build-time.
 */
export function exampleWorldPlugin({root,worlds}){
  const registry=createWorldRegistry({directory:resolve(root,'examples'),onInvalid:error=>console.warn('[AgentScape Runtime]',error.message)});
  const previews=new Map(worlds.filter(w=>w.previewFile).map(w=>[resolve(root,w.previewFile),w]));
  return {
    name:'agentscape-example-worlds',
    configureServer(server){
      const handle=createWorldRuntimeHandler({registry,logError:error=>server.config.logger.error(error.message)});
      server.middlewares.use(async(req,res,next)=>{
        if(!await handle(req,res))next();
      });
    },
    async generateBundle(){
      this.emitFile({type:'asset',fileName:WORLD_CATALOG_URL.slice(1),source:JSON.stringify(worlds)+'\n'});
      for(const world of worlds){
        const project=await registry.build(world);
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
