import {mkdir,readFile,writeFile,rm,stat} from 'node:fs/promises';
import path from 'node:path';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';
import {build} from 'vite';
import {parseGaussianHierarchy} from '../modules/rendering/GaussianHierarchyCut.js';
const [folder,viewsFile,reportFile]=process.argv.slice(2);
if(!folder||!viewsFile||!reportFile)throw Error('Usage: node dev/gaussian-scalable-check.mjs asset-folder cameras.json report.json [--capacity=131072] [--profile]');
const root=process.cwd(),asset=path.resolve(folder),work=path.join(root,'.tmp','gs-scalable-check-'+randomUUID()),dist=path.join(work,'dist');
const manifestBytes=await readFile(path.join(asset,'manifest.json')),manifest=JSON.parse(manifestBytes),views=JSON.parse(await readFile(viewsFile,'utf8'));
const readArg=(key,def)=>Number(process.argv.find(x=>x.startsWith('--'+key+'='))?.split('=')[1]??def);
const width=readArg('width',320),height=readArg('height',180),capacity=readArg('capacity',131072);
if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<64||height<64||width*height>1920*1080||!Number.isSafeInteger(capacity)||capacity<1||capacity>4194304||
 !Array.isArray(views)||!views.length||views.length>16||new Set(views.map(v=>v.id)).size!==views.length||!views.every(v=>typeof v.id==='string'&&[v.position,v.target].every(a=>Array.isArray(a)&&a.length===3&&a.every(Number.isFinite))))throw Error('GS_SCALABLE_CHECK_OPTIONS');
const m=parseGaussianHierarchy(manifest,'https://example.invalid/'),allowed=new Map([...m.pages.values()].map(p=>[new URL(p.url).pathname,path.basename(new URL(p.url).pathname)]));
let server,browser;const requests=[];
try{
 await mkdir(work,{recursive:true});
 await writeFile(path.join(work,'index.html'),'<html><meta charset="UTF-8"><link rel="icon" href="data:,"><body><script type="module">import {runScalableGaussianCheck} from "/dev/experiments/world/gaussian-scalable-browser.mjs";window.runScalableGaussianCheck=runScalableGaussianCheck;</script>');
 await build({configFile:false,root,logLevel:'error',build:{outDir:dist,emptyOutDir:true,rollupOptions:{input:path.join(work,'index.html')}}});
 server=createServer(async(req,res)=>{try{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/pages/manifest.json'){res.setHeader('Content-Length',manifestBytes.byteLength);res.end(manifestBytes);return;}
  if(url.pathname.startsWith('/pages/')){
    const key=url.pathname.slice('/pages'.length),file=allowed.get(key);if(!file)throw Error('BAD_ASSET');
    const bytes=await readFile(path.join(asset,file));res.setHeader('Content-Length',bytes.byteLength);res.setHeader('Cache-Control','no-store');res.end(bytes);
    requests.push({file,bytes:bytes.byteLength,reference:url.searchParams.has('reference')});return;
  }
  const file=path.resolve(dist,'.'+decodeURIComponent(url.pathname));if(!file.startsWith(dist+path.sep))throw Error('BAD_PATH');
  const bytes=await readFile(file);res.setHeader('Content-Type',file.endsWith('.js')?'application/javascript':file.endsWith('.html')?'text/html':'application/octet-stream');res.end(bytes);
 }catch{res.statusCode=404;res.end('not found');}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,channel:process.env.AGENTSCAPE_GPU_BROWSER||'chrome',args:['--enable-unsafe-webgpu','--enable-gpu','--use-angle=d3d11','--disable-software-rasterizer']});
 const cdp=await browser.newBrowserCDPSession(),gpu=await cdp.send('SystemInfo.getInfo'),page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')console.log('GPU',m.text().slice(0,300));});
 await page.goto(origin+'/'+path.relative(root,work).split(path.sep).join('/')+'/index.html');await page.waitForFunction(()=>window.runScalableGaussianCheck);
 const result=await page.evaluate(opts=>window.runScalableGaussianCheck(opts),{manifest,url:origin+'/pages/manifest.json',views,width,height,capacity,profile:process.argv.includes('--profile'),prioritize:process.argv.includes('--prioritize')});
 if(errors.length)throw Error('PAGE_ERRORS '+errors.join(';'));
 const runtime=requests.filter(r=>!r.reference),report={gpu:gpu.gpu.devices,result,http:{requests:runtime.length,bytes:runtime.reduce((n,r)=>n+r.bytes,0),referenceRequests:requests.length-runtime.length}};
 await writeFile(reportFile,JSON.stringify(report,null,2)+'\n',{flag:'wx'});console.log('GS_SCALABLE_CHECK',JSON.stringify(report));
}finally{try{await browser?.close();}finally{if(server)await new Promise(r=>server.close(r));await rm(work,{recursive:true,force:true});}}
