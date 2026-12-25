// Software browser acceptance; no physical GPU or cloud calls.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from '@playwright/test';
import sharp from 'sharp';
const decode=async data=>{
 const png=Buffer.from(data.split(',')[1],'base64');
 const im=sharp(png);const {data:rgb,info}=await im.removeAlpha().raw().toBuffer({resolveWithObject:true});
 return {rgb,info,stats:await sharp(png).stats()};
};
const changed=(a,b,tol=2)=>{
 assert.equal(a.rgb.length,b.rgb.length);let n=0,mae=0;
 for(let i=0;i<a.rgb.length;i+=3){
  const d=[0,1,2].map(c=>Math.abs(a.rgb[i+c]-b.rgb[i+c]));
  if(Math.max(...d)>tol)n++;
  mae+=d[0]+d[1]+d[2];
 }
 return {fraction:n/(a.rgb.length/3),mae:mae/a.rgb.length};
};
let server,browser;
try{
 server=await createServer({configFile:false,logLevel:'error',optimizeDeps:{noDiscovery:true,include:[]},server:{host:'127.0.0.1',port:0}});
 await server.listen();
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 let baseline=null;
 for(const [name,params] of [['standard','reverse=0'],['reverse','reverse=1'],['fallback','reverse=1&maskClip=1']]){
  const page=await browser.newPage({viewport:{width:400,height:300},deviceScaleFactor:1});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  try{
   await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/tests/fixtures/render-adapters/webgl-depth.html?'+params);
   await page.waitForFunction(()=>typeof window.accept==='function',{},{timeout:60000});
   const r=await page.evaluate(()=>window.accept());
   assert.deepEqual(errors,[]);assert.equal(r.backend,'webgl2');assert.equal(r.renderer,'WebGPURenderer');
   assert.match(r.gpu,/SwiftShader/i,'Require software backend, not user GPU');
   assert.equal(r.postFxEnabled,false);assert.equal(r.path,'direct');
   assert.equal(r.before.name,'pick-box');assert.equal(r.after.name,'pick-box');
   assert.ok(Math.abs(r.before.distance-r.after.distance)<1e-6,'Reverse perspective ray differs');
   assert.equal(r.preserved,true,'Still capture changed live shadow or camera');
   if(name==='standard'){assert.equal(r.actual,false);assert.equal(r.depth,null);}
   else{
    const active=name==='reverse'&&r.extension;
    assert.equal(r.actual,active);
    assert.equal(r.reverseCamera,active);
    assert.deepEqual(r.depth,{requested:'reversed',active:active?'reversed':'standard',fallback:!active});
    if(name==='fallback')assert.equal(r.extension,false);
   }
   const on=await decode(r.shadowOn),off=await decode(r.shadowOff),still=await decode(r.still);const shadow=changed(on,off);
   assert.ok(Math.max(...on.stats.channels.slice(0,3).map(x=>x.stdev))>4,'Blank render');
   assert.ok(shadow.fraction>.001,'No visible shadow change');
   assert.equal(still.info.width,1920);assert.ok(Math.max(...still.stats.channels.slice(0,3).map(x=>x.stdev))>4,'Blank still');
   if(!baseline)baseline=on;
   const vsStandard=changed(baseline,on);
   assert.ok(vsStandard.fraction<.04,'Unexpected image regression in simple shadow scene');
   delete r.shadowOn;delete r.shadowOff;delete r.still;
   console.log(JSON.stringify({name,...r,shadow,vsStandard,still:[still.info.width,still.info.height]}));
  }finally{await page.close();}
 }
}finally{await browser?.close();await server?.close();}
