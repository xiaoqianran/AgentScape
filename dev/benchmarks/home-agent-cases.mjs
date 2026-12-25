import {mkdtemp, mkdir,copyFile,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from '@playwright/test';
import {build,preview} from 'vite';
import {goals,variants} from './home-agent-goals.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
// Names are intentionally opaque at the public console. Policy receives only objective and menu.
const blindCases={'blind-a':[0,'relocated'],'blind-b':[6,'standard'],'blind-c':[3,'unavailable'],'blind-d':[4,'relocated'],'blind-e':[6,'standard']};
export async function openBenchmarkCases(){
  const base=join(root,'.tmp');await mkdir(base,{recursive:true});
  const dir=await mkdtemp(join(base,'home-bench-'));let server,browser;
  const cleanup=async()=>{await browser?.close();await server?.close();await rm(dir,{recursive:true,force:true});};
  try{
    const options={root,configFile:false,publicDir:false,logLevel:'warn',resolve:{alias:[
      {find:'agentscape3d-engine',replacement:join(root,'sdk/engine/src/index.ts')},
      {find:/^@recast-navigation\/wasm$/,replacement:'@recast-navigation/wasm/wasm'}]},
      build:{outDir:dir,copyPublicDir:false,minify:false,chunkSizeWarningLimit:35000,
        rolldownOptions:{input:join(root,'dev/benchmarks/home-agent-browser.js'),preserveEntrySignatures:'strict',
        output:{entryFileNames:'fixture.js'}}}};
    await build(options);
    await mkdir(join(dir,'assets'),{recursive:true});
    for(const file of ['cabinet.glb','agent-robot.glb'])await copyFile(join(root,'public/assets',file),join(dir,'assets',file));
    await writeFile(join(dir,'blank.html'),'<!doctype html><title>AgentScape Home acceptance</title>');
    server=await preview({...options,preview:{host:'127.0.0.1',port:0}});
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
    const origin='http://127.0.0.1:'+server.httpServer.address().port;
    return {close:cleanup,async open({goal,variant,token}){
      const blind=Object.hasOwn(blindCases,token);if(blind)[goal,variant]=blindCases[token];
      if(!Number.isInteger(goal)||goal<0||goal>=goals.length||!variants.includes(variant))throw Error('UNKNOWN_HOME_CASE');
      if(goal===9){const {openWorkspaceBenchCase}=await import('./home-workspace-cases.mjs');return openWorkspaceBenchCase(variant);}
      const page=await browser.newPage({viewport:{width:320,height:240}});
      try{
        await page.goto(origin+'/blank.html');
        await page.evaluate(async([goal,variant,blind,turnCase])=>{const {createCase}=await import('/fixture.js');globalThis.fixture=await createCase(goal,variant,blind,turnCase);},[goal,variant,blind,token==='blind-e']);
        const close=async()=>{try{await page.evaluate(()=>globalThis.fixture.close());}finally{await page.close();}};
        return {objective:goals[goal],observe:()=>page.evaluate(()=>globalThis.fixture.observe()),
          async act({action,expectedRevision,signal}){
            signal?.throwIfAborted();
            const stop=()=>{void page.evaluate(()=>globalThis.fixture.cancel()).catch(()=>{});};
            signal?.addEventListener('abort',stop,{once:true});
            try{return await page.evaluate(input=>globalThis.fixture.act(input),{action,expectedRevision});}
            finally{signal?.removeEventListener('abort',stop);}
          },
          verify:()=>page.evaluate(()=>globalThis.fixture.verify()),close};
      }catch(e){await page.close();throw e;}
    }};
  }catch(e){await cleanup();throw e;}
}
