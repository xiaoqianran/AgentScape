// Run against a separately installed, production-built examples/interactive-home copy.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {realpath} from 'node:fs/promises';
import {isAbsolute,join,relative,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from '@playwright/test';

if(!process.argv[2])throw Error('Usage: node dev/acceptance/interactive-home.mjs <built-consumer-directory>');
const consumer=await realpath(resolve(process.argv[2])),require=createRequire(join(consumer,'package.json'));
for(const pkg of ['agentscape3d-engine','three','vite']){
  const path=relative(consumer,await realpath(require.resolve(pkg)));
  assert.ok(!path.startsWith('..')&&!isAbsolute(path),'Use an independent installation: '+pkg);
}
const {preview}=await import(pathToFileURL(require.resolve('vite')).href);
const server=await preview({root:consumer,preview:{host:'127.0.0.1',port:0}});
let browser;
const gate=()=>document.querySelector('output[data-error],output[data-result],output[data-reopened]');
try {
  browser=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  for(const [layout,searched] of [['kitchen',['kitchen']],['living',['kitchen','living']],['missing',['kitchen','living']]]){
    // The fixed controls must remain reachable after the log grows on a compact screen.
    const page=await browser.newPage({viewport:layout==='living'?{width:320,height:240}:{width:640,height:400}}),errors=[];
    try {
      page.on('pageerror',e=>errors.push(e.message));
      await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/?cup='+layout);
      await page.waitForFunction(()=>document.querySelector('#run:not(:disabled),output[data-error]'));
      const output=page.locator('output'),read=async attr=>{
        assert.equal(await output.getAttribute('data-error'),null);
        return JSON.parse(await output.getAttribute(attr));
      };
      assert.equal(await output.getAttribute('data-error'),null);await page.locator('#run').click();
      await page.waitForFunction(gate,null,{timeout:120000});
      const result=await read('data-result');assert.deepEqual(result.searched,searched);
      let reopened=null;
      if(layout==='missing'){
        assert.equal(result.status,'not-found');assert.equal(await page.locator('#reopen').isDisabled(),true);
      }else{
        assert.equal(result.status,'verified');assert.equal(result.deskEvidence,'solver-contact+spatial-geometry');
        assert.equal(result.lightOn,false);assert.equal(result.seat,'living-seat');
        assert.equal(result.seatEvidence.supported,true);assert.equal(result.seatEvidence.loadBearingVerified,false);
        await page.locator('#reopen').click();
        await page.waitForFunction(()=>document.querySelector('output[data-reopened],output[data-error]'));
        reopened=await read('data-reopened');
        assert.equal(reopened.source,'solver-contact+spatial-geometry');assert.equal(reopened.desk,true);assert.equal(reopened.lightOn,false);
        assert.equal(reopened.posture,'standing');assert.ok(Math.abs(reopened.doorCoordinate+1.35)<.08);
        // Entire page and JS heap are dropped; OPFS blocks and published head survive.
        await page.reload();await page.waitForFunction(gate);const again=await read('data-reopened');
        assert.equal(again.desk,true);assert.equal(again.source,reopened.source);
        assert.equal(again.lightOn,false);assert.ok(Math.abs(again.doorCoordinate-reopened.doorCoordinate)<.08);
      }
      assert.deepEqual(errors,[]);console.log(JSON.stringify({layout,result,reopened}));
    }finally{await page.close();}
  }
}finally{await browser?.close();await server.close();}
