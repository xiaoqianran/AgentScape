// Two independent actual managed worlds, one fixed offline note provider.
// No new provider, paid service, external website or user browser.
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {build,preview} from 'vite';
import sharp from 'sharp';
import {splitRapierWasm} from '../../../dev/splitRapierWasm.js';
import {openWorkspace,createWorkspaceControl} from '../../../sdk/extras/workspace.js';
import {createScreenServer} from '../../../services/workspace-providers/http-server.mjs';
import {httpScreenTransport} from '../../../services/workspace-providers/http.mjs';
import {screenWorkspaceProvider} from '../../../services/workspace-providers/remote-screen.mjs';
import {localBrowserProvider} from '../../../services/workspace-providers/local-browser.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function bounded(promise,ms=10000){
  let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Capture did not arrive')),ms);})]);}
  finally{clearTimeout(timer);}
}
const width=320,height=180,here=fileURLToPath(new URL('.',import.meta.url));
const token=()=>randomBytes(24).toString('hex');
const scopes=[{world:'station',actor:'researcher',owner:'demo-account/research-station-desk/researcher'},
  {world:'library',actor:'archivist',owner:'demo-account/library-archive-desk/archivist'}].map(s=>({...s,ownerToken:token(),readerToken:token(),approved:false,captures:0}));
