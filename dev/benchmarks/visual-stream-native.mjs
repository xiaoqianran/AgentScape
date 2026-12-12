import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {build,preview} from 'vite';
import {resolve} from 'node:path';

const outDir=resolve('.tmp/visual-stream-native-dist');
await build({configFile:false,publicDir:false,build:{outDir,emptyOutDir:true,rollupOptions:{input:resolve('dev/benchmarks/visual-stream-fixture.html')}}});
const server=await preview({configFile:false,build:{outDir},preview:{host:'127.0.0.1',port:4204,strictPort:true}});
let browser;
try{
  browser=await chromium.launch({headless:false,args:['--enable-unsafe-webgpu','--enable-features=WebGPUDeveloperFeatures']});
  const pairs=Math.max(1,Number(process.env.AGENTSCAPE_GPU_PAIRS)||3);
  let referenceHash=null;
  for(let i=0;i<pairs;i++){
    for(const mode of i%2===0?['fixed','adaptive']:['adaptive','fixed']){
      const context=await browser.newContext({viewport:{width:1000,height:720}});
      try{
        const page=await context.newPage();const errors=[];
        page.on('pageerror',error=>errors.push(error.message));
        await page.goto('http://127.0.0.1:4204/dev/benchmarks/visual-stream-fixture.html');
        await page.waitForFunction(()=>typeof window.runVisualStreamBenchmark==='function',null,{timeout:30000});
        const result=await page.evaluate(mode=>window.runVisualStreamBenchmark(mode),mode);
        if(errors.length||result.errors.length)throw Error([...errors,...result.errors].join('; '));
        assert.equal(result.finalFirstDraws,12);
        assert.equal(result.finalResident,12);
        assert.equal(result.afterEvictionResident,0);
        assert.equal(result.afterEviction,0);
        assert.ok(result.nonBackground>=1000);
        referenceHash??=result.hash;
        assert.equal(result.hash,referenceHash,'Final pixel mismatch between admission modes');
        console.log(JSON.stringify({pair:i,...result}));
      }finally{await context.close();}
    }
  }
}finally{await browser?.close();await new Promise((ok,fail)=>server.httpServer.close(e=>e?fail(e):ok()));}
