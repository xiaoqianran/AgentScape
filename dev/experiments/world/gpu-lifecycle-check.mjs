import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { build } from 'vite';

// Run from repository root. Keep hardware evidence separate from software E2E.
const count=Number(process.argv[2]??100), steadySeconds=Number(process.argv[3]??60);
if(!Number.isSafeInteger(count)||count<1||count>1000||!Number.isSafeInteger(steadySeconds)||steadySeconds<0||steadySeconds>28800)throw new Error('Usage: node dev/experiments/world/gpu-lifecycle-check.mjs 100 60');
const root=process.cwd(),fixture=path.join(root,'.tmp','gpu-lifecycle-fixture-'+process.pid),dist=path.join(fixture,'dist');
await mkdir(fixture,{recursive:true});
await writeFile(path.join(fixture,'index.html'),'<!doctype html><html><head><meta charset="UTF-8"><link rel="icon" href="data:,"></head><body style="margin:0"><main id="world" style="width:640px;height:360px"></main><script type="module" src="/dev/experiments/world/gpu-lifecycle-browser.mjs"></script></body></html>');
console.log('GPU_BUILD_START');
await build({configFile:false,root,logLevel:'error',build:{outDir:dist,emptyOutDir:true,rollupOptions:{input:path.join(fixture,'index.html')}}});
console.log('GPU_BUILD_DONE');
const mime={'.js':'application/javascript','.html':'text/html','.css':'text/css','.glb':'model/gltf-binary','.wasm':'application/wasm','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.hdr':'application/octet-stream'};
const server=createServer(async(req,res)=>{
  try{
    const file=path.resolve(dist,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));
    if(!file.startsWith(dist+path.sep))throw Error('BAD_PATH');
    const data=await readFile(file);
    res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');res.end(data);
  }catch{res.statusCode=404;res.end('not found');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try {
  browser=await chromium.launch({executablePath:chromium.executablePath(),headless:true,timeout:15000,args:[
    '--enable-unsafe-webgpu','--enable-gpu',...(process.platform==='win32'?['--use-angle=d3d11']:[]),
    '--disable-software-rasterizer','--disable-renderer-backgrounding','--disable-background-timer-throttling']});
  const page=await browser.newPage({viewport:{width:1440,height:1000},deviceScaleFactor:1});
  const errors=[];
  page.on('pageerror',error=>{errors.push(error.message);console.log('PAGE_ERROR',error.message);});
  page.on('response',response=>{if(response.status()>=400){errors.push('HTTP '+response.status()+' '+response.url());console.log('RESOURCE_ERROR',response.status(),response.url());}});
  await page.exposeFunction('reportSteadySample',sample=>console.log('GPU_STEADY',JSON.stringify(sample)));
  await page.goto('http://127.0.0.1:'+server.address().port+'/'+path.relative(root,fixture).split(path.sep).join('/')+'/index.html',{timeout:15000,waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.probeReady,{},{timeout:20000});
  console.log('GPU_FIXTURE_READY');
  for(let i=1;i<=count;i++)console.log('GPU_CYCLE',JSON.stringify(await page.evaluate(i=>window.runCycle(i),i)));
  for(const size of [[1920,1080],[2560,1440],[3840,2160]])console.log('GPU_FRAMES',JSON.stringify(await page.evaluate(size=>window.runFrames(size),size)));
  if(steadySeconds)console.log('GPU_STEADY_DONE',JSON.stringify(await page.evaluate(seconds=>window.runSteady(seconds),steadySeconds)));
  if(errors.length)throw Error('BROWSER_ERRORS: '+errors.join('; '));
  console.log('GPU_PROBE_COMPLETE');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
