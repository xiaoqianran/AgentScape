// Real Chromium, fixed offline page, no user profile, remote endpoint or model.
import assert from 'node:assert/strict';
import {chromium} from '@playwright/test';
import {createAgentComputerHost} from '../../apps/agent-host/AgentComputer.mjs';

const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
let requests=0,dialogs=0;
const observedBrowser={async newContext(options){
  assert.equal(options.offline,true);assert.equal(options.javaScriptEnabled,false);
  assert.equal(options.serviceWorkers,'block');assert.equal(options.acceptDownloads,false);
  const ctx=await browser.newContext(options);
  ctx.on('request',()=>requests++);
  ctx.on('dialog',async dialog=>{dialogs++;await dialog.dismiss();});
  return ctx;
}};
const a={},b={},owners=[{actorId:'resident',principal:a},{actorId:'visitor',principal:b}];
const host=createAgentComputerHost(observedBrowser,{owners});
const call=(action,more={})=>host.dispatch(a,{actorId:'resident',action,...more});
const denied=(promise,code)=>assert.rejects(promise,{code});
let short;
try {
  await call('open');
  const owner=browser.contexts()[0].pages()[0];
  await host.dispatch(b,{actorId:'visitor',action:'open'});
  const guest=browser.contexts()[1].pages()[0], checkbox=page=>page.locator('input[type=checkbox]').isChecked();
  const before=await owner.screenshot();
  const first=await call('observe');
  assert.deepEqual(first.elements.map(e=>e.role),['checkbox','textbox']);
  for (const action of ['open','observe','click','type','close']) {
    await denied(host.dispatch(b,{actorId:'resident',action,view:first.view,element:'desk-lamp'}),'WORKSPACE_FORBIDDEN');
  }
  await denied(host.dispatch({actorId:'resident'},{actorId:'resident',action:'observe'}),'WORKSPACE_FORBIDDEN');
  await denied(call('click',{view:first.view,element:'#desk-lamp'}),'WORKSPACE_UNKNOWN_ELEMENT');
  await denied(call('click',{view:first.view,element:'desk-lamp',url:'https://example.invalid/'}),'WORKSPACE_BAD_COMMAND');
  await denied(call('type',{view:first.view,element:'desk-note',text:'z'.repeat(121)}),'WORKSPACE_BAD_TEXT');
  await denied(call('type',{view:first.view,element:'desk-note',text:'x\ny'}),'WORKSPACE_BAD_TEXT');
  assert.equal(await checkbox(owner),false);
  const clicked=await call('click',{view:first.view,element:'desk-lamp'});
  assert.deepEqual(clicked,{status:'sent'});assert.equal(await checkbox(owner),true);
  assert.equal(await checkbox(guest),false);assert.notDeepEqual(await owner.screenshot(),before);
  await denied(call('click',{view:first.view,element:'desk-lamp'}),'WORKSPACE_STALE_VIEW');
  const second=await call('observe'),text='meeting at 9 <plain>';
  await call('type',{view:second.view,element:'desk-note',text});
  assert.equal(await owner.locator('input[type=text]').inputValue(),text);
  assert.equal(await guest.locator('input[type=text]').inputValue(),'');
  const third=await call('observe');
  assert.deepEqual(Object.keys(third).sort(),['elements','view']);
  assert.equal(third.elements.find(e=>e.role==='textbox').value,text);
  assert.equal(await owner.content().then(s=>s.includes(third.view)),false);
  assert.equal(owner.url(),'about:blank');assert.equal(await owner.locator('script,iframe,form').count(),0);

  // Test-only fault after a real DOM event: sender loses the acknowledgement.
  const original=owner.getByRole.bind(owner);
  owner.getByRole=(...args)=>{const loc=original(...args),click=loc.click.bind(loc);
    loc.click=async(...args)=>{await click(...args);throw Error('dropped acknowledgement');};return loc;};
  await denied(call('click',{view:third.view,element:'desk-lamp'}),'WORKSPACE_OUTCOME_UNKNOWN');
  owner.getByRole=original;
  assert.equal(await checkbox(owner),false);
  await denied(call('click',{view:third.view,element:'desk-lamp'}),'WORKSPACE_STALE_VIEW');
  const last=await call('observe');assert.equal(last.elements[0].checked,false);
  await call('close');assert.ok(owner.isClosed());
  await denied(call('observe'),'WORKSPACE_NOT_OPEN');
  await call('open');
  const clean=await call('observe');assert.equal(clean.elements[1].value,'');assert.notEqual(clean.view,last.view);
  await denied(call('click',{view:last.view,element:'desk-lamp'}),'WORKSPACE_STALE_VIEW');
  await host.close();assert.equal(browser.contexts().length,0);
  await denied(call('open'),'WORKSPACE_HOST_CLOSED');

  short=createAgentComputerHost(observedBrowser,{owners,ttlMs:500});
  const run=action=>short.dispatch(a,{actorId:'resident',action});
  await run('open');const expiring=browser.contexts()[0].pages()[0];
  const {view}=await run('observe');
  if(!expiring.isClosed())await expiring.waitForEvent('close',{timeout:10000});
  await denied(run('observe'),'WORKSPACE_EXPIRED');
  await run('open');assert.equal((await run('observe')).elements[0].checked,false);
  await denied(short.dispatch(a,{actorId:'resident',action:'click',element:'desk-lamp',view}),'WORKSPACE_STALE_VIEW');
  await short.close();assert.equal(browser.contexts().length,0);
  assert.equal(requests,0);assert.equal(dialogs,0);
  console.log(JSON.stringify({chromium:browser.version(),ownerClicked:true,noteTyped:true,otherActorUnchanged:true,
    crossOwnerDenied:true,staleViewDenied:true,lostAckObserved:true,renewalIsFresh:true,expired:true,
    networkRequests:requests,dialogs,remainingContexts:browser.contexts().length}));
} finally {try {await Promise.all([host.close(),short?.close()]);} finally {await browser.close();}}
