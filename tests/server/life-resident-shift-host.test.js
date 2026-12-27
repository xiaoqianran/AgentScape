import {it,expect} from 'vitest';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';

it('runs a real scheduled studio shift only in a live authoritative district and never replays uncertain work',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'life-shifts-'));
  const O=randomUUID(),A=randomUUID(),B=randomUUID(),workers=new Set();
  const a='life_resident_a',b='life_resident_b';
  async function launch(now,poll=1000000){
    const file=fileURLToPath(new URL('../fixtures/life-resident-shift-host.mjs',import.meta.url));
    const child=fork(file,[directory,String(now),String(poll)],{execArgv:[],env:{...process.env,SHIFT_OWNER:O,SHIFT_A:A,SHIFT_B:B},stdio:['ignore','ignore','inherit','ipc']});
    workers.add(child);
    const died=once(child,'exit').then(([code])=>{workers.delete(child);return code;});
    const first=await Promise.race([once(child,'message').then(([m])=>m),died.then(code=>({error:'host exit '+code}))]);
    if(first.error){await died;throw Error(first.error);}
    const call=async(op,auth=O,body)=>{
      const res=await fetch('http://127.0.0.1:'+first.port+'/'+op,{method:op==='observe'?'GET':'POST',headers:{authorization:auth},body:body===undefined?undefined:JSON.stringify(body)});
      return res.json();
    };
    return {call,died,child,stop:async()=>{child.send('stop');await died;}};
  }
  try{
    const first=await launch(1000),initial=await first.call('observe');
    await expect(launch(1000)).rejects.toThrow('WORLD_REPOSITORY_BUSY');
    const req={epoch:initial.epoch,expectedRevision:initial.revision,id:'shift-A',residentId:a,dueMinute:2};
    expect(await first.call('schedule',A,req)).toEqual({error:'LIFE_SHIFT_FORBIDDEN'});
    const results=await Promise.all([first.call('schedule',O,req),first.call('schedule',O,{...req,id:'shift-B',residentId:b})]);
    expect(results.filter(r=>r.error==='LIFE_CLOCK_VERSION_CONFLICT')).toHaveLength(1);
    const scheduled=results.find(r=>r.id);
    const other=scheduled.residentId===a?b:a;
    const otherId=other===a?'shift-A':'shift-B';
    const q=await first.call('observe');
    expect((await first.call('schedule',O,{...req,residentId:other,id:otherId,dueMinute:5,expectedRevision:q.revision})).id).toBe(otherId);
    expect((await first.call('observe',A)).events.map(e=>e.residentId)).toEqual([a]);
    expect(Object.keys((await first.call('observe',B)).positions)).toEqual([b]);
    expect(await first.call('observe',randomUUID())).toEqual({error:'AUTH_REQUIRED'});
    expect((await first.call('wake')).receipts).toEqual([]);
    first.child.kill();await first.died;
    const next=await launch(121000,300);
    expect(await next.call('schedule',O,req)).toEqual({error:'LIFE_CLOCK_STALE_SESSION'});
    let committed=await next.call('observe');
    for(let i=0;i<300&&!committed.receipts.some(r=>r.status==='verified');i++){await wait(50);committed=await next.call('observe');}
    const row=committed.receipts[0];
    expect(row).toMatchObject({id:scheduled.id,status:'verified',residentId:scheduled.residentId});
    expect(row.steps).toBeGreaterThan(0);expect(row.jobId).toBeTruthy();
    expect(committed.positions[scheduled.residentId]).toEqual(row.position);
    expect((await next.call('observe',other===a?A:B)).receipts).toEqual([]);
    expect((await next.call('wake')).receipts).toEqual([row]);
    next.child.kill();await next.died;
    // A day elapsed with no process running: time is due on restore; no offline navigation.
    const interrupted=await launch(86401000),before=await interrupted.call('observe');
    expect(before.receipts).toEqual([row]);expect(before.positions).toEqual(committed.positions);
    expect(before.events.find(e=>e.id===otherId).status).toBe('awaiting-execution');
    interrupted.child.send('crash-when-started');
    const lost=interrupted.call('wake').catch(()=>{});expect(await interrupted.died).toBe(91);await lost;
    const final=await launch(86401000),recovered=await final.call('wake');
    expect(recovered.receipts).toEqual([row,{id:otherId,residentId:other,status:'unknown'}]);
    expect(recovered.positions).toEqual(committed.positions);
    expect((await final.call('wake')).receipts).toEqual(recovered.receipts);
    // Existing v1 shift + unknown receipts reopen unchanged before new activity types are admitted.
    const base={epoch:recovered.epoch,expectedRevision:recovered.revision,id:'break-a',residentId:a,dueMinute:recovered.gameMinute+1,activity:'break'};
    expect(await final.call('schedule',B,base)).toEqual({error:'LIFE_SHIFT_FORBIDDEN'});
    expect(await final.call('schedule',O,{...base,activity:'arbitrary'})).toEqual({error:'LIFE_SHIFT_BAD_ACTIVITY'});
    expect((await final.call('schedule',O,base)).id).toBe(base.id);
    expect((await final.call('schedule',O,{...base,activity:'meeting'})).error).toBe('LIFE_CLOCK_EVENT_CONFLICT');
    const scheduledBreak=await final.call('observe');
    expect(scheduledBreak.activity[a].homeBreaks).toEqual([]);
    expect((await final.call('schedule',O,{...base,id:'meet-ab',activity:'meeting',expectedRevision:scheduledBreak.revision})).id).toBe('meet-ab');
    await final.stop();
    const morning=await launch(172801000),due=await morning.call('observe');
    expect(due.positions).toEqual(recovered.positions);
    expect(due.activity[a].homeBreaks).toEqual([]);
    expect(due.activity[b].meetings).toEqual([]);
    const tookBreak=await morning.call('wake');
    expect(tookBreak.activity[a].homeBreaks).toEqual(['break-a']);
    expect(tookBreak.activity[b].homeBreaks).toEqual([]);
    expect(tookBreak.positions[a][0]).toBeCloseTo(-7.6,0);
    const met=await morning.call('wake');
    expect(met.activity[a].meetings).toEqual([{id:'meet-ab',peer:b}]);
    expect(met.activity[b].meetings).toEqual([{id:'meet-ab',peer:a}]);
    expect(met.receipts.at(-1)).toMatchObject({id:'meet-ab',status:'verified',peer:{residentId:b}});
    expect(met.positions[a][0]).toBeCloseTo(13.3,0);expect(met.positions[b][0]).toBeCloseTo(14.7,0);
    const seenA=await morning.call('observe',A),seenB=await morning.call('observe',B);
    expect(seenA.receipts.at(-1)).not.toHaveProperty('peer');
    expect(seenB.activity[b].meetings).toEqual([{id:'meet-ab',peer:a}]);
    expect(Object.keys(seenB.activity)).toEqual([b]);
    expect(seenB.receipts.some(r=>r.id==='break-a')).toBe(false);
    await morning.stop();
    const reopened=await launch(259201000),again=await reopened.call('wake');
    expect(again.receipts).toEqual(met.receipts);
    expect(again.positions).toEqual(met.positions);
    expect(again.activity).toEqual(met.activity);
    await reopened.stop();
    const [checkpoint]=(await readdir(directory)).filter(n=>/^life-resident-shifts-.*\.json$/u.test(n));
    await rm(join(directory,checkpoint));
    await expect(launch(86401000)).rejects.toThrow('LIFE_SHIFT_MISSING_CHECKPOINT');
  }finally{
    await Promise.all([...workers].map(async worker=>{const done=once(worker,'exit');worker.kill();await done;}));
    await rm(directory,{recursive:true,force:true});
  }
},180000);

