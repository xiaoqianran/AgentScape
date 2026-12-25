import {expect,it} from 'vitest';
import {fork,execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {promisify} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
const fixture=fileURLToPath(new URL('../fixtures/persistent-home-host.mjs',import.meta.url));
const run=promisify(execFile);

it('finishes after the client exits, checkpoints physical state and never replays interrupted tasks',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'agentscape-resident-'));
  const key=randomUUID(),other=randomUUID(),children=new Set();
  async function start(wakeDelay,ownerId='alice'){
    const proc=fork(fixture,[directory,ownerId,String(wakeDelay)],{execArgv:[],silent:true,env:{...process.env,OWNER_KEY:key,OTHER_KEY:other}});
    children.add(proc);
    const exit=once(proc,'exit');let err='';
    proc.stderr.on('data',chunk=>{err=(err+chunk).slice(-1000);});proc.stdout.resume();
    const ready=once(proc,'message');
    const info=await Promise.race([ready.then(([m])=>m),exit.then(()=>{throw Error('Host quit before ready: '+err);})]);
    const stop=async kill=>{if(proc.exitCode===null && proc.signalCode===null){if(kill)proc.kill();else if(proc.connected)proc.send('stop');}await exit;children.delete(proc);};
    const url=(op,args={})=>'http://127.0.0.1:'+info.port+'/'+op+'?'+new URLSearchParams(args);
    return {...info,stop,url,async call(op,args={},token=key){
      return (await fetch(url(op,args),{method:op==='submit'?'POST':'GET',headers:{Authorization:token}})).json();
    }};
  }
  try{
    const h=await start(1800),v=await h.call('view');
    expect(v).toMatchObject({phase:'idle',version:0,door:{coordinate:0}});
    expect(await h.call('view',{},other)).toEqual({error:'HOME_HOST_FORBIDDEN'});
    const duplicate=await start(0);expect(duplicate.error).toBe('WORLD_REPOSITORY_BUSY');
    const q={id:'task-1',epoch:v.epoch,task:'open-cabinet',expectedVersion:'0'};
    expect(await h.call('submit',q,other)).toEqual({error:'HOME_HOST_FORBIDDEN'});
    // The only submitting client is a real short-lived Node process.
    const cmd="const r=await fetch(process.argv[1],{method:'POST',headers:{Authorization:process.env.OWNER_KEY}}); console.log(await r.text())";
    const {stdout}=await run(process.execPath,['--input-type=module','-e',cmd,h.url('submit',q)],{env:{...process.env,OWNER_KEY:key}});
    expect(JSON.parse(stdout)).toMatchObject({status:'accepted'});
    expect(await h.call('view')).toMatchObject({phase:'working',tick:v.tick,door:{coordinate:0}});
    expect(await h.call('receipt',{id:q.id},other)).toEqual({error:'HOME_HOST_FORBIDDEN'});
    let r;
    await expect.poll(async()=>{r=await h.call('receipt',{id:q.id});return r.status;},{timeout:20000}).toBe('verified');
    expect(r.steps).toBeGreaterThan(0);
    const after=await h.call('view');expect(after.door.coordinate).toBeCloseTo(-1.35,3);
    expect(after.door.error).toBeLessThan(after.door.tolerance);
    expect(await h.call('submit',q)).toEqual(r); // identical intent: just read back
    expect(await h.call('submit',{...q,task:'close-cabinet'})).toEqual({error:'HOME_HOST_REQUEST_CONFLICT'});
    await delay(120);expect((await h.call('view')).tick).toBe(after.tick);
    await h.stop();

    const fresh=await start(30000),v2=await fresh.call('view');
    expect(v2.epoch).not.toBe(v.epoch);expect(v2.door).toEqual(after.door);
    expect(await fresh.call('receipt',{id:q.id})).toEqual(r);
    expect(await fresh.call('submit',q)).toEqual({error:'HOME_HOST_STALE_SESSION'});
    expect(await fresh.call('submit',{...q,id:'new',epoch:v2.epoch})).toEqual({error:'HOME_HOST_VERSION_CONFLICT'});
    const interrupted={id:'task-2',epoch:v2.epoch,task:'close-cabinet',expectedVersion:'1'};
    expect(await fresh.call('submit',interrupted)).toMatchObject({status:'accepted'});
    await fresh.stop(true); // OS releases writer lock; no in-process cleanup or graceful drain
    const reopened=await start(0),v3=await reopened.call('view');
    expect(v3.door).toEqual(after.door);expect(v3.version).toBe(2);
    const unknown=await reopened.call('receipt',{id:'task-2'});
    expect(unknown.status).toBe('unknown');
    expect(await reopened.call('submit',{...interrupted,epoch:v3.epoch})).toEqual(unknown);
    expect(await reopened.call('view')).toEqual(v3);
    const resolved={...interrupted,epoch:v3.epoch,expectedVersion:'2',id:'task-3'};
    expect(await reopened.call('submit',resolved)).toMatchObject({status:'accepted'});
    await expect.poll(async()=>(await reopened.call('receipt',{id:resolved.id})).status,{timeout:20000}).toBe('verified');
    expect((await reopened.call('view')).door.coordinate).toBeCloseTo(0,2);
    const independent=await start(0,'bob');
    expect(await independent.call('view')).toMatchObject({version:0,door:{coordinate:0}});
    expect(await independent.call('receipt',{id:'task-1'})).toBeNull();
    await independent.stop();await reopened.stop();
  }finally{
    await Promise.all([...children].map(async p=>{
      if(p.exitCode===null&&p.signalCode===null){const exit=once(p,'exit');p.kill();await exit;}
    }));
    await rm(directory,{recursive:true,force:true});
  }
},60000);
