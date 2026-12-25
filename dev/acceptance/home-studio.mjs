// Real local Studio React entry + separately built Home + real isolated Chromium.
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer,preview} from 'vite';
import {chromium} from '@playwright/test';
import {openHomeStudio} from '../../apps/agent-host/HomeStudioPages.mjs';
if(!process.argv[2])throw Error('Pass a built interactive-home consumer directory (containing dist/desk.html)');
process.env.VITEST='1'; // do not start the local model gateway
const directory=await mkdtemp(join(tmpdir(),'home-studio-'));
let editor,tv,browser,session;
try{
  editor=await createServer({cacheDir:join(directory,'vite'),server:{host:'127.0.0.1',port:0,strictPort:false},logLevel:'error'});await editor.listen();
  tv=await preview({root:resolve(process.argv[2]),configFile:false,preview:{host:'127.0.0.1',port:0},logLevel:'error'});
  const url=s=>'http://127.0.0.1:'+s.httpServer.address().port;
  const errors=[];let savedVersion,grantMs=60000;
  // A registered-style deterministic local adapter, not a network or paid language model.
  const adapter={id:'offline-author',async run({tools}){assert.deepEqual(tools.map(t=>t.name),['private_workspace']);
    await tools[0].execute('write',{action:'write',path:'bulletin.html',content:'<main><h1>Agent bulletin</h1></main>'});}};
  async function launch(){
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
    session=await openHomeStudio(browser,{directory,studioOrigin:url(editor),homeOrigin:url(tv),adapter,modelId:'offline',grantMs,onError:code=>console.error('Host:',code)});
    const studio=session.studio;studio.on('pageerror',error=>errors.push(error.message));
        await studio.waitForSelector('#runtime-status[data-state="ready"]',{timeout:90000,state:'attached'}).catch(async e=>{
      throw Error('Studio not ready: '+await studio.locator('body').innerText().then(t=>t.slice(0,500))+'; errors: '+errors.join('; ')+'; '+e.message);
    });
    console.error('Studio ready');const button=studio.getByRole('button',{name:'打开居民工作台'});
    if(!await button.isVisible()){
      const world=studio.locator('[data-world-card="woodland-workshop"] .world-card-open');
      if(await world.isVisible())await world.click();
      await studio.locator('[data-product-nav="agent"]').click();
    }
    await button.click();console.error('Opened workbench');
    const find=async path=>{
      for(let i=0;i<200;i++){
        const p=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().includes(path));
        if(p)return p;await new Promise(r=>setTimeout(r,100));
      }throw Error('Page not found: '+path);
    };
    const panel=await find('home-workbench.invalid');
    await panel.waitForFunction(()=>document.querySelector('output')?.value==='工作台已就绪');
    assert.equal(await studio.evaluate(()=>typeof window.homeCommand),'undefined');
    const view=async()=>{await panel.locator('#view').click();const visitor=await find('/desk.html');
      await visitor.waitForFunction(()=>window.observeHomeTVs);return visitor;};
    console.error('Workbench ready');return {panel,view};
  }
  async function stop(){await session.close();session=null;await browser.close();browser=null;}
  const state=(p,id,s)=>p.waitForFunction(([id,s])=>window.observeHomeTVs?.()[id]?.state===s,[id,s],{timeout:30000,polling:100});
    const ready=async(p,text)=>{await p.waitForFunction(t=>{const s=document.querySelector('output')?.value;return s?.includes(t)||s?.includes('操作未完成');},text,{polling:100,timeout:20000});const actual=await p.locator('output').textContent();assert.ok(actual.includes(text),text+': '+actual);console.error(text);};
  let {panel,view}=await launch();
  await panel.locator('#prompt').fill('Write a house bulletin');await panel.locator('#author').click();
  await ready(panel,'居民草稿已保存');assert.match(await panel.locator('#html').inputValue(),/Agent bulletin/);
  await panel.locator('#preview').click();await ready(panel,'仅自己可见');
  const visitor=await view();
  assert.equal(await visitor.evaluate(()=>typeof window.homeCommand),'undefined');
  await state(visitor,'tv-a','no signal');await panel.locator('#publish').click();await ready(panel,'已发布版本');
  savedVersion=await panel.locator('output').innerText();await state(visitor,'tv-a','published');await state(visitor,'tv-b','no signal');
  await panel.locator('#html').fill('<h1>Private second edition</h1>');await panel.locator('#save').click();await ready(panel,'草稿已保存');
  const png=await visitor.evaluate(()=>window.homeTVFrame('tv-a'));assert.ok(png.length>500);
  await panel.locator('#engine').selectOption('manual');await ready(panel,'已保存居民的创作方式');
  assert.equal(await panel.locator('#author').isVisible(),false);
  await stop();
  grantMs=5000;({panel,view}=await launch());assert.match(await panel.locator('#html').inputValue(),/Private second edition/);
  assert.equal(await panel.locator('#engine').inputValue(),'manual');assert.equal(await panel.locator('#author').isVisible(),false);
  await panel.locator('#engine').selectOption(adapter.id);await ready(panel,'已保存居民的创作方式');
  assert.equal(await panel.locator('#author').isVisible(),true);
  const restored=await view();await state(restored,'tv-a','published');
  assert.deepEqual(await restored.evaluate(()=>window.homeTVFrame('tv-a')),png);
  await panel.locator('#revoke').click();await ready(panel,'已撤销');await state(restored,'tv-a','no signal');
  await panel.locator('#tv').selectOption('tv-b');await panel.locator('#publish').click();await ready(panel,'已发布版本');
  await state(restored,'tv-b','published');await state(restored,'tv-b','no signal');
  // Reload rechecks the host rather than retaining a stale texture.
  await restored.reload();await state(restored,'tv-a','no signal');await state(restored,'tv-b','no signal');
  assert.deepEqual(errors,[]);console.log(JSON.stringify({studio:true,offlineAdapter:true,freshBrowserAndHost:true,savedVersion,realTVs:2,revoked:true,expired:true}));
}finally{
  await session?.close();await browser?.close();await tv?.close();await editor?.close();await rm(directory,{recursive:true,force:true});
}
