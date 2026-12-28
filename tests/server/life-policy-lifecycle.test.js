import {it,expect} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';

const A='life_resident_a',B='life_resident_b';
const deferred=()=>{
  let resolve,reject;const promise=new Promise((r,j)=>{resolve=r;reject=j;});
  return {promise,resolve,reject};
};
async function bounded(promise,ms=5000){
  let timer;
  try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('TEST_DEADLINE')),ms);})]);}
  finally{clearTimeout(timer);}
}
async function until(read,predicate,ms=5000){
  const end=performance.now()+ms;
  for(;;){
    const value=read();if(predicate(value))return value;
    if(performance.now()>=end)throw Error('TEST_DEADLINE');
    await delay(10);
  }
}
async function fixture(run){
  const directory=await mkdtemp(join(tmpdir(),'life-policy-lifecycle-')),principal={},reader={};
  let minute=0;
  const open=(policy,serve,extra={})=>withResidentShiftHost({directory,principal,worldId:'policy-town',ownerId:'owner',
    grants:new Map([[reader,B]]),now:()=>1700000000000+minute*60000,pollMs:extra.pollMs??999999,
    autonomy:{policy,policyTimeoutMs:extra.timeoutMs??30000}},serve);
  try{await run({principal,reader,open,at:m=>{minute=m;}});}
  finally{await rm(directory,{recursive:true,force:true});}
}
const choice=view=>({actionId:view.actions.includes('wait')?'wait':view.actions[0]});
const last=h=>h.autonomy.history.at(-1);

it.each(['timer','manual'])('services an actual due physical obligation via %s while a noncooperative policy never settles',mode=>fixture(async f=>{
  const started=deferred(),old=deferred();let calls=0,requestSignal;
  const policy=(_,signal)=>{calls++;requestSignal=signal;started.resolve();return old.promise;};
  let pending,receipt;
  await bounded(f.open(policy,async host=>{
    const p=f.principal,start=host.observe(p);
    await host.schedule(p,{epoch:start.epoch,expectedRevision:start.revision,id:'due-home-break',residentId:B,dueMinute:1,activity:'break'});
    pending=host.wake(p);await bounded(started.promise);
    f.at(1);
    // Independently prove each path while the original provider remains
    // unresolved; no timeout/pause/release is needed for this duty.
    if(mode==='manual')await bounded(host.wake(p));
    const completed=await until(()=>host.observe(p),s=>s.receipts.some(r=>r.status==='verified'));
    receipt=completed.receipts[0];
    expect(completed.gameMinute).toBe(1);
    expect(completed.autonomy.calls).toBe(1);expect(calls).toBe(1);
    expect(receipt).toMatchObject({id:'due-home-break',residentId:B,status:'verified',jobId:expect.stringMatching(/^job_/),steps:expect.any(Number)});
    expect(receipt.steps).toBeGreaterThan(0);expect(completed.positions[B]).toEqual(receipt.position);
    expect(completed.autonomy.history.every(e=>e.minute>=1&&e.source!=='model')).toBe(true);
    expect(requestSignal.aborted).toBe(true);await bounded(pending);
    await host.pause(p,{epoch:start.epoch,paused:true});
    await host.wake(p);expect(host.observe(p).receipts).toEqual([receipt]);
  },{pollMs:mode==='timer'?20:999999,timeoutMs:60000}),15000);
  // A trusted restart retains the physical receipt. The original callback
  // is still unresolved and cannot block the next host's physical clock.
  await f.open(policy,async host=>{
    const state=host.observe(f.principal);
    expect(state.receipts).toEqual([receipt]);expect(state.autonomy.paused).toBe(true);
    expect(state.autonomy.calls).toBe(1);await host.wake(f.principal);
    expect(host.observe(f.principal).receipts).toEqual([receipt]);
  });
  expect(calls).toBe(1);old.resolve({actionId:'creation_studio'});await delay(0);
  console.log('life-policy-due-proof',JSON.stringify({mode,receipt,calls,aborted:requestSignal.aborted}));
}),30000);

