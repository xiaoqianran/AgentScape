// Local R0/R1: the route is an intercepted request inside one isolated
// Playwright context, not a TCP service, generic browser endpoint or sandbox.
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {inflateSync} from 'node:zlib';
import {build} from 'vite';
import {chromium} from '@playwright/test';

const root=fileURLToPath(new URL('.',import.meta.url)), out=await mkdtemp(join(tmpdir(),'as-screen-r1-'));
const origin='http://bench-r1.test', source=await readFile(join(root,'source.html'),'utf8');
const show=process.argv.includes('--show'), proof=process.argv.includes('--save-proof'), results=[], size={width:1280,height:720};
let browser;
const round=n=>Math.round(n*10)/10;
const summary=values=>{const a=[...values].sort((x,y)=>x-y);return {n:a.length,p50:a[Math.ceil(a.length*.5)-1],p95:a[Math.ceil(a.length*.95)-1],ms:values}};
const state=p=>p.evaluate(()=>window.sheet.state());
async function sheet(dpr){
  const context=await browser.newContext({viewport:size,deviceScaleFactor:dpr,serviceWorkers:'block',acceptDownloads:false});
  try{
    await context.route('**/*',r=>r.abort());
    const page=await context.newPage();await page.setContent(source);return {context,page};
  }catch(e){await context.close();throw e}
}
// Chromium's 1 × 1 PNG: the first sample has zero left, above and upper-left
// predictors for every PNG row filter. No image-analysis dependency.
function pixel(buffer){
  assert.equal(buffer.readUInt32BE(16),1);assert.equal(buffer.readUInt32BE(20),1);
  assert.equal(buffer[24],8);assert.ok([2,6].includes(buffer[25]));
  const chunks=[];for(let i=8;i+12<=buffer.length;){
    const len=buffer.readUInt32BE(i);
    if(buffer.toString('ascii',i+4,i+8)==='IDAT')chunks.push(buffer.subarray(i+8,i+8+len));
    i+=12+len;
  }return [...inflateSync(Buffer.concat(chunks)).subarray(1,4)];
}
const screenshotPixel=async(page,{x,y})=>pixel(await page.screenshot({clip:{x:Math.floor(x),y:Math.floor(y),width:1,height:1},scale:'css',timeout:5000}));
const isExpected=([r,g,b],odd)=>odd?g>r*2&&g>b*1.3:r>g*2&&r>b*2;
const click=async(page,p)=>page.mouse.click(p.x,p.y);
// Independent specification coordinates, not inverse-UV code from the viewer.
async function projected(page,cssX,cssY){
  return page.evaluate(([x,y])=>window.projectPanelPoint(2*(32+x*576/1280)/640-1,1-2*(91+y*324/720)/640),[cssX,cssY]);
}
async function timed(page,action,sample,odd){
  const start=performance.now();await click(page,action);
  for(;;){
    const rgb=await screenshotPixel(page,sample);
    if(isExpected(rgb,odd))return round(performance.now()-start);
    if(performance.now()-start>7500)throw Error('Presented pixel did not change: '+JSON.stringify({rgb,odd,sample}));
  }
}
async function run(dpr,repeat){
  const desk=await sheet(dpr), focus=await sheet(dpr), viewer=await browser.newContext({viewport:{width:690,height:590},deviceScaleFactor:1,serviceWorkers:'block',acceptDownloads:false});
  const p=await viewer.newPage(), src=desk.page, native=focus.page;
  let captures=0,active=0,peakCapture=0,inputs=0,browserClicks=0,failures=[],captureDims=null;
  p.on('pageerror',e=>failures.push(e.message));src.on('pageerror',e=>failures.push(e.message));
  try{
    await viewer.route('**/*',async r=>{
      const {origin:o,pathname:path}=new URL(r.request().url());
      if(o!==origin||r.request().method()!=='GET')return r.abort();
      if(path==='/frame.png'){
        if(r.request().frame()!==p.mainFrame()||active)return r.fulfill({status:409});
        active++;peakCapture=Math.max(peakCapture,active);
        try{
          const before=await state(src),buf=await src.screenshot({type:'png',scale:'device'}), after=await state(src);
          if(before.layout!==after.layout)return await r.fulfill({status:409});
          captureDims=[buf.readUInt32BE(16),buf.readUInt32BE(20)];captures++;
          return await r.fulfill({contentType:'image/png',headers:{'cache-control':'no-store','x-layout':String(before.layout),'x-frame':String(captures)},body:buf});
        }finally{active--}
      }
      if(path!=='/'&&!/^\/assets\/[\w.-]+\.js$/.test(path))return r.abort();
      return r.fulfill({contentType:path==='/'?'text/html':'text/javascript',body:await readFile(join(out,path==='/'?'index.html':path.slice(1)))});
    });
    await p.exposeBinding('stampFromScreen',async({frame},arg)=>{
      if(frame!==p.mainFrame()||frame.url()!==origin+'/'||!arg||
        ![arg.x,arg.y,arg.layout].every(Number.isSafeInteger)||arg.x<0||arg.x>=1280||arg.y<0||arg.y>=720)
        throw Error('invalid local input');
      inputs++;const s=await state(src);
      // Layout epoch and actual target are also checked AT event dispatch in
      // the cooperating fixture, not only at the earlier screenshot/hit test.
      const accepted=await src.evaluate(({layout,x,y})=>window.sheet.arm(layout,x,y),arg);
      if(!accepted)return false;
      browserClicks++;await src.mouse.click(arg.x,arg.y);return (await state(src)).count===s.count+1;
    });
    await p.goto(origin);await p.waitForFunction(()=>document.querySelector('output').value==='ready');
    if(show){
      console.log('Desk view: stamp a sample. Aisle view: the divider blocks this target. Close preview to exit.');
      await p.bringToFront();await p.waitForEvent('close',{timeout:0});return {manualPreview:true};
    }
    const saveView=async name=>{
      if(!proof||repeat!==1||dpr!==1)return;
      const dir=join(root,'../../docs/evidence/workspace-screen-r1');
      await mkdir(dir,{recursive:true});await writeFile(join(dir,name+'.png'),await p.locator('canvas').screenshot());
    };
    const target={x:315,y:200},mark={x:630,y:420};
    let hit=await projected(p,target.x,target.y),sample=await projected(p,mark.x,mark.y);
    assert.ok(isExpected(await screenshotPixel(p,sample),false));
    const paint=await state(src);await src.waitForFunction(n=>window.sheet.state().paints>n+3,paint.paints);
    await timed(p,hit,sample,true);assert.equal((await state(src)).count,1);
    await p.waitForFunction(()=>document.querySelector('output').value==='stamped');
    await saveView('desk');
    const stableDuringPaint=captures===2&&(await state(src)).paints>paint.paints+3;
    assert.equal(stableDuringPaint,true);
    // Change the target with the same viewport. No new source frame has been
    // requested, so the stale input cannot stamp the obscured original button.
    await src.evaluate(()=>window.sheet.block(true));const n0=inputs,physical0=browserClicks;
    await click(p,hit);await p.waitForFunction(()=>document.querySelector('output').value==='target-changed');
    assert.equal((await state(src)).count,1);assert.equal((await state(src)).rejects,1);assert.equal(inputs,n0+1);assert.equal(browserClicks,physical0);
    await src.evaluate(()=>window.sheet.block(false));
    const oldFrame=captures;await p.locator('#refresh').click();
    await p.waitForFunction(n=>Number(document.querySelector('output').dataset.frame)>n,oldFrame);
    // Same control is back on screen, but its displayed overlay epoch is old.
    await src.evaluate(()=>window.sheet.block(true));await src.evaluate(()=>window.sheet.block(false));
    const seq=Number(await p.locator('output').getAttribute('data-click'));
    await click(p,hit);await p.waitForFunction(n=>Number(document.querySelector('output').dataset.click)>n,seq);
    assert.equal((await state(src)).count,1);assert.equal((await state(src)).rejects,2);
    assert.equal(await p.locator('output').evaluate(el=>el.value),'target-changed');
    // All three same-turn refresh requests share one pending frame.
    const prev=captures;await p.evaluate(()=>{const b=document.querySelector('#refresh');b.click();b.click();b.click()});
    await p.waitForFunction(n=>Number(document.querySelector('output').dataset.frame)>n,prev);
    assert.equal(captures,prev+1);
    // Forced deterministic order: approved target, overlay appears, trusted
    // pointer event lands on a different active button. Dispatch guard vetoes it.
    assert.equal(browserClicks,physical0);
    await src.evaluate(()=>window.sheet.changeAfterArm());
    const seq2=Number(await p.locator('output').getAttribute('data-click'));await click(p,hit);
    await p.waitForFunction(n=>Number(document.querySelector('output').dataset.click)>n,seq2);
    const raced=await state(src);assert.equal(raced.rejects,3);assert.equal(raced.count,1);
    assert.equal(raced.alternate,0);assert.equal(browserClicks,physical0+1);
    await src.evaluate(()=>window.sheet.block(false));
    const n2=captures;await p.locator('#refresh').click();
    await p.waitForFunction(n=>Number(document.querySelector('output').dataset.frame)>n,n2);
    const prior=inputs,bar=await p.evaluate(()=>window.projectPanelPoint(0,.84));
    await click(p,bar);await p.waitForFunction(()=>document.querySelector('output').value==='outside-content');
    assert.equal(inputs,prior);
    await p.locator('#aisle').click();const blocked=await projected(p,target.x,target.y);
    await click(p,blocked);await p.waitForFunction(()=>document.querySelector('output').value==='occluded');
    assert.equal(inputs,prior);assert.equal((await state(src)).count,1);
    await saveView('aisle');
    const wallRGB=await screenshotPixel(p,blocked);
    assert.ok(Math.abs(wallRGB[0]-121)<4 && Math.abs(wallRGB[1]-113)<4 && Math.abs(wallRGB[2]-128)<4);
    // Same form in ordinary UI: physically moving the world viewpoint does
    // not gate access to the ordinary sheet. This is the R0 control.
    await timed(native,target,mark,true);assert.equal((await state(native)).count,1);
    await p.locator('#desk').click();hit=await projected(p,target.x,target.y);sample=await projected(p,mark.x,mark.y);
    const durations={focus:[],screen:[]}, series=['focus','screen','screen','focus'];
    for(let round=0;round<15;round++)for(const mode of series){
      const spatial=mode==='screen', targetPage=spatial?p:native, sheetPage=spatial?src:native;
      const count=(await state(sheetPage)).count;
      durations[mode].push(await timed(targetPage,spatial?hit:target,spatial?sample:mark,Boolean((count+1)%2)));
      if(spatial)await p.waitForFunction(()=>document.querySelector('output').value==='stamped');
      assert.equal((await state(sheetPage)).count,count+1);
    }
    const preIdle=captures;await p.waitForTimeout(250);assert.equal(captures,preIdle);
    assert.equal(peakCapture,1);assert.deepEqual(captureDims,[1280*dpr,720*dpr]);assert.deepEqual(failures,[]);
    const gpu=await p.evaluate(()=>{const gl=document.querySelector('canvas').getContext('webgl2'), ext=gl.getExtension('WEBGL_debug_renderer_info');return ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER)});
    const report={dpr,repeat,gpu,captureDims,focus:summary(durations.focus),screen:summary(durations.screen),stableDuringPaint,
      overlayAndStaleEpochRejected:true,raceAtDispatchRejected:raced.rejects===3,alternateActions:raced.alternate,threeRefreshesOneCapture:true,barDispatched:false,aisleDispatched:false,wallRGB,
      consoleErrors:failures,captures,inputs,browserClicks,peakCapture,idle250msCaptures:captures-preIdle,
      focusStamps:(await state(native)).count,screenStamps:(await state(src)).count};
    return report;
  }finally{await Promise.all([viewer.close(),desk.context.close(),focus.context.close()]);}
}
try{
  // Compile the exact host example, no Studio dev API, local .env or server.
  await build({root,configFile:false,envDir:false,logLevel:'warn',build:{target:'esnext',outDir:out,emptyOutDir:false,chunkSizeWarningLimit:1000}});
  const startedAt=new Date().toISOString();let version;
  for(let repeat=1;repeat<=(show?1:2);repeat++){
    browser=await chromium.launch({headless:!show,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
    version=browser.version();
    try{
      for(const dpr of (show?[1]:repeat===1?[1,2]:[2,1])){
        results.push(await run(dpr,repeat));assert.equal(browser.contexts().length,0);
      }
    }finally{await browser.close();browser=null}
  }
  console.log(JSON.stringify({startedAt,chromium:version,renderer:'Chromium WebGL2 / ANGLE SwiftShader requested',node:process.version,
    measurement:'Node mouse dispatch to first correct pixel in a real compositor screenshot (poll + screenshot overhead included); 15 ABBA blocks per DPR and repetition, 30 samples per arm; two fresh Chromium processes; repeat 2 reverses DPR order; local isolated pages, not real-user or network latency',
    contextsAfterEachRun:0,results},null,2));
}finally{await browser?.close();await rm(out,{recursive:true,force:true});}
