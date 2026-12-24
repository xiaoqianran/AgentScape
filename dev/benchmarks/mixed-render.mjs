// Local opt-in WebGL, physics and synchronized readback probe. Never treats this as an end-to-end frame-rate test.
import { chromium } from 'playwright';
import { createServer } from 'vite';
const server=await createServer({configFile:false,cacheDir:'.tmp/mixed-render-vite',logLevel:'error',
  server:{host:'127.0.0.1',port:0,hmr:false},optimizeDeps:{include:['three','three/addons/loaders/GLTFLoader.js','@dimforge/rapier3d-compat']}});
let browser, timeout;
try {
  server.middlewares.use('/mixed-render-entry',(_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<title>Local WebGL benchmark</title>');});
  await server.listen();
  const origin='http://127.0.0.1:'+server.httpServer.address().port;
  browser=await chromium.launch({headless:true,channel:process.env.BENCH_BROWSER||'chromium',
    args:process.platform==='win32'?['--enable-gpu','--use-angle=d3d11']:['--enable-gpu']});
  // Bound a stuck graphics device, shader compile or animation-frame wait.
  timeout=setTimeout(()=>{ void browser.close().catch(()=>{}); },120_000);
  const page=await browser.newPage();
  await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await page.goto(origin+'/mixed-render-entry');
  if(process.argv[2]==='--instancing') {
    for(const batchedFirst of [false,true]) {
      const result=await page.evaluate(async first=>(await import('/dev/benchmarks/mixed-render-browser.js')).compareStaticDense(10000,first),batchedFirst);
      console.log(JSON.stringify({browser:browser.version(),batchedFirst,...result}));
    }
  } else for(const args of [[1000,'render-only'],[10000,'render-only'],[10000,'mixed-physics'],[10000,'dense-physics']]) {
    const json=await page.evaluate(async args=>(await import('/dev/benchmarks/mixed-render-browser.js')).run(...args),args);
    console.log(JSON.stringify({browser:browser.version(),...json}));
  }
} finally { clearTimeout(timeout); await browser?.close(); await server.close(); }
