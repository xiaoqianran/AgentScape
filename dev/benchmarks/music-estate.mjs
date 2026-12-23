import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer,preview} from 'vite';

const backend=process.env.ESTATE_BACKEND;
const quality=process.env.ESTATE_QUALITY==='1';
const residency=process.env.ESTATE_RESIDENCY;
if(backend&&!['webgl2','webgpu'].includes(backend)||residency&&!['all','stream','hlod'].includes(residency))
  throw new RangeError('Invalid ESTATE_BACKEND or ESTATE_RESIDENCY');
const dist=process.env.ESTATE_DIST;
const server=dist
  ? await preview({configFile:false,build:{outDir:dist},preview:{host:'127.0.0.1',port:0,strictPort:true},logLevel:'error'})
  : await createServer({configFile:false,server:{watch:null,hmr:false,host:'127.0.0.1',port:0},
      optimizeDeps:{include:['three','three/webgpu']},logLevel:'error'});
const origin=()=>{
  const address=server.httpServer.address();
  if(!address||typeof address==='string')throw new Error('ESTATE_SERVER_UNAVAILABLE');
  return 'http://127.0.0.1:'+address.port+'/';
};
let browser;
try{
  if(!dist)await server.listen();
  const channel=process.env.AGENTSCAPE_GPU_BROWSER||'chromium';
  browser=await chromium.launch({headless:process.env.HEADLESS!=='0',channel,
    args:['--enable-unsafe-webgpu','--enable-features=WebGPUDeveloperFeatures',
      '--disable-background-timer-throttling','--disable-renderer-backgrounding',
      ...(process.platform==='win32'?['--use-angle=d3d11']:[])]});
  const cases=[];
  for(const mode of backend?[backend]:['webgl2','webgpu'])for(const resident of quality?['stream']:residency?[residency]:['all','stream']){
    const context=await browser.newContext({viewport:{width:1280,height:840}});
    try{
      const page=await context.newPage(), errors=[];
      page.on('pageerror',error=>errors.push(error.message));
      await page.goto(origin()+'examples/music-estate/?backend='+mode+'&residency='+resident+(quality?'&quality=1':''));
      await page.getByRole('button',{name:'运行基线'}).click();
      await page.waitForFunction(()=>window.estateBaseline,{},{timeout:120000});
      const result=await page.evaluate(()=>window.estateBaseline);
      assert.deepEqual(errors,[]);
      if(result.error) {
        if(mode!=='webgpu'||result.code!=='RENDERER_WEBGPU_REQUIRED')throw Error(mode+' '+result.error);
        cases.push({mode,residency:resident,unavailable:result.error,code:result.code});
        continue;
      }
      assert.equal(result.backend,mode);
      if(quality){
        assert.equal(result.schema,'estate-far-forest-quality.v1');
        assert.equal(result.controls.holdout.length,6);
        assert.equal(result.proxy.motion.length,30);
        cases.push(result);continue;
      }
      assert.deepEqual(result.resolution,[1920,1080]);
      assert.equal(result.runs.length,2);
      for (const run of result.runs){
        assert.equal(run.frameIntervalMs.samples,result.routeSamples);
        assert.equal(run.assets.length,3);
        assert.equal(run.closed.loaded,run.closed.released);
        assert.equal(run.closed.resident,0);
      }
      cases.push(result);
    }finally{await context.close();}
  }
  console.log(JSON.stringify({node:process.version,browser:browser.version(),platform:process.platform,channel,served:dist?'production':'vite-dev',cases},null,2));
  if(cases.every(item=>item.unavailable))process.exitCode=2;
  else if(quality&&cases.some(item=>!item.unavailable&&!item.qualified))process.exitCode=1;
}finally{try{await browser?.close();}finally{if(dist)await new Promise((resolve,reject)=>server.httpServer.close(error=>error?reject(error):resolve()));else await server.close();}}
