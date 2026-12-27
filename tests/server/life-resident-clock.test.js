import {expect,it} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {withResidentClock} from '../../apps/life/domain/residents/ResidentClock.mjs';

it('persists one bounded catch-up, rejects replays and never completes due obligations',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'life-resident-clock-'));
  const principal={},other={},config={directory,worldId:'town',ownerId:'owner',principal,msPerGameMinute:1000,pollMs:100000};
  let now=1000000,oldEpoch,request;
  try{
    await withResidentClock({...config,now:()=>now},async api=>{
      const initial=api.observe(principal);oldEpoch=initial.epoch;
      expect(initial.gameMinute).toBe(0);
      expect(()=>api.observe(other)).toThrow('LIFE_CLOCK_FORBIDDEN');
      const routine={id:'rehearsal',residentId:'ava',dueMinute:8,kind:'routine',label:'Rehearsal'};
      request={epoch:oldEpoch,expectedRevision:0,event:routine};
      expect(await api.schedule(principal,request)).toMatchObject({status:'scheduled'});
      expect(await api.schedule(principal,request)).toMatchObject({status:'scheduled'});
      expect(api.observe(principal).revision).toBe(1);
      const order={id:'coffee',residentId:'ben',dueMinute:12,kind:'physical',label:'Prepare coffee'};
      await expect(api.schedule(principal,{...request,event:order})).rejects.toThrow('LIFE_CLOCK_VERSION_CONFLICT');
      await api.schedule(principal,{...request,expectedRevision:1,event:order});
      await expect(api.schedule(principal,{...request,event:{...routine,label:'Changed'}})).rejects.toThrow('LIFE_CLOCK_EVENT_CONFLICT');
      expect(()=>api.schedule(other,request)).toThrow('LIFE_CLOCK_FORBIDDEN');
      await expect(withResidentClock({...config,now:()=>now},()=>{})).rejects.toThrow('WORLD_REPOSITORY_BUSY');
      now+=7500;
      expect((await api.tick(principal)).gameMinute).toBe(7);
      now-=3000;expect((await api.tick(principal)).gameMinute).toBe(7);
    });
    now=1000000+86400500;
    await withResidentClock({...config,now:()=>now},async api=>{
      const reopened=api.observe(principal);
      expect(reopened).toMatchObject({gameMinute:86400,revision:4,events:[
        {id:'rehearsal',status:'due'},{id:'coffee',status:'awaiting-execution'},
      ]});
      expect(reopened.epoch).not.toBe(oldEpoch);
      expect(()=>api.schedule(principal,request)).toThrow('LIFE_CLOCK_STALE_SESSION');
      expect(await api.schedule(principal,{...request,epoch:reopened.epoch})).toMatchObject({status:'due'});
      expect(await api.tick(principal)).toMatchObject({revision:4});
      now+=500;expect((await api.tick(principal)).gameMinute).toBe(86401);
    });
    await withResidentClock({...config,ownerId:'other-owner',now:()=>now},api=>{
      expect(api.observe(principal)).toMatchObject({gameMinute:0,events:[]});
    });
    await expect(withResidentClock({...config,msPerGameMinute:60000,now:()=>now},()=>{})).rejects.toThrow('LIFE_CLOCK_BAD_CHECKPOINT');
  }finally{await rm(directory,{recursive:true,force:true});}
});

it('serializes concurrent writes and retains no forged completion field',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'life-resident-clock-'));
  try{
    const principal={};await withResidentClock({directory,worldId:'town',ownerId:'owner',principal,now:()=>0},async api=>{
      const {epoch}=api.observe(principal);
      const e={id:'one',residentId:'ava',dueMinute:0,kind:'physical',label:'Deliver pottery'};
      const q={epoch,expectedRevision:0,event:e};
      expect(()=>api.schedule(principal,{...q,event:{...e,status:'verified'}})).toThrow('LIFE_CLOCK_BAD_EVENT');
      const r=await Promise.allSettled([api.schedule(principal,q),api.schedule(principal,{...q,event:{...e,id:'two'}})]);
      expect(r.map(x=>x.status)).toEqual(['fulfilled','rejected']);
      expect(r[1].reason.code).toBe('LIFE_CLOCK_VERSION_CONFLICT');
      expect(api.observe(principal)).toMatchObject({revision:1,events:[{id:'one',status:'awaiting-execution'}]});
    });
  }finally{await rm(directory,{recursive:true,force:true});}
});

it('handles a full bounded calendar in one revision after an offline year',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'life-resident-capacity-'));
  try{
    const principal={};let now=0;
    await withResidentClock({directory,worldId:'town',ownerId:'owner',principal,now:()=>now},async api=>{
      const {epoch}=api.observe(principal);
      for(let i=0;i<256;i++)await api.schedule(principal,{epoch,expectedRevision:i,
        event:{id:'task-'+i,residentId:'ava',dueMinute:i+1,kind:i%2?'physical':'routine',label:'Scheduled obligation'}});
      await expect(api.schedule(principal,{epoch,expectedRevision:256,
        event:{id:'overflow',residentId:'ava',dueMinute:1,kind:'routine',label:'Overflow'}})).rejects.toThrow('LIFE_CLOCK_EVENT_CAPACITY');
      now=365*24*60*60000;
      const after=await api.tick(principal);
      expect(after.gameMinute).toBe(525600);
      expect(after.revision).toBe(257);
      expect(after.events.filter(e=>e.status==='due')).toHaveLength(128);
      expect(after.events.filter(e=>e.status==='awaiting-execution')).toHaveLength(128);
      expect((await api.tick(principal)).revision).toBe(257);
    });
  }finally{await rm(directory,{recursive:true,force:true});}
});

it('archives only verified physical obligations and preserves retry identity across a restart',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'life-history-')),principal={};
  const config={directory,principal,worldId:'town',ownerId:'owner',now:()=>1000,pollMs:0,
    verifiedReceipt:e=>({id:e.id,residentId:e.residentId,status:e.id==='job0'?'verified':'unknown'})};
  const event=i=>({id:'job'+i,kind:'physical',label:'Shift',dueMinute:0,residentId:'ava'});
  try{
    await withResidentClock(config,async api=>{
      const {epoch}=api.observe(principal);
      for(let i=0;i<257;i++)await api.schedule(principal,{epoch,expectedRevision:i,event:event(i)});
      expect(api.observe(principal).events.map(e=>e.id)).toEqual(Array.from({length:256},(_,i)=>'job'+(i+1)));
    });
    await withResidentClock(config,async api=>{
      const before=api.observe(principal),epoch=before.epoch;
      expect(await api.schedule(principal,{epoch,expectedRevision:0,event:event(0)})).toMatchObject(event(0));
      await expect(api.schedule(principal,{epoch,expectedRevision:257,event:{...event(0),label:'Changed'}})).rejects.toThrow('LIFE_CLOCK_EVENT_CONFLICT');
      await expect(api.schedule(principal,{epoch,expectedRevision:257,event:event(257)})).rejects.toThrow('LIFE_CLOCK_EVENT_CAPACITY');
      expect(api.observe(principal)).toEqual(before);
    });
    await rm(join(directory,'shift-history'),{recursive:true});
    await expect(withResidentClock(config,async()=>{})).rejects.toThrow('LIFE_CLOCK_BAD_CHECKPOINT');
  }finally{await rm(directory,{recursive:true,force:true});}
},60000);