it('cancels and drains a real navigation job when the trusted step budget is exhausted',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'life-shift-limit-'));
  const {withResidentShiftHost}=await import('../../apps/life/domain/residents/ShiftHost.mjs');
  const principal={},config={directory,worldId:'town',ownerId:'owner',principal,now:()=>1000,pollMs:1000000};
  let positions;
  try{
    await withResidentShiftHost({...config,maxSteps:1},async host=>{
      const v=host.observe(principal);positions=v.positions;
      await host.schedule(principal,{epoch:v.epoch,expectedRevision:v.revision,id:'bounded-shift',residentId:'life_resident_a',dueMinute:0});
      await expect(host.wake(principal)).rejects.toThrow('LIFE_SHIFT_STEP_LIMIT');
      expect(host.observe(principal).fault).toBe(true);
      expect(host.observe(principal).positions).toEqual(positions);
      await expect(host.wake(principal)).rejects.toThrow('LIFE_SHIFT_REOPEN_REQUIRED');
    }); // actual SceneFacade.close must succeed; SCENE_BUSY would fail this assertion
    await withResidentShiftHost(config,async host=>{
      await host.wake(principal);
      expect(host.observe(principal)).toMatchObject({positions,receipts:[{id:'bounded-shift',residentId:'life_resident_a',status:'unknown'}]});
    });
  }finally{await rm(directory,{recursive:true,force:true});}
},30000);

