import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {inflateSync} from 'node:zlib';
import {ReplayJournal} from '../../modules/world/runtime/simulation/ReplayJournal.js';
import {start} from './fixture.mjs';
const f=await start(), checks=[];
const check=(name,v)=>{assert.ok(v,name);checks.push(name)};
const call=(c,method,...args)=>c.page.evaluate(([m,a])=>client[m](...a),[method,args]);
const read=id=>f.desks.get(id).page.locator('li').allTextContents();
const click=(c,a)=>call(c,'req',c.id,'click',a);
async function color(c){
 const b=await c.page.locator('img').boundingBox(),buf=await c.page.screenshot({clip:{x:b.x+307,y:b.y+156,width:1,height:1}});
 const chunks=[];for(let i=8;i+12<=buf.length;){const len=buf.readUInt32BE(i);if(buf.toString('ascii',i+4,i+8)==='IDAT')chunks.push(buf.subarray(i+8,i+8+len));i+=len+12}
 return [...inflateSync(Buffer.concat(chunks)).subarray(1,4)];
}
async function until(test){for(let i=0;i<100;i++){if(await test())return;await sleep(20)}throw Error('condition timeout')}
async function applyWorld(w,j){for(const {command} of j.entries){
 if(command.action!=='spawn' ||command.target!=='dispatch-marker')throw Error('unexpected world command');
 await w.mutate('spawn marker',()=>w.commands.spawn('cup',{id:command.target,position:[0,1,0]}));w.simulation.step();
}}
let result;
try{
 const [a,b,h,o]=await Promise.all([f.client('west'),f.client('east'),f.client('west','operator'),f.client('west','observer')]);
 const [west,east]=['west','east'].map(id=>f.desks.get(id));const mark=[];
 for(const c of [a,b]){mark.push(await color(c));assert.equal((await call(c,'lease','claim')).code,200)}
 const concurrent=await Promise.all([call(a,'act',west.solution),call(b,'act',east.solution)]);
 check('two independent source DOM business receipts',concurrent.every(r=>r.state==='confirmed')&&(await read('west')).length===1&&(await read('east')).length===1);
 const updated=await Promise.all([color(a),color(b)]);
 check('both viewer compositor pixels independently changed red to green',mark.every(c=>c[0]>c[1]*2)&&updated.every(c=>c[1]>c[0]*2));
 check('foreign frame rejected with empty image', (await call(a,'req','east','frame')).code===403);
 check('foreign input denied', (await call(a,'req','east','click',await call(a,'command',0))).code===403);
 check('observer sees assigned frame but cannot claim',(await call(o,'frame')).view===1&&(await call(o,'lease','claim')).code===403);
 check('observer cannot input',(await click(o,{...await call(a,'command',0),seq:2})).code===409);
 check('operator cannot grab with ordinary claim',(await call(h,'lease','claim')).code===409);
 check('wrong impersonation mode denied',(await call(a,'lease','takeover')).code===403);
 const old=await call(a,'command',0);
 // Automated browser operator uses the view's real controls. It is not a manual human session.
 await h.page.locator('#takeover').click();await h.page.waitForFunction(()=>client.where().epoch>0);
 check('exclusive operator takeover rejects old writer',(await click(a,old)).code===409);
 const pre=await read('west');await h.page.locator('img').click({position:{x:80,y:104}});
 await h.page.waitForFunction(()=>document.querySelector('output').value.includes('confirmed'));
 check('operator mouse click reaches assigned source', (await read('west')).length===pre.length+1);
 await h.page.locator('#release').click();await h.page.waitForFunction(()=>document.querySelector('output').value.includes('epoch'));
 await call(a,'lease','claim');
 // Deterministic boundary: a command accepted, before the provider is called.
 const latch=Promise.withResolvers(),resume=Promise.withResolvers();f.ctrl.beforeDispatch=async()=>{latch.resolve();await resume.promise};
 const queued=click(a,await call(a,'command',0));await latch.promise;
 const deniedBusy=await click(a,await call(a,'command',1));assert.equal(deniedBusy.code,409);
 await call(h,'lease','takeover');resume.resolve();check('takeover cancels pre-dispatch action',(await queued).code===409&&(await read('west')).length===2);
 f.ctrl.beforeDispatch=null;await call(h,'lease','release');await call(a,'lease','claim');
 // Presence uses a real SSE socket. Closing it makes the old link unusable immediately on close processing.
 const link=(await call(a,'where')).link,stale=await call(a,'command',0);
 await call(a,'disconnect');await until(()=>!f.ctrl.links.has(a.r.identity));await call(a,'connect');await call(a,'frame');
 check('reconnect old presence cannot read',(await call(a,'req',a.id,'frame',null,{'X-Link':link})).code===409);
 check('reconnect requires new writer lease',(await click(a,stale)).code===409);await call(a,'lease','claim');
 // Cancellation is explicit and only permitted before an authorized provider call.
 const paused=Promise.withResolvers(),go=Promise.withResolvers();f.ctrl.beforeDispatch=async()=>{paused.resolve();await go.promise};
 const can=await call(a,'command',0),op=click(a,can);await paused.promise;const oldCount=(await read('west')).length;
 assert.equal((await call(a,'req',a.id,'cancel',{op:can.op})).state,'cancelling');go.resolve();
 check('explicit cancellation while pending prevents any DOM event',(await op).code===409&&(await read('west')).length===oldCount);
 f.ctrl.beforeDispatch=null;await call(a,'lease','release');await call(a,'lease','claim');
 const once=await call(a,'command',0);assert.equal((await click(a,once)).state,'confirmed');const nc=(await read('west')).length;
 check('duplicate operation id returns same receipt without dispatch',(await click(a,once)).duplicate&&(await read('west')).length===nc);
 check('same id with changed payload rejected',(await click(a,{...once,choice:1})).code===409);
 west.view++;check('old displayed viewport after real epoch change not writable',(await click(a,{...once,op:randomUUID(),seq:2})).code===409);await call(a,'frame');
 check('sequence gap not writable',(await click(a,{...once,op:randomUUID(),seq:4,view:west.view})).code===409);
 west.blocked=true;
 check('world occlusion denies read and input',(await call(a,'frame')).code===403&&(await click(a,once)).code===403);
 west.blocked=false;await call(a,'frame');
 // Drop the TCP response after verified external commit. Correct recovery uses the same op, not a new click.
 const lost=await call(a,'command',1);f.fault.drop=true;
 const resp=await click(a,lost).catch(()=>({lost:true}));
 check('lost reply after real DOM commit',resp.lost&&(await read('west')).length===nc+1);
 check('retry reconciles same receipt, no new DOM effect',(await click(a,lost)).duplicate&&(await read('west')).length===nc+1);
 // After dispatch, takeover cannot race an unresolved provider. Unknown quarantines the desk.
 const sent=Promise.withResolvers(),release=Promise.withResolvers();
 f.ctrl.afterDispatch=async()=>{sent.resolve();await release.promise;throw Error('provider unavailable')};
 const uncertain=await call(a,'command',0),unknown=click(a,uncertain);await sent.promise;
 check('already-issued operation cannot be cancelled',(await call(a,'req',a.id,'cancel',{op:uncertain.op})).code===409);
 check('takeover refused during issued operation',(await call(h,'lease','takeover')).code===409);
 release.resolve();assert.equal((await unknown).code,500);f.ctrl.afterDispatch=null;
 check('unknown result quarantines subsequent input',(await click(a,uncertain)).state==='unknown'&&(await click(a,await call(a,'command',1))).code===409&&(await read('west')).length===nc+2);
 await call(a,'disconnect');await until(()=>!f.ctrl.links.has(a.r.identity));await call(a,'connect');
 check('reconnected writer cannot resubmit a quarantined operation',(await call(a,'lease','claim')).code===409&&(await click(a,uncertain)).code===409);
 check('no human takeover of quarantine without reconciliation',(await call(h,'lease','takeover')).code===409);
 // Different world session with same actor name is not a credential for this workspace.
 const atFrame=Promise.withResolvers(),publish=Promise.withResolvers();
 f.ctrl.beforePublish=async()=>{atFrame.resolve();await publish.promise};
 const inFlightFrame=call(o,'frame');await atFrame.promise;
 f.roles.revoke(f.owner,o.g.grantId);publish.resolve();check('pending PNG withheld when grant revoked before publish',(await inFlightFrame).code===401);f.ctrl.beforePublish=null;
 check('viewer clears cached preview after read denial',await o.page.locator('img').evaluate(img=>!img.hasAttribute('src')));
 const foreign=f.bridge.registerAuto(randomUUID(),'other','other-runtime');
 const {g}=await f.grant('west','actor',a.r.actorId,foreign.worldSessionId);
 const wrong=await fetch(f.url+'/desk/west/frame',{headers:{Cookie:'role='+g.token,'x-link':link}});
 check('same actor name from different world rejected',wrong.status===403);
 // Independent east stays operational while west is quarantined.
 await call(b,'act',1);check('unaffected east continued',(await read('east')).length===2);
 const beforeMail=await Promise.all([read('west'),read('east')]);
 const w=f.world,saved=w.simulation.snapshot();w.journal.recordCommand(0,{action:'spawn',target:'dispatch-marker'});
 const exported=w.journal.export();await applyWorld(w,ReplayJournal.fromExport(exported));assert.ok(w.store.has('dispatch-marker'));
 await w.history.undo();assert.ok(!w.store.has('dispatch-marker'));await w.history.redo();assert.ok(w.store.has('dispatch-marker'));
 await w.simulation.restore(saved);assert.ok(!w.store.has('dispatch-marker'));await applyWorld(w,ReplayJournal.fromExport(exported));assert.ok(w.store.has('dispatch-marker'));
 check('actual world undo redo restore and replay leave external business logs unchanged',JSON.stringify(await Promise.all([read('west'),read('east')]))===JSON.stringify(beforeMail));
 const snapshotText=JSON.stringify([saved,w.snapshot(),exported]);
 check('world data excludes credentials leases and external action ids',[a.g.token,b.g.token,h.g.token,a.r.identity,once.op,lost.op,link].every(secret=>!snapshotText.includes(secret)));
 const barrier=Promise.withResolvers(),renew=Promise.withResolvers();f.ctrl.beforeDispatch=async()=>{barrier.resolve();await renew.promise};
 const stopped=click(b,await call(b,'command',0));await barrier.promise;
 assert.equal(f.roles.revoke(f.owner,b.g.grantId).revoked,true);renew.resolve();
 check('real role revocation cancels provider dispatch',(await stopped).code===401&&(await read('east')).length===2);
 check('revoked role cannot fetch PNG',(await call(b,'frame')).code===401);
 f.ctrl.beforeDispatch=null;
 f.bridge.updateWorld(f.session.worldSessionId,f.session.studioToken,'other','runtime-2');
 f.bridge.updateWorld(f.session.worldSessionId,f.session.studioToken,'dispatch-room','runtime-1');
 check('switch away and back invalidates old grant',(await call(a,'frame')).code===401);
 const fresh=await f.client('east');await call(fresh,'lease','claim');await call(fresh,'act',0);
 const issued=Promise.withResolvers(),finish=Promise.withResolvers();f.ctrl.afterDispatch=async()=>{issued.resolve();await finish.promise};
 const nEast=(await read('east')).length,latest=click(fresh,await call(fresh,'command',1));await issued.promise;
 f.roles.revoke(f.owner,fresh.g.grantId);finish.resolve();
 check('revocation after issued effect withholds its response but cannot undo it',(await latest).code===401&&(await read('east')).length===nEast+1);
 f.ctrl.afterDispatch=null;
 const replacement=await f.client('east');f.reconnect();check('replacing session invalidates fresh grant',(await call(replacement,'frame')).code===401);
 result={checks,viewerInitial:mark,viewerAfter:updated,journalEntries:exported.entries.length,
  countsBeforeWorldHistory:beforeMail.map(log=>log.length),receipts:[...f.ctrl.receipts.values()].reduce((o,v)=>(o[v.state]=(o[v.state]||0)+1,o),{}),
  scope:'trusted local fixture; automated operator; live.mjs independently exercises role decisions. No production actor MCP extension.'};
}finally{const cleanup=await f.close();if(result){assert.deepEqual(cleanup,{contexts:0,sockets:0,listening:false});console.log(JSON.stringify({...result,cleanup},null,2))}}