it('times out into a fresh fallback, retains the actual transport slot, and consumes late rejection before recovery',()=>fixture(async f=>{
  const first=deferred();let calls=0,active=0,maxActive=0,signal1;
  const policy=(view,signal)=>{
    calls++;active++;maxActive=Math.max(maxActive,active);
    if(calls===1){signal1=signal;return first.promise.finally(()=>{active--;});}
    active--;return choice(view);
  };
  const unhandled=[];const listen=error=>unhandled.push(error);process.on('unhandledRejection',listen);
  try{
    await f.open(policy,async host=>{
      const p=f.principal;await bounded(host.wake(p));
      let state=host.observe(p);
      expect(last(state)).toMatchObject({minute:0,source:'fallback'});
      expect(state.autonomy.calls).toBe(1);expect(signal1.aborted).toBe(true);
      expect(active).toBe(1);
      for(let i=0;i<2;i++){
        f.at(state.autonomy.next);await bounded(host.wake(p));state=host.observe(p);
        expect(last(state).source).toBe('fallback');expect(state.autonomy.calls).toBe(1);
        expect(calls).toBe(1);
      }
      expect(maxActive).toBe(1);
      expect(state.autonomy.ledger.filter(row=>row.kind==='wage')).toHaveLength(1);
      expect(state.autonomy.ledger.filter(row=>row.kind==='purchase')).toHaveLength(1);
      expect(state.autonomy.lampInstalled).toBe(true);
      const before=host.observe(p);first.reject(new Error('late provider rejection'));await delay(10);
      expect(unhandled).toEqual([]);expect(active).toBe(0);
      expect(host.observe(p).autonomy.history).toEqual(before.autonomy.history);
      f.at(before.autonomy.next);await bounded(host.wake(p));state=host.observe(p);
      expect(last(state)).toMatchObject({source:'model',status:'verified'});
      expect(state.autonomy.calls).toBe(2);expect(calls).toBe(2);expect(maxActive).toBe(1);
      console.log('life-policy-timeout-proof',JSON.stringify({calls,maxActive,history:state.autonomy.history}));
    },{timeoutMs:40});
  }finally{process.off('unhandledRejection',listen);}
}),30000);

it('pause and close discard noncooperative pending decisions; reopening cannot bypass the callback slot',()=>fixture(async f=>{
  const started=deferred(),old=deferred();let calls=0,signal,positions,pending;
  const policy=(view,s)=>{
    calls++;if(calls===1){signal=s;started.resolve();return old.promise;}return choice(view);
  };
  await bounded(f.open(policy,async host=>{
    const p=f.principal,state=host.observe(p);positions=state.positions;
    pending=host.wake(p);await bounded(started.promise);
    await host.pause(p,{epoch:state.epoch,paused:true});await bounded(pending,1000);
    expect(host.observe(p).autonomy).toMatchObject({paused:true,calls:1,history:[]});
    expect(host.observe(p).positions).toEqual(positions);expect(signal.aborted).toBe(true);
  },{timeoutMs:60000}),10000);
  await f.open(policy,async host=>{
    const p=f.principal,state=host.observe(p);
    expect(state.autonomy).toMatchObject({paused:true,calls:1,history:[]});
    await host.pause(p,{epoch:state.epoch,paused:false});await bounded(host.wake(p));
    const local=host.observe(p);
    expect(last(local).source).toBe('fallback');expect(local.autonomy.calls).toBe(1);expect(calls).toBe(1);
    old.resolve({actionId:'creation_studio'});await delay(10);
    expect(host.observe(p).autonomy.history).toEqual(local.autonomy.history);
    f.at(local.autonomy.next);await bounded(host.wake(p));
    expect(last(host.observe(p))).toMatchObject({source:'model',status:'verified'});expect(calls).toBe(2);
  });

  // Use a different actual callback and close with a live, unpaused request.
  const launch=deferred(),late=deferred();let closeSignal,closePending,beforeClose;
  const closingPolicy=(_,s)=>{closeSignal=s;launch.resolve();return late.promise;};
  await bounded(f.open(closingPolicy,async host=>{
    beforeClose=host.observe(f.principal);f.at(beforeClose.autonomy.next);
    closePending=host.wake(f.principal);await bounded(launch.promise);
    // End the actual host without pause or waiting for the callback.
  },{timeoutMs:60000}),10000);
  await bounded(closePending,1000);expect(closeSignal.aborted).toBe(true);
  await f.open(closingPolicy,async host=>{
    const state=host.observe(f.principal);
    expect(state.autonomy.history).toEqual(beforeClose.autonomy.history);
    expect(state.positions).toEqual(beforeClose.positions);
    expect(state.autonomy.calls).toBe(beforeClose.autonomy.calls+1);
    late.resolve({actionId:'creation_studio'});await delay(10);
    expect(host.observe(f.principal).autonomy.history).toEqual(beforeClose.autonomy.history);
  });
}),30000);