it('keeps player movement pending on hard budget exhaustion and refuses replay after reopen',async()=>{
  const {withResidentShiftHost}=await import('../../apps/life/domain/residents/ShiftHost.mjs');
  const directory=await mkdtemp(join(tmpdir(),'life-player-limit-'));
  const principal={},playerPrincipal={},config={directory,worldId:'town',ownerId:'owner',principal,playerPrincipal,now:()=>1000,pollMs:1000000};
  let request,positions;
  try{
    await withResidentShiftHost({...config,maxSteps:1},async host=>{
      const v=host.observe(playerPrincipal);positions=v.positions;
      request={id:randomUUID(),epoch:v.epoch,expectedVersion:0,place:'creation_studio'};
      expect(()=>host.walk(principal,request)).toThrow('LIFE_PLAYER_FORBIDDEN');
      await expect(host.walk(playerPrincipal,request)).rejects.toThrow('LIFE_SHIFT_STEP_LIMIT');
      expect(host.observe(playerPrincipal).positions).toEqual(positions);
    });
    await withResidentShiftHost(config,async host=>{
      const v=host.observe(playerPrincipal);
      expect(v.positions).toEqual(positions);expect(v.playerRequests).toEqual([{id:request.id,place:request.place,status:'unknown'}]);
      await expect(host.walk(playerPrincipal,request)).rejects.toThrow('LIFE_PLAYER_STALE_SESSION');
      expect(await host.walk(playerPrincipal,{...request,epoch:v.epoch})).toEqual(v.playerRequests[0]);
      expect(host.observe(playerPrincipal).positions).toEqual(positions);
    });
    const checkpoint=(await readdir(directory)).find(n=>/^life-resident-shifts-.*\.json$/u.test(n));
    await rm(join(directory,checkpoint));
    await expect(withResidentShiftHost(config,()=>{})).rejects.toThrow('LIFE_SHIFT_MISSING_CHECKPOINT');
  }finally{await rm(directory,{recursive:true,force:true});}
},30000);

it('rotates verified work at capacity without losing pending shifts or replaying a completed job',async()=>{
  const {withResidentShiftHost}=await import('../../apps/life/domain/residents/ShiftHost.mjs');
  const directory=await mkdtemp(join(tmpdir(),'life-shift-history-')),principal={};
  const open=serve=>withResidentShiftHost({directory,principal,worldId:'town',ownerId:'owner',now:()=>1000,pollMs:1000000},serve);
  const original={id:'first',residentId:'life_resident_a',dueMinute:0,expectedRevision:0};
  let key;
  try{
    await open(async host=>{
      const {epoch,worldKey}=host.observe(principal);
      key=worldKey;
      await host.schedule(principal,{...original,epoch});
      await host.wake(principal);
      expect(host.observe(principal).receipts[0].status).toBe('verified');
      for(let i=1;i<=256;i++)await host.schedule(principal,{...original,epoch,id:'future'+i,dueMinute:60,expectedRevision:i});
      expect(host.observe(principal).receipts).toHaveLength(0);
    });
    await open(async host=>{
      const before=host.observe(principal);
      expect(before.worldKey).toBe(key);
      expect(before.events).toHaveLength(256);
      expect(before.events.every(e=>e.status==='scheduled')).toBe(true);
      await host.schedule(principal,{...original,epoch:before.epoch});
      await host.wake(principal);
      expect(host.observe(principal)).toEqual(before);
    });
  }finally{await rm(directory,{recursive:true,force:true});}
},60000);
