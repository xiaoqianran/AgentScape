import { chromium } from 'playwright';
import { createServer } from 'vite';
import { writeFile } from 'node:fs/promises';
const server=await createServer({configFile:false,cacheDir:'.tmp/glb-gpu-scale-vite',logLevel:'error',
  server:{host:'127.0.0.1',port:0,hmr:false},optimizeDeps:{entries:['dev/benchmarks/glb-gpu-scale-browser.js'],include:['three','three/addons/loaders/GLTFLoader.js','@dimforge/rapier3d-compat']}});
let browser, timeout;
try {
  server.middlewares.use('/glb-gpu-scale',(_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<title>AgentScape local GPU scale</title>');});
  await server.listen();
  const origin='http://127.0.0.1:'+server.httpServer.address().port;
  browser=await chromium.launch({headless:true,channel:process.env.BENCH_BROWSER||'chrome',
    args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11','--disable-background-timer-throttling']:['--enable-gpu']});
  timeout=setTimeout(()=>{void browser.close().catch(()=>{});},180_000);
  const page=await browser.newPage({viewport:{width:960,height:540},deviceScaleFactor:1});
  await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  page.on('console',msg=>{if(msg.type()==='error')console.error(msg.text());});
  page.on('pageerror',error=>console.error(error.message));
  await page.goto(origin+'/glb-gpu-scale');
  const results=[];
  for(const [count,mode] of [[100,'static'],[500,'static'],[1000,'static'],[100,'physics'],[100,'animated'],[1000,'static'],[1000,'batched'],[1000,'batched'],[1000,'static']]) {
    const result=await page.evaluate(async args=>(await import('/dev/benchmarks/glb-gpu-scale-browser.js')).measure(...args),[count,mode]);
    results.push(result);console.log(JSON.stringify(result));
  }
  const output={browser:browser.version(),results};
  if(process.argv[2])await writeFile(process.argv[2],JSON.stringify(output,null,2)+'\n');
} finally { clearTimeout(timeout); await browser?.close(); await server.close(); }
