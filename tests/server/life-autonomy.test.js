import {it,expect} from 'vitest';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

async function fixture(run){
  const directory=await mkdtemp(join(tmpdir(),'life-auto-')),principal={},playerPrincipal={},b={};
  let time=Date.now();
  const open=(policy,serve)=>withResidentShiftHost({directory,principal,playerPrincipal,worldId:'town',ownerId:'owner',
    grants:new Map([[b,'life_resident_b']]),now:()=>time,pollMs:999999,autonomy:{policy}},serve);
  try{await run(open,principal,playerPrincipal,b,()=>{time+=3600000;});}
  finally{await rm(directory,{recursive:true,force:true});}
}

it('runs a day, rests, isolates B and restores paused state',()=>fixture(async(open,p,player,b,hour)=>{
  let saved;
  await open(null,async h=>{
    const start=h.observe(p);
    for(let i=0;i<24;i++){await h.wake(p);hour();}
    expect(h.observe(b).autonomy).toBeUndefined();
    expect(h.observe(p).positions.life_resident_b).toEqual(start.positions.life_resident_b);
    expect(h.observe(p).autonomy.history.some(e=>e.action==='rest')).toBe(true);
    expect(()=>h.pause(player,{epoch:start.epoch,paused:true})).toThrow();
    await h.pause(p,{epoch:start.epoch,paused:true});
    saved=h.observe(p).autonomy;
  });
  await open(null,async h=>{
    await h.wake(p);
    expect(h.observe(p).autonomy).toEqual(saved);
    await h.pause(p,{epoch:h.observe(p).epoch,paused:false});
    await h.wake(p);
    expect(h.observe(p).autonomy.day).toBe(1);
  });
}),30000);

it('rejects stale model choices while player moves and falls back on illegal actions',()=>fixture(async(open,p,player)=>{
  let release,started;
  const ready=new Promise(resolve=>{started=resolve;});
  let first=true;
  await open(async()=>{
    if(!first)return {actionId:'buy-lamp'};
    first=false;started();
    return new Promise(resolve=>{release=resolve;});
  },async h=>{
    const work=h.wake(p);
    await ready;
    const {epoch}=h.observe(p);
    await h.walk(player,{epoch,id:crypto.randomUUID(),expectedVersion:0,place:'shop'});
    release({actionId:'cafe'});
    await work;
    expect(h.observe(p).autonomy.history).toHaveLength(0);
    await h.wake(p);
    expect(h.observe(p).autonomy.history[0]).toMatchObject({source:'fallback',status:'verified'});
  });
}),20000);


it('cancels a pending model request on pause and denies residents the controls',()=>fixture(async(open,p,player,b)=>{
  let ready;
  const pending=new Promise(resolve=>{ready=resolve;});
  await open((_,signal)=>new Promise(resolve=>{
    signal.addEventListener('abort',()=>resolve({actionId:'shop'}),{once:true});
    ready();
  }),async h=>{
    const {epoch,positions}=h.observe(p);
    expect(()=>h.pause(b,{epoch,paused:true})).toThrow();
    const work=h.wake(p);
    await pending;
    await h.pause(p,{epoch,paused:true});
    await work;
    expect(h.observe(p).autonomy).toMatchObject({paused:true,calls:1,history:[]});
    expect(h.observe(p).positions).toEqual(positions);
  });
}),15000);
