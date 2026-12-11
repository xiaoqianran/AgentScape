import {mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {SpzWriter} from '@sparkjsdev/spark';
import {chromium} from 'playwright';
import {build} from 'vite';
const root=process.cwd(),fixture=path.join(root,'.tmp','gaussian-pages-'+process.pid),dist=path.join(fixture,'dist');
const assets=new Map(),requests=[];
let failNextFine=true;
let server,browser;
try{
 await mkdir(fixture,{recursive:true});
 await writeFile(path.join(fixture,'index.html'),'<html><meta charset="UTF-8"><link rel="icon" href="data:,"><body><script type="module">import {runGaussianPagesCheck} from "/dev/experiments/world/gaussian-pages-browser.mjs";window.runGaussianPagesCheck=runGaussianPagesCheck;</script>');
 await build({configFile:false,root,logLevel:'error',build:{outDir:dist,emptyOutDir:true,rollupOptions:{input:path.join(fixture,'index.html')}}});
 const cells=[];
 for(const [id,x] of [['a',0],['b',16]]){
  const cell={id,bounds:{min:[x-2,-2,-2],max:[x+2,2,2]}};
  for(const [level,count] of [['coarse',1024],['fine',4096]]){
   const writer=new SpzWriter({numSplats:count,shDegree:0});
   for(let i=0;i<count;i++){const j=level==='coarse'?i*4:i,angle=j*2.399963229728653,z=1-2*(j+.5)/4096,r=Math.sqrt(1-z*z);writer.setCenter(i,x+r*Math.cos(angle),z,r*Math.sin(angle));writer.setAlpha(i,.75);writer.setRgb(i,id==='a'?.9:.15,.3,id==='a'?.1:.9);writer.setScale(i,.035,.035,.035);writer.setQuat(i,0,0,0,1);}
   const bytes=await writer.finalize(),name=id+'-'+level+'.spz';
   assets.set('/pages/'+name,bytes);
   cell[level]={url:name,splatCount:count,encodedBytes:bytes.byteLength,sha256:createHash('sha256').update(bytes).digest('hex')};
  }
  cells.push(cell);
 }
 assets.set('/pages/manifest.json',Buffer.from(JSON.stringify({schema:'agentscape.gaussian-pages',schemaVersion:1,shDegree:0,cells})));
 server=createServer(async(req,res)=>{try{
  const pathname=new URL(req.url,'http://localhost').pathname,asset=assets.get(pathname);
  if(asset){const reference=new URL(req.url,'http://localhost').searchParams.has('reference');
   if(pathname==='/pages/b-fine.spz'&&!reference&&failNextFine){failNextFine=false;requests.push({path:pathname,bytes:0,status:503,reference});res.statusCode=503;res.end('temporary test failure');return;}
   requests.push({path:pathname,bytes:asset.byteLength,reference});res.setHeader('Cache-Control','no-store');res.setHeader('Content-Length',asset.byteLength);res.end(asset);return;}
  const file=path.resolve(dist,'.'+decodeURIComponent(pathname));if(!file.startsWith(dist+path.sep))throw Error('BAD_PATH');const data=await readFile(file);res.setHeader('Content-Type',file.endsWith('.js')?'application/javascript':file.endsWith('.html')?'text/html':'application/octet-stream');res.end(data);
 }catch{res.statusCode=404;res.end('not found');}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,channel:process.env.AGENTSCAPE_GPU_BROWSER||'chrome',args:['--enable-unsafe-webgpu','--enable-gpu','--use-angle=d3d11','--disable-software-rasterizer']});
 const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(['warning','error'].includes(m.type()))console.log('GPU',m.text().slice(0,300));});
 await page.goto(origin+'/'+path.relative(root,fixture).split(path.sep).join('/')+'/index.html');
 await page.waitForFunction(()=>window.runGaussianPagesCheck);
 const cdp=await browser.newBrowserCDPSession(),gpu=await cdp.send('SystemInfo.getInfo');
 console.log('GPU_DEVICE',JSON.stringify(gpu.gpu.devices));
 const result=await page.evaluate(options=>window.runGaussianPagesCheck(options),{url:origin+'/pages/manifest.json',referenceUrls:[['a-fine','b-coarse'],['a-coarse','b-fine']].map(a=>a.map(n=>origin+'/pages/'+n+'.spz?reference=1'))});
 const runtime=requests.filter(r=>!r.reference);
 if(runtime.slice(0,3).some(r=>r.path.includes('-fine'))||runtime.filter(r=>r.status===503).length!==1)throw Error('HTTP_SEQUENCE_MISMATCH');
 if(errors.length)throw Error(errors.join(';'));
 console.log('PAGES_RESULT',JSON.stringify({result,requests}));
}finally{try{await browser?.close();}finally{if(server)await new Promise(r=>server.close(r));await rm(fixture,{recursive:true,force:true});}}
