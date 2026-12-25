// Offline acceptance: supply a separate consumer with the packed extras and Three installed.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile, realpath} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join, resolve, sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright';
import {localBrowserProvider} from '../../services/workspace-providers/local-browser.mjs';
import {httpScreenTransport} from '../../services/workspace-providers/http.mjs';
import {screenWorkspaceProvider} from '../../services/workspace-providers/remote-screen.mjs';
import {createScreenServer} from '../../services/workspace-providers/http-server.mjs';

if (!process.argv[2]) throw Error('Usage: node examples/digital-workspace/controlled-note.mjs <independent-consumer-directory>');
const consumer=await realpath(resolve(process.argv[2])), modules=await realpath(join(consumer,'node_modules'));
const require=createRequire(join(consumer,'package.json'));
async function installed(name){const actual=await realpath(require.resolve(name));
  assert(actual.startsWith(modules+sep),'Use independent installed packages');return actual;}
const {openWorkspace,createWorkspaceControl}=await import(pathToFileURL(await installed('agentscape3d-extras/workspace')));
const files={'/display.js':await installed('agentscape3d-extras/display'),
  '/three.module.js':join(modules,'three/build/three.module.js'),'/three.core.js':join(modules,'three/build/three.core.js')};
const html=`<style>*{margin:0}canvas{display:block}</style><script type="importmap">{"imports":{"three":"/three.module.js"}}</script>
<script type="module">
import * as T from 'three';import {createDisplay,browserSource} from '/display.js';
const r=new T.WebGLRenderer({preserveDrawingBuffer:true}), w=320,h=180;r.setSize(w,h);document.body.append(r.domElement);
const scene=new T.Scene(), cam=new T.OrthographicCamera(-1,1,1,-1,.1,10);cam.position.z=2;
const mesh=new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshBasicMaterial());scene.add(mesh);
const di=createDisplay(mesh);await di.connect(browserSource({width:w,height:h,
capture:async()=>new Blob([Uint8Array.from(await window.frameBytes())],{type:'image/png'}),
click:point=>window.clickDesk(point)}));r.render(scene,cam);
window.refresh=async()=>{await di.refresh();r.render(scene,cam)};
r.domElement.addEventListener('click',async e=>{
  await di.click({x:e.offsetX/w,y:1-e.offsetY/h});await window.refresh();window.clicked=true;});
window.ready=true;
</script><body></body>`;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined});
const backend=createScreenServer(localBrowserProvider(browser,{app:'note'}),{
  authenticate:req=>({ 'Bearer demo-agenthost':{owner:'desk',input:true}, 'Bearer demo-reader':{owner:'desk',input:false},
    'Bearer demo-other':{owner:'other',input:true}}[req.headers.authorization])});
let control;
try {
  await new Promise((ok,fail)=>backend.server.once('error',fail).listen(0,'127.0.0.1',ok));
  const endpoint='http://127.0.0.1:'+backend.server.address().port;
  const transport=token=>httpScreenTransport(endpoint,{token});
  const owner=transport('demo-agenthost'), read=transport('demo-reader'), other=transport('demo-other');
  // Observe the stale/read-only/wrong-owner checks on the real HTTP boundary, without exposing an ID to the viewer.
  const create=owner.createScreen;let id;owner.createScreen=async(...args)=>id=await create(...args);
  control=createWorkspaceControl(await openWorkspace(screenWorkspaceProvider(owner),{width:320,height:180,input:true}));
  for(const [client,status] of [[other,404],[read,403]]) await assert.rejects(client.text(id,'denied'),new RegExp('HTTP '+status));
  await assert.rejects(owner.press(id,'Control+V'),/HTTP 400/);
  const actual=browser.contexts()[0].pages()[0]; // inspection only, never given to the scene or agent
  const input=actual.locator('input'), output=actual.locator('output');
  const viewer=await browser.newContext({viewport:{width:320,height:180},serviceWorkers:'block',offline:true});
  try {
    const page=await viewer.newPage(), faults=[];page.on('pageerror',e=>faults.push(e.message));
    const site='http://offline-desk.test';
    await viewer.route('**/*',async route=>{
      const {origin,pathname}=new URL(route.request().url());
      if(origin!==site || (pathname!=='/' && !Object.hasOwn(files,pathname))) return route.abort();
      await route.fulfill(pathname==='/'?{body:html,contentType:'text/html'}:{body:await readFile(files[pathname]),contentType:'text/javascript'});
    });
    function owns({frame}){assert.equal(frame,page.mainFrame());assert.equal(frame.url(),site+'/');}
    const agent=control.take('agent');let active=agent;
    await page.exposeBinding('frameBytes',async caller=>{owns(caller);return Array.from(new Uint8Array(await (await control.capture()).arrayBuffer()));});
    await page.exposeBinding('clickDesk',(caller,point)=>{owns(caller);return active.click(point);});
    await page.goto(site);await page.waitForFunction(()=>window.ready);
    const pixels=async()=>createHash('sha256').update(await page.locator('canvas').screenshot()).digest('hex');
    const initial=await pixels();const point=await input.boundingBox();
    await page.mouse.click(point.x+10,point.y+8);await page.waitForFunction(()=>window.clicked);
    const focus=await pixels();assert.notEqual(initial,focus);
    await agent.text('Agent');assert.equal(await output.textContent(),'Agent');
    await page.evaluate(()=>window.refresh());const typed=await pixels();assert.notEqual(focus,typed);
    active=control.take('user');await assert.rejects(agent.text('stale'));
    await active.text(' + 你好');await active.press('Enter');assert.equal(await output.textContent(),'Saved: Agent + 你好');
    await page.evaluate(()=>window.refresh());const saved=await pixels();assert.notEqual(saved,typed);
    active.release();await assert.rejects(active.press('Enter'));await assert.rejects(agent.text('stale'));
    assert.deepEqual(faults,[]);
    console.log(JSON.stringify({chromium:browser.version(),dom:await output.textContent(),canvasSHA256:{initial,focus,typed,saved},
      otherOwner:404,readerInput:403,modalInvoked:false,pageErrors:faults}));
  } finally {await viewer.close();}
  await control.close();assert.equal(browser.contexts().length,0);
} finally {await control?.close();await backend.close();await browser.close();}
