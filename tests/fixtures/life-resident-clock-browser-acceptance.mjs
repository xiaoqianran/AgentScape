// Real Chrome/Chromium, two Node hosts, socket transport, OS process termination,
// isolated temporary storage. Use: node tests/fixtures/life-resident-clock-browser-acceptance.mjs
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const directory=await mkdtemp(join(tmpdir(),'life-resident-actual-'));
const token=randomUUID(),other=randomUUID(),children=new Set();
const fixture=fileURLToPath(new URL('./life-resident-clock-host.mjs',import.meta.url));
let browser;
async function host(wall){
  const proc=fork(fixture,[directory,'owner',String(wall)],{execArgv:[],silent:true,env:{...process.env,OWNER_KEY:token,OTHER_KEY:other}});
  children.add(proc);let err='';proc.stderr.on('data',b=>{err=(err+b).slice(-2000);});proc.stdout.resume();
  const exit=once(proc,'exit');void exit.then(()=>children.delete(proc));
  const [info]=await Promise.race([once(proc,'message'),exit.then(()=>{throw Error(err||'host exit');})]);
  assert.ok(info.port,JSON.stringify(info));
  const url='http://127.0.0.1:'+info.port;
  return {proc,url,async stop(){proc.kill();await exit;children.delete(proc);},
    async clock(t){const ack=once(proc,'message');proc.send({clock:t});assert.deepEqual((await ack)[0],{clock:t});},
    async read(key=token){return (await fetch(url+'/observe',{headers:{Authorization:key}})).json();}};
}
async function until(fn){
  for(let i=0;i<100;i++){const result=await fn();if(result)return result;await delay(30);}
  throw Error('Deadline');
}
try{
  const h=await host(1000000);
  browser=await chromium.launch({channel:'chrome',headless:true});
  let ctx=await browser.newContext({extraHTTPHeaders:{Authorization:token}});
  let page=await ctx.newPage();
  await page.goto(h.url+'/observe');
  const before=JSON.parse(await page.locator('body').innerText());
  assert.equal(before.gameMinute,0);
  const schedule=await page.evaluate(async arg=>(await fetch('/schedule',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(arg),
  })).json(),{epoch:before.epoch,expectedRevision:before.revision,
    event:{id:'coffee',residentId:'ava',dueMinute:2,kind:'physical',label:'Prepare coffee for Ben'}});
  assert.equal(schedule.status,'scheduled');
  await browser.close();browser=undefined;
  // Advance the authoritative clock with no client or page remaining.
  await h.clock(1120000);
  const active=await until(async()=>{const v=await h.read();return v.events[0].status==='awaiting-execution'&&v;});
  assert.equal(active.gameMinute,2);
  assert.equal(active.revision,2);
  assert.deepEqual(await h.read(other),{error:'LIFE_CLOCK_FORBIDDEN'});
  // Kill the whole host, not just a viewer, then reopen 24h later.
  await h.stop();
  const fresh=await host(1120000+86400000);
  browser=await chromium.launch({channel:'chrome',headless:true});
  ctx=await browser.newContext({extraHTTPHeaders:{Authorization:token}});
  page=await ctx.newPage();await page.goto(fresh.url+'/observe');
  const after=JSON.parse(await page.locator('body').innerText());
  assert.equal(after.gameMinute,1442);
  assert.equal(after.revision,3);
  assert.notEqual(after.epoch,active.epoch);
  assert.deepEqual(after.events,active.events);
  const replay=await page.evaluate(async arg=>(await fetch('/schedule',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(arg),
  })).json(),{epoch:after.epoch,expectedRevision:0,event:{id:'coffee',residentId:'ava',dueMinute:2,kind:'physical',label:'Prepare coffee for Ben'}});
  assert.deepEqual(replay,after.events[0]);
  assert.equal((await fresh.read()).revision,3);
  console.log(JSON.stringify({browser:'Chrome',closedViewer:active,afterHostRestart:after,replay:replay.status}));
  await fresh.stop();
}finally{
  if(browser)await browser.close();
  for(const proc of children){const exit=once(proc,'exit');void exit.then(()=>children.delete(proc));proc.kill();await exit;}
  await rm(directory,{recursive:true,force:true});
}
