import {createServer} from 'vite';
import {chromium} from '@playwright/test';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
const output=resolve(process.argv[2]??'.tmp/life-depth-survey');
const flags=process.argv.slice(3),strategies=flags.length?flags:['baseline','near1','reverse','log'];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const manifest=await readFile('.tmp/life-render-stress/scene.json'),asset=await readFile('.tmp/life-render-stress/scene.glb');
if(sha(manifest)!=='7962f60b18103d76f82602619ab1ce93ce6e1319e5271ad3c007ab12c230b818'||sha(asset)!=='4786fb752d44e4c0cdf6dbb6f70e4cac4851a42718c450af590695b3b13f7534')throw Error('Unexpected frozen fixture');
await mkdir(output,{recursive:true});
let server,browser;
const results=[];
try{
 server=await createServer({configFile:false,logLevel:'error',optimizeDeps:{noDiscovery:true,include:[]},server:{host:'127.0.0.1',port:0}});
 await server.listen();
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--use-angle=d3d11','--disable-frame-rate-limit','--disable-gpu-vsync']});
 for(const strategy of strategies){
  for(const batching of ['individual','global','tiled']){
   const page=await browser.newPage({viewport:{width:1280,height:720},deviceScaleFactor:1});const errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   try{
    await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/dev/experiments/life-render-port/index.html?scale=10&batching='+batching+'&depthStrategy='+strategy);
    await page.waitForFunction(()=>window.ready===true,{},{timeout:30000});
    const result=await page.evaluate(()=>window.depthSurvey());
    if(errors.length||!/RTX 4060/i.test(result.gpu)||/SwiftShader/i.test(result.gpu))throw Error(JSON.stringify({errors,gpu:result.gpu}));
    if(result.unsupported){results.push(result);console.log(JSON.stringify(result));break;}
    const frames=result.frames;delete result.frames;result.captures={};
    for(const [t,url] of Object.entries(frames)){
     const png=Buffer.from(url.split(',')[1],'base64');const name=strategy+'-'+batching+'-t'+String(Math.round(Number(t)*1000)).padStart(5,'0')+'.png';
     await writeFile(join(output,name),png);result.captures[name]=sha(png);
    }
    results.push(result);console.log(JSON.stringify(result));
   }finally{await page.close();}
  }
 }
 await writeFile(join(output,'survey.json'),JSON.stringify({manifestSha256:sha(manifest),assetSha256:sha(asset),results},null,2));
}finally{await browser?.close();await server?.close();}
