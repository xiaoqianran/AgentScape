// Real production SDK host + real Chromium canvas and IndexedDB.
// Run after npm run build, or pass an isolated build directory.
import assert from 'node:assert/strict';
import {mkdtemp,cp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {chromium,expect} from '@playwright/test';
import {startStudio} from '../../sdk/studio/cli.mjs';
import * as runtimeModule from '../../apps/shared/node/WorldRuntimeRegistry.js';

const siteRoot=resolve(process.argv[2]||'dist');
const root=await mkdtemp(join(tmpdir(),'agentscape-preview-acceptance-'));
const id='world_9bfe02a5a9144d839c4d3abf4ae67180';
let host,browser;
try{
  await cp('tests/fixtures/runtime-worlds/runtime-portal',join(root,'runtime-portal'),{recursive:true});
  host=await startStudio({siteRoot,worldsDir:root,runtimeModule,port:0});
  const origin='http://127.0.0.1:'+host.port;
  browser=await chromium.launch({headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  page.setDefaultTimeout(30000);
  const requests=[],errors=[],badResponses=[],failedRequests=[];
  page.on('request',r=>requests.push(r.url()));
  page.on('pageerror',e=>errors.push(e.message));
  page.on('requestfailed',r=>{if(r.failure()?.errorText!=='net::ERR_ABORTED')failedRequests.push({url:r.url(),reason:r.failure()?.errorText});});
  page.on('response',r=>{if(r.status()>=400)badResponses.push({url:r.url(),status:r.status()});});
  const readPreview=()=>page.evaluate(async id=>{
    if(!(await indexedDB.databases()).some(d=>d.name==='agentscape-world-previews'))return null;
    const db=await new Promise((resolve,reject)=>{
      const request=indexedDB.open('agentscape-world-previews',1);
      request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
    });
    try{
      const record=await new Promise((resolve,reject)=>{
        const request=db.transaction('previews').objectStore('previews').get(id);
        request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
      });
      if(!record)return null;
      const bitmap=await createImageBitmap(record.blob);
      const canvas=document.createElement('canvas');canvas.width=128;canvas.height=72;
      const context=canvas.getContext('2d');context.drawImage(bitmap,0,0,128,72);bitmap.close();
      const pixels=context.getImageData(0,0,128,72).data;
      let blue=0,gold=0;
      for(let i=0;i<pixels.length;i+=4){
        if(pixels[i+2]>pixels[i]+65&&pixels[i+1]>pixels[i]+35)blue++;
        if(pixels[i]>pixels[i+2]+100&&pixels[i+1]>pixels[i+2]+70)gold++;
      }
      return {version:record.version,width:record.width,height:record.height,bytes:record.blob.size,mime:record.blob.type,blue,gold};
    }finally{db.close();}
  },id);
  await page.goto(origin+'/studio/?page=world&codeWorld=runtime-portal');
  await expect(page.getByLabel('世界源码')).toBeVisible({timeout:60000});
  await expect(page.getByRole('button',{name:'保存世界状态'})).toBeDisabled();
  await page.getByRole('button',{name:'运行代码世界'}).click();
  await expect(page.getByRole('button',{name:'保存世界状态'})).toBeEnabled({timeout:60000});
  await expect.poll(readPreview,{timeout:15000,message:'First successful run must persist a real blue portal image'}).toMatchObject({blue:expect.any(Number),mime:'image/webp'});
  const first=await readPreview();
  assert(first.blue>50,JSON.stringify(first));assert(first.width>=128&&first.height>=72);
  console.log('FIRST_PREVIEW',JSON.stringify(first));
  await page.getByRole('button',{name:'保存世界状态'}).click();
  await expect.poll(async()=> (await readPreview())?.version||0,{timeout:15000}).toBeGreaterThan(first.version);
  const saved=await readPreview();
  console.log('SAVED_PREVIEW',JSON.stringify(saved));
  // Invalid draft source must not invalidate the last successful image.
  const source=page.getByLabel('世界源码');
  await source.fill('export function createProject( {');
  await page.getByRole('button',{name:'运行代码世界'}).click();
  await expect.poll(async()=>await page.getByRole('button',{name:'运行代码世界'}).isEnabled(),{timeout:15000}).toBe(true);
  await expect(page.locator('.code-project-error')).toBeVisible();
  const failed=await readPreview();
  assert.equal(failed.version,saved.version);assert.equal(failed.bytes,saved.bytes);
  for(const path of ['/#/worlds','/studio/?page=worlds&collection=code','/examples/']){
    await page.goto(origin+path);
    const card=path.startsWith('/#/')?page.getByRole('link',{name:'打开Runtime Portal'}):page.locator('[data-code-world="runtime-portal"]');
    await expect(card).toBeVisible();
    await expect(card.locator('img')).toHaveAttribute('src',/^blob:/,{timeout:15000});
    await expect.poll(()=>card.locator('img').evaluate(img=>img.complete&&img.naturalWidth>0)).toBe(true);
    console.log('COVER_VISIBLE',path);
  }
  const probes=requests.filter(url=>/127\.0\.0\.1:(39015|8789|48123)\//.test(url)||url.includes('/api/studio/worlds'));
  assert.deepEqual(probes,[]);
  assert.deepEqual(badResponses,[]);
  assert.deepEqual(errors,[]);
  assert.deepEqual(failedRequests,[]);
  console.log('STANDALONE_ACCEPTANCE_PASS',JSON.stringify({requests:requests.length,probes:probes.length,badResponses:badResponses.length,errors:errors.length,failedRequests:failedRequests.length}));
}catch(error){
  console.error('STANDALONE_ACCEPTANCE_FAILED',error);
  if(browser){
    const pages=browser.contexts().flatMap(context=>context.pages());
    for(const page of pages)console.error((await page.locator('body').innerText().catch(()=>'' )).slice(0,1600));
  }
  process.exitCode=1;
}finally{
  await browser?.close();
  if(host)await new Promise(resolve=>host.server.close(resolve));
  await rm(root,{recursive:true,force:true});
}