let buildOutput,web,browser,backend;
const faults=[];
try{
  let base=process.argv[2];
  if(!base){
    buildOutput=await mkdtemp(join(tmpdir(),'agentscape-world-desks-'));
    const config={root:here,configFile:false,publicDir:fileURLToPath(new URL('../../../public/',import.meta.url)),logLevel:'warn',
      resolve:{alias:[{find:/^@recast-navigation\/wasm$/,replacement:'@recast-navigation/wasm/wasm'}]},
      plugins:[splitRapierWasm()],build:{outDir:buildOutput,emptyOutDir:false,target:'esnext',chunkSizeWarningLimit:1200}};
    await build(config);web=await preview({...config,preview:{host:'127.0.0.1',port:0}});
    base='http://127.0.0.1:'+web.httpServer.address().port+'/';
  }
  const site=new URL(base);
  assert.ok(['127.0.0.1','localhost'].includes(site.hostname),'Only local test preview allowed');
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const grants=new Map(scopes.flatMap(s=>[[s.ownerToken,{owner:s.owner,input:true}],[s.readerToken,{owner:s.owner,input:false}]]));
  backend=createScreenServer(localBrowserProvider(browser,{app:'note'}),{
    ttlMs:120000,authenticate:req=>grants.get(String(req.headers.authorization||'').replace(/^Bearer /,''))});
  await new Promise((resolve,reject)=>backend.server.once('error',reject).listen(0,'127.0.0.1',resolve));
  const endpoint='http://127.0.0.1:'+backend.server.address().port;
  for(const s of scopes){
    s.ownerTransport=httpScreenTransport(endpoint,{token:s.ownerToken});
    s.reader=httpScreenTransport(endpoint,{token:s.readerToken});
    const original=s.ownerTransport.createScreen;
    s.ownerTransport.createScreen=async(...args)=>s.id=await original(...args);
  }
  async function openPrivate(s){
    assert.ok(!s.control);const existing=new Set(browser.contexts());
    s.control=createWorkspaceControl(await openWorkspace(screenWorkspaceProvider(s.ownerTransport),{width,height,input:true}));
    const contexts=browser.contexts().filter(c=>!existing.has(c));assert.equal(contexts.length,1);
    s.privatePage=contexts[0].pages()[0];s.approved=true;s.agent=s.control.take('agent');
    assert.equal(await s.privatePage.locator('output').textContent(),'Empty note');
  }
  async function closePrivate(s){s.approved=false;s.gate?.release.resolve();await s.control?.close();s.control=null;}
  async function openViewer(s){
    s.viewer=await browser.newContext({viewport:{width:760,height:600},deviceScaleFactor:1,serviceWorkers:'block'});
    s.page=await s.viewer.newPage();s.page.on('pageerror',e=>{faults.push(e.message);console.error('Viewer:',e.stack||e.message);});
    await s.viewer.route('**/*',route=>new URL(route.request().url()).origin===site.origin?route.continue():route.abort());
    const url=new URL(site);url.searchParams.set('world',s.world);
    await s.page.exposeBinding('captureDesk',async caller=>{
      assert.equal(caller.frame,s.page.mainFrame());assert.equal(caller.frame.url(),url.href);
      if(!s.approved||!s.control)throw Error('No current publication grant');
      const id=s.id;s.captures++;
      // The renderer receives only the read-only owner's authorized PNG bytes.
      const frame=await s.reader.readFrame(id),bytes=new Uint8Array(await frame.arrayBuffer());
      if(s.gate){const gate=s.gate;gate.entered.resolve(sha(bytes));await gate.release.promise;}
      if(!s.approved||id!==s.id)throw Error('Revoked publication');
      return Array.from(bytes);
    });
    await s.page.goto(url.href);await s.page.waitForFunction(()=>window.worldDesk,null,{timeout:20000});
  }
  const cmd=(s,name,arg)=>s.page.evaluate(async ({name,arg})=>window.worldDesk[name](arg),{name,arg});
  const capture=async s=>{
    const value=await cmd(s,'state'),png=await s.page.locator('#surface canvas').screenshot();
    const {data,info}=await sharp(png).removeAlpha().raw().toBuffer({resolveWithObject:true});
    return {...value,canvasSHA256:sha(data),pixels:data,width:info.width,height:info.height};
  };
  const diff=(a,b)=>{
    assert.equal(a.pixels.length,b.pixels.length);let changed=0;
    // Compare the common interior of both camera-centred authored screens,
    // not animated actors, shadows or the room outside the display.
    for(let y=Math.floor(a.height*.39);y<Math.floor(a.height*.61);y++)
      for(let x=Math.floor(a.width*.36);x<Math.floor(a.width*.64);x++){
        const i=(y*a.width+x)*3;
        if(Math.max(...[0,1,2].map(k=>Math.abs(a.pixels[i+k]-b.pixels[i+k])))>12)changed++;
      }
    return changed;
  };
  const publish=async s=>{assert.equal(await cmd(s,'refresh'),'published');return capture(s);};
  const put=async(s,lease,text)=>{
    const input=await s.privatePage.locator('input').boundingBox();
    await lease.click({x:Math.floor(input.x+12),y:Math.floor(input.y+8)});
    await lease.text(text);
  };
  const [a,b]=scopes;
  await openPrivate(a);await openPrivate(b);await openViewer(a);await openViewer(b);
  const fallbackA=await capture(a),fallbackB=await capture(b);
  assert.deepEqual(fallbackA.actors,[a.actor]);assert.deepEqual(fallbackB.actors,[b.actor]);
  assert.notEqual(fallbackA.world,fallbackB.world);assert.notEqual(fallbackA.canvasSHA256,fallbackB.canvasSHA256);
  const content=(await readFile(new URL('./room-content.js',import.meta.url),'utf8')).replace(/\r\n/g,'\n');
  for(const value of [fallbackA,fallbackB])assert.deepEqual(value.provider,{plugin:value.world,version:1,sha256:sha(content+'\n'+value.world)});
  assert.equal(a.captures+b.captures,0);assert.equal(fallbackA.display,'no-signal');
  for(const s of scopes)assert.ok(await s.page.evaluate(()=>['click','text','press','take'].every(key=>!Object.hasOwn(window.worldDesk,key))));
  const emptyA=await publish(a),emptyB=await publish(b);
  assert.ok(emptyA.map&&emptyA.materialChanged&&emptyB.map&&emptyB.materialChanged);
  // Real HTTP identity is bound by server-established world/actor owner, never
  // supplied by the viewer. Reader role has capture only, not input.
  for(const [scope,other] of [[a,b],[b,a]]){
    await assert.rejects(other.ownerTransport.readFrame(scope.id),/HTTP 404/);
    await assert.rejects(other.ownerTransport.text(scope.id,'foreign input'),/HTTP 404/);
    await assert.rejects(scope.reader.text(scope.id,'reviewer cannot edit'),/HTTP 403/);
    await assert.rejects(scope.reader.click(scope.id,{x:40,y:40}),/HTTP 403/);
  }
  assert.equal(await a.privatePage.locator('output').textContent(),'Empty note');
  assert.equal(await b.privatePage.locator('output').textContent(),'Empty note');
  await put(a,a.agent,'Station dispatch: sample A');
  assert.equal(await a.privatePage.locator('output').textContent(),'Station dispatch: sample A');
  const typedA=await publish(a),unchangedB=await capture(b);
  assert.notEqual(typedA.textureSHA256,emptyA.textureSHA256);assert.ok(diff(emptyA,typedA)>1000);
  assert.equal(unchangedB.textureSHA256,emptyB.textureSHA256);assert.ok(diff(emptyB,unchangedB)<25,'independent library screen changed: '+diff(emptyB,unchangedB));
  const human=a.control.take('user');
  await assert.rejects(a.agent.text(' stale agent'));
  await human.text(' + confirmed');await human.press('Enter');human.release();
  await assert.rejects(human.text(' stale human'));await assert.rejects(a.agent.text(' stale agent'));
  assert.equal(await a.privatePage.locator('output').textContent(),'Saved: Station dispatch: sample A + confirmed');
  const savedA=await publish(a);assert.notEqual(savedA.textureSHA256,typedA.textureSHA256);assert.ok(diff(typedA,savedA)>1000);
  await put(b,b.agent,'Library ledger: folio B');await b.agent.press('Enter');
  assert.equal(await b.privatePage.locator('output').textContent(),'Saved: Library ledger: folio B');
  const savedB=await publish(b),unchangedA=await capture(a);
  assert.notEqual(savedB.textureSHA256,emptyB.textureSHA256);assert.ok(diff(emptyB,savedB)>1000);
  assert.equal(savedA.textureSHA256,unchangedA.textureSHA256);assert.ok(diff(savedA,unchangedA)<25,'independent station screen changed: '+diff(savedA,unchangedA));
  // A grant can be revoked while an actual PNG is in flight. The old frame
  // cannot overwrite the local fallback, even if transport already returned.
  const hold=s=>s.gate={entered:Promise.withResolvers(),release:Promise.withResolvers()};
  let gate=hold(a),late=cmd(a,'refresh');late.catch(()=>{});
  const lateHash=await bounded(gate.entered.promise);a.approved=false;
  assert.equal(await cmd(a,'clear'),'no-signal');const clearedA=await capture(a);
  gate.release.resolve();await late;a.gate=null;
  const afterLate=await capture(a);assert.equal(afterLate.textureSHA256,fallbackA.textureSHA256);
  assert.equal(clearedA.textureSHA256,afterLate.textureSHA256);assert.ok(diff(clearedA,afterLate)<25);
  assert.equal((await capture(b)).textureSHA256,savedB.textureSHA256);
  // Visual preference only: no note, private tokens or session ID in a bundle.
  const bundle=await cmd(a,'save'),encoded=JSON.stringify(bundle);
  for(const secret of [a.id,b.id,a.ownerToken,b.ownerToken,a.readerToken,b.readerToken,'Station dispatch: sample A','Library ledger: folio B'])
    assert.ok(!encoded.includes(secret),'Private workspace material persisted');
  const oldId=a.id;await closePrivate(a);
  await assert.rejects(a.ownerTransport.readFrame(oldId),/HTTP 404/);
  const captureCount=a.captures;
  const reloaded=await cmd(a,'reopen',bundle);
  assert.deepEqual(reloaded.preference,{visible:true});assert.equal(reloaded.display,'no-signal');
  assert.equal(a.captures,captureCount,'Reopen must not request a workspace frame');
  assert.equal(reloaded.textureSHA256,fallbackA.textureSHA256);
  assert.equal(await cmd(a,'refresh'),'no-signal');assert.equal(a.captures,captureCount);
  // New host authorization creates a different physical browser context.
  await openPrivate(a);assert.notEqual(a.id,oldId);
  await put(a,a.agent,'New station session');const newA=await publish(a);
  assert.notEqual(newA.textureSHA256,savedA.textureSHA256);
  // An actual public WorldStorage archive swaps the environment and same-ID
  // screen while another old-source frame is in flight. No stale handle survives.
  await cmd(b,'save');
  const archive=await cmd(b,'exportArchive');
  gate=hold(a);late=cmd(a,'refresh');late.catch(()=>{});await bounded(gate.entered.promise);
  a.approved=false;const swapped=await cmd(a,'replaceEnvironment',archive);
  gate.release.resolve();await late;a.gate=null;const swappedSession=a.id;await closePrivate(a);
  await assert.rejects(a.ownerTransport.readFrame(swappedSession),/HTTP 404/);
  assert.deepEqual(swapped,{oldDetached:true,stale:true,world:'library-archive-desk'});
  const replacement=await capture(a);
  assert.equal(replacement.display,'no-signal');assert.equal(replacement.textureSHA256,fallbackB.textureSHA256);
  assert.deepEqual(replacement.actors,[b.actor]);
  assert.equal((await capture(b)).textureSHA256,savedB.textureSHA256);
  assert.deepEqual(faults,[]);
  for(const s of scopes){await cmd(s,'close');await s.viewer.close();await closePrivate(s);}
  assert.equal(browser.contexts().length,0);
  console.log(JSON.stringify({browser:browser.version(),worlds:[fallbackA.world,fallbackB.world],roles:{foreign:404,readerInput:403},
    provider:'fixed-offline-note',canvasSHA256:{station:[emptyA.canvasSHA256,typedA.canvasSHA256,savedA.canvasSHA256],
      library:[emptyB.canvasSHA256,savedB.canvasSHA256]},textureSHA256:{station:savedA.textureSHA256,library:savedB.textureSHA256},
    changedPixels:{station:diff(emptyA,typedA),library:diff(emptyB,savedB),independentStation:diff(savedA,unchangedA),
      independentLibrary:diff(emptyB,unchangedB),lateAfterRevoke:diff(clearedA,afterLate)},
    staleFrameSHA256:lateHash,preferenceOnly:true,explicitNewSession:true,swapped,contexts:browser.contexts().length,pageErrors:faults}));
}finally{
  for(const s of scopes){s.approved=false;s.gate?.release.resolve();await s.viewer?.close().catch(()=>{});await s.control?.close().catch(()=>{});}
  try{await backend?.close();}
  finally{try{await browser?.close();}
    finally{try{await web?.close();}finally{if(buildOutput)await rm(buildOutput,{recursive:true,force:true});}}}

}
