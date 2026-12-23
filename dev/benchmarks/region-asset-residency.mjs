import { chromium } from 'playwright';
import { createServer } from 'vite';

const mode=process.env.REGION_ASSET_BACKEND||'webgl2';
if(!['webgl2','webgpu'].includes(mode))throw new RangeError('Invalid REGION_ASSET_BACKEND');
const server=await createServer({configFile:false,logLevel:'error',server:{host:'127.0.0.1',port:0,watch:null,hmr:false},
  optimizeDeps:{include:['three','three/webgpu']}});
let browser;
try{
  await server.listen();
  browser=await chromium.launch({channel:process.env.AGENTSCAPE_GPU_BROWSER||'chromium',headless:process.env.HEADLESS!=='0',
    args:['--enable-unsafe-webgpu','--enable-features=WebGPUDeveloperFeatures','--disable-background-timer-throttling','--disable-renderer-backgrounding',
      ...(process.platform==='win32'?['--use-angle=d3d11']:[])]});
  const page=await browser.newPage({viewport:{width:800,height:600}});
  page.setDefaultTimeout(45000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(server.resolvedUrls.local[0]+'package.json');
  const result=await page.evaluate(async mode=> (await import('/dev/experiments/world/region-asset-residency.mjs')).measureRegionAssets(mode),mode);
  if(errors.length)throw Error(errors.join('; '));
  console.log(JSON.stringify({node:process.version,browserVersion:browser.version(),...result},null,2));
}finally{try{await browser?.close();}finally{await server.close();}}
