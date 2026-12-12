import {resolve} from 'node:path';
import {chromium} from 'playwright';
import {preview} from 'vite';

const outDirs=process.argv.slice(2);
if(!outDirs.length)throw new Error('Usage: node dev/benchmarks/studio-route-startup.mjs <built-directory> [built-directory...]');
const routes=[
  ['first-world','/studio/?authoring=new&page=world&lesson=first&draftName=First','.first-lesson'],
  ['starter','/starter/','#status[data-state="ready"]'],
  ['examples','/examples/','h1'],
  ['build','/studio/?page=build','.build-workbench'],
  ['agent','/studio/?page=agent','.agent-welcome'],
  ['observatory','/observatory/','#obs-run'],
  ['assets','/studio/?page=assets','.resource-console'],
  ['worlds','/studio/?page=worlds','[data-product-page="worlds"]']
];
const browser=await chromium.launch({headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
  for(const dir of outDirs){
    const server=await preview({build:{outDir:resolve(dir)},preview:{host:'127.0.0.1',port:4197,strictPort:true}});
    try{
      for(const [name,path,selector] of routes){
        const context=await browser.newContext();
        try{
          const page=await context.newPage();
          for(const cache of ['cold','warm']){
            const errors=[], avatars=new Set();
            const onError=error=>errors.push(error.message);
            const onRequest=request=>{if(/\/assets\/player-(anime|motion-library)(?:-[A-Za-z0-9_-]+)?\.glb(?:\?|$)/.test(request.url()))avatars.add(request.url());};
            page.on('pageerror',onError);
            page.on('request',onRequest);
            try{
              await page.goto('http://127.0.0.1:4197'+path,{waitUntil:'domcontentloaded',timeout:60000});
              await page.waitForSelector(selector,{timeout:60000});
              if(path.startsWith('/studio/')&&name!=='worlds'){
                await page.waitForFunction(()=>window.__agentScapeStartup?.some(x=>x.stage==='workspace-ready'),null,{timeout:60000});
              }
              const readyMs=await page.evaluate(()=>Math.round(performance.now()));
              // Account for eagerly requested resources even when they finish just after UI readiness.
              if(avatars.size)await page.waitForFunction(()=>performance.getEntriesByType('resource').filter(x=>/\/assets\/player-(anime|motion-library)(?:-[A-Za-z0-9_-]+)?\.glb(?:\?|$)/.test(x.name)).length>=2,null,{timeout:15000}).catch(()=>{});
              await page.waitForTimeout(250);
              const metrics=await page.evaluate(()=>{
                const resources=performance.getEntriesByType('resource');
                const bytes=resources.reduce((sum,r)=>sum+r.transferSize,0);
                const avatarBytes=resources.filter(r=>/\/assets\/player-(anime|motion-library)(?:-[A-Za-z0-9_-]+)?\.glb(?:\?|$)/.test(r.name)).reduce((sum,r)=>sum+r.transferSize,0);
                return {transferMiB:+(bytes/1048576).toFixed(3),avatarMiB:+(avatarBytes/1048576).toFixed(3),requests:resources.length,phases:window.__agentScapeStartup||[]};
              });
              if(errors.length)throw Error(errors.join('; '));
              console.log(JSON.stringify({build:dir,route:name,cache,readyMs,...metrics,avatarRequests:avatars.size}));
            }finally{page.off('pageerror',onError);page.off('request',onRequest);}
          }
        }finally{await context.close();}
      }
    }finally{await new Promise((ok,fail)=>server.httpServer.close(e=>e?fail(e):ok()));}
  }
}finally{await browser.close();}
