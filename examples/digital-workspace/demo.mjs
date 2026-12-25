// Run from the repository after node dev/build-sdk.mjs --core. No network or cloud account.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes } from 'node:crypto';
import { build } from 'vite';
import { chromium } from 'playwright';
import { openWorkspace } from '../../sdk/extras/workspace.js';
import { createScreenServer } from '../../services/workspace-providers/http-server.mjs';
import { httpScreenTransport } from '../../services/workspace-providers/http.mjs';
import { screenWorkspaceProvider } from '../../services/workspace-providers/remote-screen.mjs';
import { localBrowserProvider } from '../../services/workspace-providers/local-browser.mjs';

const here = fileURLToPath(new URL('.',import.meta.url));
const origin='http://digital-desk.test', out = await mkdtemp(join(tmpdir(),'agentscape-desk-'));
const show=process.argv.includes('--show');
let browser, server;
try {
  // Production bundle with only public package entry points (no workspace alias into Core source).
  await build({root:here,configFile:false,logLevel:'warn',resolve:{alias:{
    'agentscape3d-extras/display':resolve(here,'../../sdk/extras/display.js'),
    'agentscape3d':resolve(here,'../../sdk/typescript/dist/index.js'),
  }},build:{outDir:out,emptyOutDir:false,assetsInlineLimit:0,chunkSizeWarningLimit:1200}});
  browser=await chromium.launch({headless:!show,executablePath:process.env.CHROMIUM_PATH || undefined});
  const external=process.argv.includes('--local-backend');
  const token=external?process.env.AGENTSCAPE_SCREEN_TOKEN:randomBytes(32).toString('hex');
  let endpoint='http://127.0.0.1:'+Number(process.env.PORT || 8787);
  if (!external) {
    server=createScreenServer(localBrowserProvider(browser),{ttlMs:show?3600000:60000,
      authenticate:r=>r.headers.authorization==='Bearer '+token?{owner:'desk',input:true}:null});
    await new Promise((ok,fail)=>server.server.once('error',fail).listen(0,'127.0.0.1',ok));
    endpoint='http://127.0.0.1:'+server.server.address().port;
  }
  const provider=screenWorkspaceProvider(httpScreenTransport(endpoint,{token}));
  const desk=await openWorkspace(provider,{width:320,height:180,input:true});
  const guest=await openWorkspace(provider,{width:320,height:180});
  const hash=async frame=>createHash('sha256').update(Buffer.from(await frame.arrayBuffer())).digest('hex');
  try {
    const before=await hash(await desk.capture()), other=await hash(await guest.capture());
    assert.equal(before,other);await assert.rejects(guest.click({x:1,y:1}),/permission/);
    const viewer=await browser.newContext({viewport:{width:850,height:640},serviceWorkers:'block'});
    viewer.setDefaultTimeout(12000); const page=await viewer.newPage(), faults=[];
    page.on('pageerror',error=>{faults.push(error.message);console.error(error.message);});
    try {
      await viewer.route('**/*',async route=>{
        const {origin:o,pathname:p}=new URL(route.request().url());
        if(o!==origin||!(p==='/'||/^\/assets\/[\w.-]+\.js$/.test(p))) return route.abort();
        await route.fulfill({contentType:p==='/'?'text/html':'text/javascript',
          body:await readFile(join(out,p==='/'?'index.html':p.slice(1)))});
      });
      let frames=0;
      const owns = ({frame}) => {
        if(frame!==page.mainFrame()||frame.url()!==origin+'/') throw new Error('Untrusted viewer');
      };
      await page.exposeBinding('deskFrame',async caller=>{
        owns(caller);frames++;return Array.from(new Uint8Array(await (await desk.capture()).arrayBuffer()));
      });
      await page.exposeBinding('deskClick',(caller,pixel)=>{owns(caller);return desk.click(pixel);});
      await page.goto(origin);
      await page.waitForFunction(()=>document.querySelector('#status')?.value==='Local card');
      await page.locator('#remote').click();
      await page.waitForFunction(()=>document.querySelector('#status').value==='Desk browser');
      const surface=page.locator('#surface canvas'), first=await surface.screenshot();
      await surface.click();
      await page.waitForFunction(()=>document.querySelector('#status').value==='Desk updated');
      const after=await hash(await desk.capture());
      assert.notEqual(after,before);assert.equal(await hash(await guest.capture()),other);
      assert.notDeepEqual(await surface.screenshot(),first);
      const readsBeforeReopen=frames;
      await page.reload();
      await page.waitForFunction(()=>document.querySelector('#status')?.value==='Local card · reconnect browser');
      assert.equal(frames,readsBeforeReopen,'a saved preference must not reopen a sensitive session');
      await page.locator('#remote').click();
      await page.waitForFunction(()=>document.querySelector('#status').value==='Desk browser');
      if(!show) {
        await desk.close();
        await surface.click();
        await page.waitForFunction(()=>document.querySelector('#status').value==='Browser unavailable · local card');
      }
      await page.getByRole('button',{name:'Local card'}).click();
      await page.waitForFunction(()=>document.querySelector('#status').value==='Local card');
      assert.deepEqual(faults,[]);
      console.log(JSON.stringify({chromium:browser.version(),viewport:[320,180],deskBefore:before,
        deskAfter:after,readOnlyGuest:other,renderChanged:true,reopenWithoutRemoteCalls:true,closedSessionFallback:!show,transport:'authenticated HTTP PNG',pageErrors:faults,modalInvoked:false}));
      if(show){console.log('Close the preview window to finish.');await page.waitForEvent('close',{timeout:0});}
    } finally {await viewer.close();}
  } finally {await Promise.all([desk.close(),guest.close()]);}
  assert.equal(browser.contexts().length,0,'All independent browser contexts must close');
} finally {await server?.close();await browser?.close();await rm(out,{recursive:true,force:true});}
