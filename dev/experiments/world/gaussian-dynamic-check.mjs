import {mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {createServer} from 'node:http';
import {chromium} from 'playwright';
import {build} from 'vite';
const temporalMeshlets=process.argv.includes('--temporal-meshlets');
const gi=process.argv.includes('--ssgi');
const merge=process.argv.includes('--static-merge');
const lifecycle=process.argv.includes('--temporal-lifecycle');
const temporal=process.argv.includes('--temporal')||lifecycle;
const large=process.argv.includes('--ten-million');
const p1=process.argv.includes('--p1')||large||temporal||merge||gi||temporalMeshlets;
const root=process.cwd(),fixture=path.join(root,'.tmp','gaussian-dynamic-'+process.pid),dist=path.join(fixture,'dist');
let server,browser;
try{
  await mkdir(fixture,{recursive:true});
  await writeFile(path.join(fixture,'index.html'),p1?'<html><meta charset="UTF-8"><link rel="icon" href="data:,"><body><script type="module">import {runProjectWebGpuCheck,runMillionTriangleCheck,runTenMillionTriangleCheck} from "/dev/experiments/world/p1-gpu-browser.mjs";import {runTemporalCheck,runTemporalLifecycleCheck} from "/dev/experiments/world/temporal-browser.mjs";import {runStaticMergeCheck} from "/dev/experiments/world/static-merge-browser.mjs";import {runSsgiCheck} from "/dev/experiments/world/ssgi-browser.mjs";import {runTemporalMeshletCheck} from "/dev/experiments/world/temporal-meshlet-browser.mjs";Object.assign(window,{runTemporalMeshletCheck,runSsgiCheck,runProjectWebGpuCheck,runMillionTriangleCheck,runTenMillionTriangleCheck,runTemporalCheck,runTemporalLifecycleCheck,runStaticMergeCheck});</script>':'<!doctype html><meta charset="UTF-8"><link rel="icon" href="data:,"><body><script type="module">import {runGaussianDynamicCheck} from "/dev/experiments/world/gaussian-dynamic-browser.mjs";window.runGaussianDynamicCheck=runGaussianDynamicCheck;</script>');
  await build({configFile:false,root,logLevel:'error',build:{outDir:dist,emptyOutDir:true,rollupOptions:{input:path.join(fixture,'index.html')}}});
  server=createServer(async(req,res)=>{try{const file=path.resolve(dist,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));if(!file.startsWith(dist+path.sep))throw Error('BAD_PATH');const data=await readFile(file);res.setHeader('Content-Type',file.endsWith('.js')?'application/javascript':file.endsWith('.html')?'text/html':'application/octet-stream');res.end(data);}catch{res.statusCode=404;res.end('not found');}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({headless:true,...(process.env.AGENTSCAPE_GPU_BROWSER?{channel:process.env.AGENTSCAPE_GPU_BROWSER}:{}),args:['--enable-unsafe-webgpu','--enable-gpu',...(process.platform==='win32'?['--use-angle=d3d11']:[]),'--disable-software-rasterizer','--disable-renderer-backgrounding','--disable-background-timer-throttling']});
  const page=await browser.newPage({viewport:{width:800,height:600},deviceScaleFactor:1}),errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.log('PAGE_ERROR',e.message);});
  page.on('console',m=>{if(['warning','error'].includes(m.type()))console.log('GPU_CONSOLE',m.text().slice(0,1000));});
  await page.goto('http://127.0.0.1:'+server.address().port+'/'+path.relative(root,fixture).split(path.sep).join('/')+'/index.html',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(p1=>p1?window.runProjectWebGpuCheck:window.runGaussianDynamicCheck,p1);
  const cdp=await browser.newBrowserCDPSession(),gpu=await cdp.send('SystemInfo.getInfo');
  console.log('GPU_DEVICE',JSON.stringify(gpu.gpu.devices));
  if(temporalMeshlets){console.log('TEMPORAL_MESHLET_RESULT',JSON.stringify(await page.evaluate(()=>window.runTemporalMeshletCheck())));}
  else if(gi){console.log('SSGI_RESULT',JSON.stringify(await page.evaluate(()=>window.runSsgiCheck())));}
  else if(merge){console.log('MERGE_RESULT',JSON.stringify(await page.evaluate(()=>window.runStaticMergeCheck())));}
  else if(lifecycle){console.log('LIFECYCLE_RESULT',JSON.stringify(await page.evaluate(()=>window.runTemporalLifecycleCheck())));}
  else if(temporal){console.log('TEMPORAL_RESULT',JSON.stringify(await page.evaluate(()=>window.runTemporalCheck())));}
  else if(large){console.log('TEN_MILLION_RESULT',JSON.stringify(await page.evaluate(()=>window.runTenMillionTriangleCheck())));}
  else if(p1){console.log('PROJECT_RESULT',JSON.stringify(await page.evaluate(()=>window.runProjectWebGpuCheck())));console.log('MILLION_RESULT',JSON.stringify(await page.evaluate(()=>window.runMillionTriangleCheck())));}
  else console.log('DYNAMIC_RESULT',JSON.stringify(await page.evaluate(options=>window.runGaussianDynamicCheck(options),{count:Number(process.env.AGENTSCAPE_GS_COUNT||4096),shDegree:Number(process.env.AGENTSCAPE_GS_SH||0)})));
  if(errors.length)throw Error(errors.join('; '));
}finally{try{await browser?.close();}finally{if(server)await new Promise(resolve=>server.close(resolve));await rm(fixture,{recursive:true,force:true});}}
