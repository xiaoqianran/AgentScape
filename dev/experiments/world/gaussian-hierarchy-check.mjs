import {mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {createServer} from 'node:http';
import {SpzWriter} from '@sparkjsdev/spark';
import {chromium} from 'playwright';
import {build} from 'vite';
import {buildGaussianHierarchy} from '../../build-gaussian-hierarchy.mjs';
const root=process.cwd(),fixture=path.join(root,'.tmp','gaussian-hierarchy-'+process.pid),dist=path.join(fixture,'dist');
const assets=new Map(),requests=[];let server,browser,failed=false;
try{
 await mkdir(fixture,{recursive:true});
 await writeFile(path.join(fixture,'index.html'),'<html><meta charset="UTF-8"><link rel="icon" href="data:,"><body><script type="module">import {runHierarchyCheck} from "/dev/experiments/world/gaussian-hierarchy-browser.mjs";window.runHierarchyCheck=runHierarchyCheck;</script>');
 await build({configFile:false,root,logLevel:'error',build:{outDir:dist,emptyOutDir:true,rollupOptions:{input:path.join(fixture,'index.html')}}});
 const writer=new SpzWriter({numSplats:8192,shDegree:0});
 for(let i=0;i<8192;i++){
   const cluster=Math.floor(i/512),j=i%512,angle=j*2.399963229728653,z=1-2*(j+.5)/512,r=Math.sqrt(1-z*z);
   writer.setCenter(i,2+(cluster%8)*4+.6*r*Math.cos(angle),2+Math.floor(cluster/8)*4+.6*z,2+.6*r*Math.sin(angle));
   writer.setAlpha(i,.85);writer.setRgb(i,cluster%2?.85:.2,.45,cluster%2?.15:.8);writer.setScale(i,.045,.045,.045);writer.setQuat(i,0,0,0,1);
 }
 const result=await buildGaussianHierarchy(await writer.finalize(),{cellSize:4,levels:3,stride:4});
 const leaves=new Set();
 function walk(n){if(!n.children.length)leaves.add('/pages/'+n.page.url);else n.children.forEach(walk);}
 result.manifest.roots.forEach(walk);
 for(const [name,bytes] of result.files)assets.set('/pages/'+name,bytes);
 assets.set('/pages/manifest.json',Buffer.from(JSON.stringify(result.manifest)));
 server=createServer(async(req,res)=>{try{
   const url=new URL(req.url,'http://localhost'),asset=assets.get(url.pathname),reference=url.searchParams.has('reference');
   if(asset){
    if(!reference&&!failed&&leaves.has(url.pathname)){failed=true;requests.push({path:url.pathname,status:503});res.statusCode=503;res.end('temporary failure');return;}
    requests.push({path:url.pathname,bytes:asset.byteLength,reference});res.setHeader('Cache-Control','no-store');res.setHeader('Content-Length',asset.byteLength);res.end(asset);return;
   }
   const file=path.resolve(dist,'.'+decodeURIComponent(url.pathname));if(!file.startsWith(dist+path.sep))throw Error('BAD_PATH');
   const data=await readFile(file);res.setHeader('Content-Type',file.endsWith('.js')?'application/javascript':file.endsWith('.html')?'text/html':'application/octet-stream');res.end(data);
 }catch{res.statusCode=404;res.end('not found');}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,channel:process.env.AGENTSCAPE_GPU_BROWSER||'chrome',args:['--enable-unsafe-webgpu','--enable-gpu','--use-angle=d3d11','--disable-software-rasterizer']});
 const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(['warning','error'].includes(m.type()))console.log('GPU',m.text().slice(0,300));});
 await page.goto(origin+'/'+path.relative(root,fixture).split(path.sep).join('/')+'/index.html');await page.waitForFunction(()=>window.runHierarchyCheck);
 const cdp=await browser.newBrowserCDPSession(),gpu=await cdp.send('SystemInfo.getInfo');console.log('GPU_DEVICE',JSON.stringify(gpu.gpu.devices));
 const verified=await page.evaluate(options=>window.runHierarchyCheck(options),{url:origin+'/pages/manifest.json',manifest:result.manifest});
 const runtime=requests.filter(r=>!r.reference),rootPaths=new Set(result.manifest.roots.map(n=>'/pages/'+n.page.url));
 if(runtime.slice(1,1+rootPaths.size).some(r=>!rootPaths.has(r.path))||!failed||errors.length)throw Error('HTTP_HIERARCHY_SEQUENCE '+errors.join(';'));
 console.log('HIERARCHY_RESULT',JSON.stringify({nodes:result.files.size,roots:rootPaths.size,result:verified,runtimeRequests:runtime.length}));
}finally{try{await browser?.close();}finally{if(server)await new Promise(r=>server.close(r));await rm(fixture,{recursive:true,force:true});}}