it('reserves an exact daily model budget before dispatch, even for discarded requests, then restarts at the next day',()=>fixture(async f=>{
  let calls=0,started=deferred(),mode='cancel';
  const policy=(view,signal)=>{
    calls++;started.resolve();
    if(mode==='valid')return choice(view);
    return new Promise(resolve=>signal.addEventListener('abort',()=>resolve(choice(view)),{once:true}));
  };
  await f.open(policy,async host=>{
    const p=f.principal,epoch=host.observe(p).epoch;
    for(let i=1;i<=24;i++){
      started=deferred();const work=host.wake(p);await bounded(started.promise);
      expect(host.observe(p).autonomy.calls).toBe(i);
      await host.pause(p,{epoch,paused:true});await bounded(work);
      expect(host.observe(p).autonomy.history).toEqual([]);
      await host.pause(p,{epoch,paused:false});
    }
    expect(calls).toBe(24);
    await bounded(host.wake(p));
    expect(last(host.observe(p)).source).toBe('rule');expect(host.observe(p).autonomy.calls).toBe(24);
    expect(calls).toBe(24);
  });
  await f.open(policy,async host=>{
    const p=f.principal,state=host.observe(p);
    expect(state.autonomy.calls).toBe(24);f.at(state.autonomy.next);
    await bounded(host.wake(p));expect(last(host.observe(p)).source).toBe('rule');expect(calls).toBe(24);
    mode='valid';f.at(1440);await bounded(host.wake(p));
    const day=host.observe(p);expect(day.autonomy.day).toBe(1);expect(day.autonomy.calls).toBe(1);
    expect(last(day)).toMatchObject({minute:1440,source:'model',status:'verified'});expect(calls).toBe(25);
    console.log('life-policy-quota-proof',JSON.stringify({calls,day:day.autonomy.day,dayCalls:day.autonomy.calls}));
  });
}),30000);

it('allows a healthy delayed model response during ordinary clock polling and an actual physical choice',()=>fixture(async f=>{
  let calls=0;
  const policy=async view=>{calls++;await delay(60);return {actionId:view.actions.includes('creation_studio')?'creation_studio':'wait'};};
  await f.open(policy,async host=>{
    const p=f.principal,before=host.observe(p);
    await host.wake(p);
    const fresh=await until(()=>host.observe(p),state=>state.autonomy.history.length>0);
    expect(last(fresh)).toMatchObject({minute:0,action:'creation_studio',source:'model',status:'verified'});
    expect(fresh.positions[A]).not.toEqual(before.positions[A]);
    expect(fresh.autonomy.calls).toBe(1);expect(calls).toBe(1);
    expect(fresh.gameMinute).toBe(0);
    console.log('life-policy-healthy-proof',JSON.stringify({calls,from:before.positions[A],at:fresh.positions[A],receipt:last(fresh)}));
  },{pollMs:10,timeoutMs:2000});
  await expect(f.open(policy,()=>{}, {timeoutMs:0})).rejects.toThrow('LIFE_SHIFT_CONFIG');
}),20000);
it('discards a calendar-revision-stale response even without an intervening physical edit',()=>fixture(async f=>{
  const started=deferred(),reply=deferred();let calls=0,signal1;
  const policy=(view,signal)=>{
    if(++calls===1){signal1=signal;started.resolve();return reply.promise;}
    return choice(view);
  };
  await f.open(policy,async host=>{
    const p=f.principal,before=host.observe(p),work=host.wake(p);
    await bounded(started.promise);
    const reserved=host.observe(p);
    expect(reserved.autonomy.calls).toBe(1);
    await host.schedule(p,{epoch:reserved.epoch,expectedRevision:reserved.revision,id:'future-shift',residentId:B,dueMinute:5});
    await bounded(work,1000);
    const stale=host.observe(p);
    expect(stale.revision).toBe(reserved.revision+1);expect(stale.positions).toEqual(before.positions);
    expect(stale.autonomy.history).toEqual([]);expect(signal1.aborted).toBe(true);
    reply.resolve({actionId:'creation_studio'});await delay(10);
    expect(host.observe(p).autonomy.history).toEqual([]);
    await bounded(host.wake(p));
    const current=host.observe(p);
    expect(last(current)).toMatchObject({minute:0,source:'model',status:'verified'});
    expect(current.autonomy.calls).toBe(2);expect(calls).toBe(2);
  },{timeoutMs:60000});
}),15000);