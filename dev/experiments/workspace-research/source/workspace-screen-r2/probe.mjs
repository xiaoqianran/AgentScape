// Evidence harness; no production routes, credentials or user profile.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {inflateSync} from 'node:zlib';
import {spawn} from 'node:child_process';
import {chromium} from '@playwright/test';
import {build} from 'vite';
const dir=fileURLToPath(new URL('.',import.meta.url)),out=await mkdtemp(join(tmpdir(),'agentscape-r2-'));
const fixture=await readFile(join(dir,'../workspace-screen-r1/source.html'),'utf8');
const stat=xs=>{const a=[...xs].sort((x,y)=>x-y),q=p=>+(a[Math.max(0,Math.ceil(a.length*p)-1)]??0).toFixed(2);return {n:a.length,p50:q(.5),p95:q(.95),p99:q(.99),samples:xs.map(x=>+x.toFixed(2))}};
const nonce=randomBytes(24).toString('hex'),base='/'+nonce+'/',sources=[],sockets=new Set(),closedBytes={read:0,written:0};
const stats={caps:0,wirePayload:0,served:0,unchanged:0,peakPerSource:0,captureMs:[],wireFrame:[]};
let b,server,addr,url,gpu,autoAdvance=false,requests=0;
function touch(s){s.rev++;s.cache.clear();}
async function bytes(s,codec){
  // One producer promise per synthetic source. No accumulating FIFO of old frames.
  while(!s.cache.has(codec)){
    if(s.job){await s.job;continue;}
    const rev=s.rev;s.active++;stats.peakPerSource=Math.max(stats.peakPerSource,s.active);assert.equal(s.active,1,'concurrent capture on same source');
    s.job=(async()=>{
      const st=await s.page.evaluate(()=>sheet.state()),t=performance.now();
      const buf=await s.page.screenshot(codec==='jpeg'?{type:'jpeg',quality:75}:{type:'png'});
      stats.caps++;stats.captureMs.push(performance.now()-t);
      if(s.rev===rev)s.cache.set(codec,{buf,rev,layout:st.layout});
    })().finally(()=>{s.active--;s.job=null;});await s.job;
  }return s.cache.get(codec);
}
async function serve(req,res){
  const done=(status,headers={},body)=>{res.writeHead(status,{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',...headers});res.end(body);};
  if(req.headers.host!==addr||!req.url.startsWith(base))return done(404);
  const path=req.url.slice(base.length).split('?')[0],match=/^(frame|click)\/([0-7])(?:\/(png|jpeg))?$/.exec(path);
  if(match){
    const s=sources[+match[2]];if(!s)return done(404);
    if(match[1]==='frame'&&req.method==='GET'&&match[3]){
      if(autoAdvance&&Date.now()-s.last>65){s.last=Date.now();touch(s);}
      requests++;
      if(req.headers['x-seen']===String(s.rev)){stats.unchanged++;return done(204);}
      const {buf,rev,layout}=await bytes(s,match[3]);stats.served++;stats.wirePayload+=buf.length;stats.wireFrame.push(buf.length);
      return done(200,{'Content-Type':'image/'+match[3],'Content-Length':buf.length,'X-Rev':rev,'X-Layout':layout},buf);
    }
    if(match[1]==='click'&&req.method==='POST'&&req.headers.origin==='http://'+addr&&req.headers['content-type']==='application/json'){
      let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>256)return done(413);}
      const {x,y,layout}=JSON.parse(raw);
      if(![x,y,layout].every(Number.isSafeInteger)||x<0||x>=1280||y<0||y>=720)return done(400);
      const before=await s.page.evaluate(()=>sheet.state());
      const ok=await s.page.evaluate(a=>sheet.arm(...a),[layout,x,y]);if(!ok)return done(409);
      await s.page.mouse.click(x,y);const after=await s.page.evaluate(()=>sheet.state());
      if(after.count!==before.count+1)return done(409);touch(s);return done(204);
    }
    return done(405);
  }
  if(req.method!=='GET'||(path!==''&&!/^assets\/[\w.-]+\.js$/.test(path)))return done(404);
  return done(200,{'Content-Type':path?'text/javascript':'text/html','Content-Security-Policy':"default-src 'self'; img-src 'self' blob:; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'self'; frame-ancestors 'none'"},await readFile(join(out,path||'index.html')));
}
async function source(i){
  const ctx=await b.newContext({viewport:{width:1280,height:720},deviceScaleFactor:1,offline:true,serviceWorkers:'block'});
  const page=await ctx.newPage();await page.setContent(fixture);
  await page.evaluate(i=>{document.querySelector('h1').textContent='Bench '+(i+4)+' · inspection';document.body.style.minHeight='1300px'},i);
  return {ctx,page,rev:1,last:0,active:0,cache:new Map(),job:null};
}
function pix(buf){const chunks=[];for(let i=8;i+12<=buf.length;){const n=buf.readUInt32BE(i);if(buf.toString('ascii',i+4,i+8)==='IDAT')chunks.push(buf.subarray(i+8,i+8+n));i+=12+n;}return [...inflateSync(Buffer.concat(chunks)).subarray(1,4)];}
const packet=()=>[...sockets].reduce((a,s)=>({read:a.read+s.bytesRead,written:a.written+s.bytesWritten}),{...closedBytes});
const webGPU=process.argv.includes('--webgpu'),cadenceOnly=process.argv.includes('--cadence');
const result={webGPU,cadenceOnly,timestamp:new Date().toISOString(),frameSize:[1280,720],viewSize:[640,360],codecs:{png:'lossless',jpeg:'quality 75'},click:{},scale:{},performance:[],gpuSamples:[]};
try{
 await build({root:dir,configFile:false,envDir:false,logLevel:'warn',base:'./',build:{target:'esnext',outDir:out,emptyOutDir:false,chunkSizeWarningLimit:1100}});
 server=createServer((req,res)=>serve(req,res).catch(e=>{res.statusCode=500;res.end();console.error(e.message)}));
 server.on('connection',s=>{sockets.add(s);s.on('close',()=>{closedBytes.read+=s.bytesRead;closedBytes.written+=s.bytesWritten;sockets.delete(s)})});
 await new Promise((ok,no)=>server.once('error',no).listen(0,'127.0.0.1',ok));addr='127.0.0.1:'+server.address().port;url='http://'+addr+base;
 b=await chromium.launch({channel:'chromium',headless:true,args:['--use-angle=d3d11','--enable-gpu','--disable-background-timer-throttling','--disable-renderer-backgrounding']});
 result.chromium=b.version();result.node=process.version;
 gpu=spawn('nvidia-smi',['--query-gpu=utilization.gpu,memory.used','--format=csv,noheader,nounits','-l','1'],{stdio:['ignore','pipe','ignore']});
 gpu.on('error',e=>{result.gpuSamplerError=e.message});gpu.stdout.on('data',data=>{for(const row of String(data).trim().split(/\r?\n/)){const a=row.split(',').map(Number);if(a.length===2&&a.every(Number.isFinite))result.gpuSamples.push({t:Date.now(),utilPct:a[0],deviceMiB:a[1]})}});
 for(let i=0;i<8;i++)sources.push(await source(i));
 const v=await b.newContext({viewport:{width:640,height:360},deviceScaleFactor:1,serviceWorkers:'block'}),p=await v.newPage();
 p.on('pageerror',e=>console.error('viewer error:',e.message));await p.goto(url+(webGPU?'?webgpu':''));await p.waitForFunction(()=>!!window.r2);
 const call=(method,...args)=>p.evaluate(([m,a])=>window.r2[m](...a),[method,args]);
 const cdp=await b.newBrowserCDPSession();const cpu=async()=>(await cdp.send('SystemInfo.getProcessInfo')).processInfo.map(({id,type,cpuTime})=>({id,type,cpuTime}));
 result.cpuStart=await cpu();const startNodeCPU=process.cpuUsage();result.adapter=await call('info');result.headlessSourceNoRenderer=await sources[0].page.locator('canvas').count()===0;
 const oldCap=stats.caps;await p.waitForTimeout(200);assert.equal(stats.caps,oldCap);assert.equal(oldCap,0);
 if(!cadenceOnly){
 // Fixed-source comparing codec fidelity: sample same unchanged header text, not changing clock.
 await call('set',1,1,'png');const png=await call('roi');await call('set',1,1,'jpeg');const jpg=await call('roi');
 let sq=0,abs=0,n=0;for(let i=0;i<png.length;i++)if(i%4!==3){const d=png[i]-jpg[i];sq+=d*d;abs+=Math.abs(d);n++}
 result.textROI={samples:n,mae:abs/n,psnr:10*Math.log10(255*255/(sq/n)),note:'48,48 200x32 header crop, vs PNG. Not subjective legibility or arbitrary page.'};
 for(const [run,codec,nView] of [[1,'png',1],[1,'jpeg',1],[1,'jpeg',4],[1,'png',4],[2,'png',4],[2,'jpeg',4],[2,'jpeg',1],[2,'png',1]]){
   await call('set',nView,1,codec);const s=sources[0],ds=Math.ceil(Math.sqrt(nView)),lat=[],sz=[],cap=[];
   for(let i=0;i<30;i++){
     const pre=await s.page.evaluate(()=>sheet.state()),cnt=(await call('info')).clicks,start=performance.now(),c=stats.caps,bytes=stats.wirePayload;
     await p.mouse.click(315/(2*ds),200/(2*ds));await p.waitForFunction(x=>r2.info().clicks===x+1,cnt);
     const xy={x:Math.floor(630/(2*ds)),y:Math.floor(420/(2*ds)),width:1,height:1};
     const rgb=pix(await p.screenshot({clip:xy}));const seenAt=performance.now(),post=await s.page.evaluate(()=>sheet.state());
     assert.equal(post.count,pre.count+1);assert.ok(post.count%2?rgb[1]>rgb[0]*2:rgb[0]>rgb[1]*2,JSON.stringify(rgb));
     lat.push(seenAt-start);sz.push(stats.wirePayload-bytes);cap.push(stats.caps-c);
   }
   assert.ok(cap.every(x=>x===1));result.click[codec+'-'+nView+'-'+run]={ms:stat(lat),payload:stat(sz),capsPerClick:cap};
 }
 await call('set',1,1,'png');
 const ref=sources[0], original=await ref.page.evaluate(()=>sheet.state());
 for(const race of [false,true]){
   if(race)await ref.page.evaluate(()=>sheet.changeAfterArm());else await ref.page.evaluate(()=>sheet.block(true));
   await p.mouse.click(157,100);await ref.page.waitForFunction(n=>sheet.state().rejects>n,original.rejects+(race?1:0));
   assert.equal((await ref.page.evaluate(()=>sheet.state())).count,original.count);
   assert.equal((await ref.page.evaluate(()=>sheet.state())).alternate,0);
   await ref.page.evaluate(()=>sheet.block(false));touch(ref);await call('refresh');
 }
 result.layoutGuards={staleAndDispatchRaceRejected:true,alternateActions:0};
 // 4 separate browser contexts: one producer capture, four real responses and per-renderer textures.
 const viewers=await Promise.all([0,1,2,3].map(async()=>{const c=await b.newContext({viewport:{width:640,height:360}}),p=await c.newPage();await p.goto(url+(webGPU?'?webgpu':''));await p.waitForFunction(()=>!!window.r2);return {c,p}}));
 const c0=stats.caps,s0=stats.served;touch(sources[0]);await Promise.all(viewers.map(x=>x.p.evaluate(()=>r2.set(1,1,'png'))));
 const consumers=await Promise.all(viewers.map(x=>x.p.evaluate(()=>r2.info())));
 assert.equal(stats.caps-c0,1);assert.equal(stats.served-s0,4);assert.ok(consumers.every(x=>x.decodes===1&&x.uploads===1));
 result.scale.separateViewers={captures:stats.caps-c0,responses:stats.served-s0,consumers};
 await Promise.all(viewers.map(x=>x.c.close()));
 const c1=stats.caps;for(const s of sources)touch(s);await call('set',8,8,'png');assert.equal(stats.caps-c1,8);
 result.scale.independentSources={captures:stats.caps-c1,active:(await call('info')).sources};
 // Static no-change and source scrolling: scrolling changes visible pixels and content epoch, not world state.
 const before=await call('info'),c2=stats.caps;await call('refresh');const after=await call('info');
 assert.equal(after.uploads,before.uploads);assert.equal(after.decodes,before.decodes);assert.equal(stats.caps,c2);
 result.scale.staticUnchanged={captures:stats.caps-c2,uploads:after.uploads-before.uploads};
 for(const s of sources){await s.page.evaluate(()=>window.scrollTo(0,180));touch(s)}
 const c3=stats.caps;await call('refresh');assert.equal(stats.caps-c3,8);result.scale.scrollCaptureCount=stats.caps-c3;
 for(const s of sources){await s.page.evaluate(()=>window.scrollTo(0,0));touch(s)}
 }
 // Paired real-clock updates at the same bound on one source and same camera/geometry base.
 // Keep source cache invalidation active in both arms; no consumer means no capture.
 autoAdvance=true;
 for(const arm of (cadenceOnly?[-4,4,5,5,4,-4]:[0,4,4,0,-4,4,4,-4,1,20,8])){
   const n=cadenceOnly?4:Math.abs(arm);autoAdvance=arm>0;
   await call('set',n,n===8?8:1,'png');const pre=stats.caps,inf=await call('info');
   const startTime=Date.now(),startCPU=await cpu();const raw=await call('sampleFrames',cadenceOnly?480:240,arm<0?0:4,arm===5?200:0);result.performance.push({n,arm:arm<0?'frozen-four':arm===0?'no-panels':arm===5?'5Hz':'active',startTime,endTime:Date.now(),startCPU,endCPU:await cpu(),renderCalls:raw.draws,info:inf,ms:stat(raw.gaps),submitFenceMs:stat(raw.submit),pullsMs:stat(raw.pulls),captures:stats.caps-pre});
 }
 if(cadenceOnly){
   result.freshness={};
   for(const minPeriod of [0,200]){
     autoAdvance=true;await call('set',4,1,'png');
     await p.evaluate(min=>{window.pumping=r2.sampleFrames(20000,4,min);},minPeriod);
     const delays=[],src=sources[0].page;let receipt;
     try{for(let i=0;i<30;i++){
       await p.waitForTimeout((i*67)%193);
       const value=i%2===0?'#009900':'#cc0000';
       // Set an actual visible source marker and independently read the compositor pixel.
       // The epoch/eager invalidation is not advanced here: the sampled view must discover it.
       const since=await src.evaluate(value=>{document.querySelector('#receipt').style.background=value;return Date.now()},value);
       for(;;){const rgb=pix(await p.screenshot({clip:{x:157,y:105,width:1,height:1}}));
         if(i%2===0?rgb[1]>110&&rgb[0]<20:rgb[0]>170&&rgb[1]<20){delays.push(Date.now()-since);break;}
         if(Date.now()-since>3000)throw Error('source marker not visible '+rgb);
       }
     }}finally{await call('stop');receipt=await p.evaluate(()=>window.pumping);}
     result.freshness[minPeriod?'5Hz':'active']={ms:stat(delays),renderCalls:receipt.draws};
     await src.evaluate(()=>{document.querySelector('#receipt').style.background=''});
   }
 }
 autoAdvance=false;await call('clear');const baseInfo=await call('info');
 for(let i=0;i<(cadenceOnly?0:50);i++){await call('set',4,1,'png');await call('clear');}
 const end=await call('info');assert.equal(end.sources,0);assert.equal(end.textures,baseInfo.textures);
 result.release={cycles:cadenceOnly?0:50,before:baseInfo,after:end};
 const contextsBefore=b.contexts().length,socketBefore=sockets.size;
 for(let i=0;i<(cadenceOnly?0:50);i++){
   const c=await b.newContext({viewport:{width:640,height:360},serviceWorkers:'block'});
   try{const fresh=await c.newPage();await fresh.goto(url+(webGPU?'?webgpu':''));await fresh.waitForFunction(()=>!!window.r2);
     await fresh.evaluate(async()=>{await r2.set(1,1,'png');await r2.clear();if(r2.info().sources!==0)throw Error('source retained');});
   }finally{await c.close();}
   assert.equal(b.contexts().length,contextsBefore);
 }
 await new Promise(ok=>setTimeout(ok,200));result.release.viewerContextCycles={cycles:cadenceOnly?0:50,baseline:contextsBefore,end:b.contexts().length,socketsBefore:socketBefore,socketsAfter:sockets.size};
 const idle=stats.caps;await p.waitForTimeout(300);assert.equal(stats.caps,idle);result.release.idleCaptures=stats.caps-idle;
 result.cpuEnd=await cpu();result.nodeCpuMicroseconds=process.cpuUsage(startNodeCPU);result.viewerTiming=await call('costs');result.transfer={requests,captures:stats.caps,served:stats.served,unchanged:stats.unchanged,pngJpegPayloadBytes:stats.wirePayload,captureMs:stat(stats.captureMs),peakActiveCapturePerSource:stats.peakPerSource,tcpSocketBytes:packet()};
 await v.close();await Promise.all(sources.map(s=>s.ctx.close()));assert.equal(b.contexts().length,0);result.release.contexts=0;
}finally{
 gpu?.kill();await b?.close();if(server){const closed=new Promise(ok=>server.close(ok));server.closeAllConnections();await closed;await new Promise(setImmediate);}
 await rm(out,{recursive:true,force:true});}
result.release.openSockets=sockets.size;result.release.serverListening=server.listening;
assert.equal(server.listening,false);assert.equal(sockets.size,0);console.log(JSON.stringify(result,null,2));
