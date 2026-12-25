// Explicit real-GPU screenshot acceptance of the production WebGLBackend. No timed FPS loop.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from '@playwright/test';
import {mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
if(process.argv[2]!=='--live')throw Error('Explicit GPU window required: --live <output>');
const out=resolve(process.argv[3]);await mkdir(out,{recursive:true});
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const rgb=async png=>sharp(png).removeAlpha().raw().toBuffer();
const comp=(a,b)=>{
 assert.equal(a.length,b.length);let union=0,inter=0,changed=0,total=0;
 for(let i=0;i<a.length;i+=3){
  const x=a[i]!==232||a[i+1]!==238||a[i+2]!==230;
  const y=b[i]!==232||b[i+1]!==238||b[i+2]!==230;
  if(x||y)union++;if(x&&y)inter++;
  const r=Math.abs(a[i]-b[i]),g=Math.abs(a[i+1]-b[i+1]),bl=Math.abs(a[i+2]-b[i+2]);
  if(Math.max(r,g,bl)>2)changed++;total+=r+g+bl;
 }
 assert.ok(union>10000,'Blank capture');
 return {iou:inter/union,colorFraction:changed/union,mae:total/a.length,pass:inter/union>=.995&&changed/union<=.005};
};
let server,browser;const results=[],comparisons=[],reference=new Map();
try{
 server=await createServer({configFile:false,logLevel:'error',optimizeDeps:{noDiscovery:true,include:[]},server:{host:'127.0.0.1',port:0}});
 await server.listen();browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--use-angle=d3d11']});
 for(const depth of ['default','reverse','fallback']){
  for(const mode of ['individual','global','tiled']){
   const page=await browser.newPage({viewport:{width:1280,height:720},deviceScaleFactor:1});
   const errors=[];page.on('pageerror',e=>errors.push(e.message));
   try{
    await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/tests/fixtures/render-adapters/webgl-depth-stress.html?batch='+mode+'&depth='+depth);
    await page.waitForFunction(()=>typeof window.accept==='function',{},{timeout:30000});
    const r=await page.evaluate(()=>window.accept());
    assert.deepEqual(errors,[]);assert.equal(r.backend,'webgl2');assert.equal(r.renderer,'WebGPURenderer');
    assert.match(r.gpu,/RTX 4060/i);assert.doesNotMatch(r.gpu,/SwiftShader/i);assert.equal(r.postFx,false);
    assert.deepEqual(r.resolution,[1280,720]);
    const expected=depth==='reverse'&&r.extension;
    assert.equal(r.actual,expected);assert.equal(r.cameraReversed,expected);
    if(depth==='default')assert.equal(r.depthBuffer,null);
    else assert.deepEqual(r.depthBuffer,{requested:'reversed',active:expected?'reversed':'standard',fallback:!expected});
    if(depth==='fallback')assert.equal(r.extension,false);
    const frames=r.frames;delete r.frames;r.captures={};
    for(const [t,url] of Object.entries(frames)){
     const png=Buffer.from(url.split(',')[1],'base64'),name=depth+'-'+mode+'-t'+String(Number(t)*1000).padStart(5,'0')+'.png';
     await writeFile(join(out,name),png);r.captures[name]=sha(png);
     const image=await rgb(png);
     if(mode==='individual'){
      reference.set(depth+t,image);
      if(depth!=='default')comparisons.push({depth,mode:'individual-vs-default',t:Number(t),...comp(reference.get('default'+t),image)});
     }else comparisons.push({depth,mode,t:Number(t),...comp(reference.get(depth+t),image)});
    }
    if(depth==='fallback'){
      const standard=results.find(run=>run.depth==='default'&&run.mode===mode);
      for(const [name,hash] of Object.entries(r.captures)){
       assert.equal(hash,standard.captures[name.replace('fallback-','default-')],'Fallback changed standard image');
      }
    }
    console.log(JSON.stringify(r));results.push(r);
   }finally{await page.close();}
  }
 }
 await writeFile(join(out,'result.json'),JSON.stringify({results,comparisons},null,2));
 for(const depth of ['default','reverse','fallback']){
  const rows=comparisons.filter(r=>r.depth===depth&&r.mode!=='individual-vs-default');
  console.log(JSON.stringify({depth,worstColorFraction:Math.max(...rows.map(r=>r.colorFraction)),minIoU:Math.min(...rows.map(r=>r.iou)),passed:rows.every(r=>r.pass)}));
 }
 const actualReverse=results.filter(r=>r.depth==='reverse').every(r=>r.actual===true);
 if(actualReverse){
  const rows=comparisons.filter(r=>r.depth==='reverse'&&r.mode!=='individual-vs-default');
  assert.ok(rows.every(r=>r.pass),'Reversed production depth parity failed');
 }else console.warn('Actual reverse unsupported; fallback only, no reverse visual validation');
}finally{await browser?.close();await server?.close();}
