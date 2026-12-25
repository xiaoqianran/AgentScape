// Example host and end-to-end acceptance; the browser gets frames/input, never tokens or URLs.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {realpath,writeFile} from 'node:fs/promises';
import {isAbsolute,join,relative,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from '@playwright/test';
import {createScreenServer} from '../../services/workspace-providers/http-server.mjs';
import {localBrowserProvider} from '../../services/workspace-providers/local-browser.mjs';
import {httpScreenTransport} from '../../services/workspace-providers/http.mjs';
import {screenWorkspaceProvider} from '../../services/workspace-providers/remote-screen.mjs';

if(!process.argv[2])throw Error('Usage: node dev/acceptance/home-workspace.mjs <built-consumer> [--show | --evidence path]');
const consumer=await realpath(resolve(process.argv[2])),require=createRequire(join(consumer,'package.json'));
for(const name of ['agentscape3d','agentscape3d-engine','agentscape3d-extras/display','agentscape3d-extras/workspace','three','vite']){
  const path=relative(consumer,await realpath(require.resolve(name)));
  assert.ok(!path.startsWith('..')&&!isAbsolute(path),'Expected independent install: '+name);
}
const {openWorkspace}=await import(pathToFileURL(require.resolve('agentscape3d-extras/workspace')).href);
const {preview}=await import(pathToFileURL(require.resolve('vite')).href);
const show=process.argv.includes('--show'), servers=[], errors=[], pages={owner:null,guest:null};
const evidenceArg=process.argv.indexOf('--evidence'), screenshotArg=process.argv.indexOf('--screenshot'), evidence={};
if(evidenceArg!==-1&&!process.argv[evidenceArg+1])throw Error('Missing evidence path');
const web=await preview({root:consumer,configFile:join(consumer,'desk.vite.config.js'),preview:{host:'127.0.0.1',port:0}});
const origin='http://127.0.0.1:'+web.httpServer.address().port;
let browser,viewer,owner,guest;
try{
  browser=await chromium.launch({headless:!show,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const fixed=localBrowserProvider(browser);
  const observed={async open(options){
    // Opens below are sequential; the observer is a test-only side channel on a fresh dedicated browser.
    const prior=new Set(browser.contexts()),resource=await fixed.open(options);
    const added=browser.contexts().filter(c=>!prior.has(c));assert.equal(added.length,1);
    const role=options.input?'owner':'guest',page=added[0].pages()[0];pages[role]=page;
    page.once('close',()=>{if(pages[role]===page)pages[role]=null;});
    return resource;
  }};
  const tokens={owner:randomBytes(32).toString('hex'),guest:randomBytes(32).toString('hex')};
  async function endpoint(ttlMs){
    const srv=createScreenServer(observed,{ttlMs,authenticate:req=>{
      for(const [role,token] of Object.entries(tokens))if(req.headers.authorization==='Bearer '+token)return {owner:role,input:role==='owner'};
      return null;
    }});
    servers.push(srv);await new Promise((ok,fail)=>srv.server.once('error',fail).listen(0,'127.0.0.1',ok));
    return 'http://127.0.0.1:'+srv.server.address().port;
  }
  let primary;const mainEndpoint=()=>primary??=endpoint(show?3600000:300000);
  let target=null,grants=0,frames=0;
  const provider=(url,role)=>screenWorkspaceProvider(httpScreenTransport(url,{token:tokens[role]}));
  const release=async()=>{const current=owner;owner=null;if(current)await current.close().catch(()=>{});};
  viewer=await browser.newContext({viewport:{width:960,height:640},serviceWorkers:'block'});
  const page=await viewer.newPage();
  page.on('pageerror',err=>{errors.push(err.message);console.error(err.message);});
  const owns=({frame})=>{
    if(frame!==page.mainFrame()||new URL(frame.url()).origin!==origin||new URL(frame.url()).pathname!=='/desk.html')throw Error('Unexpected viewer');
  };
  await page.exposeBinding('homeDeskGrant',async caller=>{
    owns(caller);await release();owner=await openWorkspace(provider(target??await mainEndpoint(),'owner'),{width:320,height:180,input:true});grants++;
  });
  await page.exposeBinding('homeDeskFrame',async caller=>{
    owns(caller);frames++;return Array.from(new Uint8Array(await (await owner.capture()).arrayBuffer()));
  });
  await page.exposeBinding('homeDeskClick',(caller,pixel)=>{owns(caller);return owner.click(pixel);});
  await page.exposeBinding('homeDeskRelease',async caller=>{owns(caller);await release();});
  const ready=async()=>{await page.waitForFunction(()=>typeof window.observeHomeDesk==='function'||document.querySelector('#note')?.dataset.error,null,{timeout:90000});
    assert.equal(await page.locator('#note').getAttribute('data-error'),null);};
  const readWorld=()=>page.evaluate(()=>{
    const first=window.observeHomeDesk(),second=window.observeHomeDesk();
    if(JSON.stringify(first)!==JSON.stringify(second))throw Error('Reader changed the state in the same animation turn');
    return first;
  });
  const checkbox=role=>pages[role]&&!pages[role].isClosed()?pages[role].locator('#lamp').isChecked():null;
  const sample=async name=>{const value={world:await readWorld(),ownerLamp:await checkbox('owner'),guestLamp:await checkbox('guest')};
    console.log(name,JSON.stringify(value));return evidence[name]=value;};
  const waitReason=reason=>page.waitForFunction(r=>document.querySelector('#screen')?.dataset.reason===r,reason);
  const connect=async()=>{await page.locator('#authorize').click();await waitReason('connected');};
  await page.goto(origin+'/desk.html?cup=kitchen');await ready();
  if(show){
    console.log('Click Connect new desk to grant a fresh session. Close the preview to finish.');
    await page.waitForEvent('close',{timeout:0});
  }else{
    assert.equal(grants,0);assert.equal(frames,0);assert.equal(servers.length,0);
    guest=await openWorkspace(provider(await mainEndpoint(),'guest'),{width:320,height:180,input:false});
    await assert.rejects(guest.click({x:2,y:2}),/permission/i);
    await connect();const before=await sample('before');
    assert.equal(before.world.cupId,'blue-cup');assert.equal(before.world.support.verified,false);
    assert.equal(before.ownerLamp,false);assert.equal(before.guestLamp,false);
    await page.locator('#mission').click();
    await page.waitForFunction(()=>document.querySelector('#note').dataset.mission||document.querySelector('#note').dataset.error,null,{timeout:120000});
    assert.equal(await page.locator('#note').getAttribute('data-mission'),'verified');
    const at=await page.evaluate(()=>window.studyMonitorPoint());
    const clip={x:Math.round(at.x)-7,y:Math.round(at.y)-7,width:14,height:14};
    const off=await page.screenshot({clip}),oldFrames=frames;
    await page.mouse.click(at.x,at.y);await pages.owner.locator('#lamp:checked').waitFor({state:'attached'});
    await page.waitForFunction(()=>!document.querySelector('#save').disabled);
    const after=await sample('after');
    if(screenshotArg!==-1)await page.screenshot({path:process.argv[screenshotArg+1]});
    assert.equal(after.ownerLamp,true);assert.equal(after.guestLamp,false);
    assert.ok(frames>oldFrames);assert.notDeepEqual(await page.screenshot({clip}),off);
    assert.ok(after.world.support.verified&&after.world.support.contactCount>0&&after.world.support.geometrySupported);
    assert.equal(after.world.lightOn,false);assert.ok(Math.abs(after.world.cabinetAngle+1.35)<.08);
    await page.locator('#visibility').click();const previous={frames,grants};
    await Promise.all([page.waitForURL('**/*saved=1'),page.locator('#save').click()]);
    await ready();await waitReason('reconnect');const reopened=await sample('reopened');
    const savedHost=await page.evaluate(()=>JSON.parse(localStorage.getItem('agentscape.interactive-home.v1.desk-kitchen')).host);
    assert.deepEqual(savedHost,{lightOn:false,display:{visible:false}},'never persist browser authority or page content');
    assert.equal(reopened.world.display.visible,false);assert.equal(reopened.world.support.verified,true);
    assert.equal(reopened.world.lightOn,false);assert.ok(Math.abs(reopened.world.cabinetAngle-after.world.cabinetAngle)<.08);
    assert.equal(reopened.ownerLamp,null);assert.equal(reopened.guestLamp,false);assert.deepEqual({frames,grants},previous);
    await page.locator('#visibility').click();
    target=await endpoint(2500);await connect();
    const first=pages.owner;assert.ok(first,'short lease must be live when authorized');
    if(!first.isClosed())await first.waitForEvent('close',{timeout:15000});
    const p=await page.evaluate(()=>window.studyMonitorPoint());await page.mouse.click(p.x,p.y);
    await waitReason('unavailable');const expired=await sample('expired');
    assert.equal(expired.ownerLamp,null);assert.equal(expired.world.display.source,'local');
    target=null;await connect();assert.notEqual(pages.owner,first);
    const renewed=await sample('reauthorized');assert.equal(renewed.ownerLamp,false);assert.equal(renewed.guestLamp,false);
    await release();await page.goto(origin+'/desk.html?cup=missing');await ready();
    const missing=await sample('missing');assert.equal(missing.world.cupId,null);
    assert.equal(missing.world.support.verified,false);assert.deepEqual(errors,[]);
    console.log(JSON.stringify({consumer,chromium:browser.version(),grants,frames,stages:Object.keys(evidence),pageErrors:errors}));
    if(evidenceArg!==-1)await writeFile(process.argv[evidenceArg+1],JSON.stringify(evidence,null,2)+'\n');
  }
}finally{
  await Promise.allSettled([owner?.close(),guest?.close(),viewer?.close()]);
  for(const srv of servers)await srv.close();await browser?.close();await web.close();
}
