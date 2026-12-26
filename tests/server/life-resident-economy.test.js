import {it,expect} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';

async function fixture(run){
  const directory=await mkdtemp(join(tmpdir(),'life-r3-')),principal={},player={},b={};
  let now=Date.now();
  const open=(options,serve)=>withResidentShiftHost({directory,principal,playerPrincipal:player,
    grants:new Map([[b,'life_resident_b']]),worldId:'town',ownerId:'owner',now:()=>now,
    pollMs:999999,autonomy:{},...options},serve);
  const tick=async(h,hours=1)=>{await h.wake(principal);now+=3600000*hours;return h.observe(principal).autonomy;};
  const request=h=>({epoch:h.observe(player).epoch,id:crypto.randomUUID(),expectedVersion:h.observe(player).playerVersion});
  try{await run({open,player,b,tick,request,principal});}
  finally{await rm(directory,{recursive:true,force:true});}
}

it('migrates a player save, pays A once, restores purchase and places the same lamp',()=>fixture(async({open,player,b,tick,request,principal})=>{
  await open({autonomy:null},async h=>expect(h.observe(player).economy.balance).toBe(0));
  await open({},async h=>{
    expect((await tick(h)).balance).toBe(12);
    expect(h.observe(player).economy).toMatchObject({balance:0,stock:2,receipts:[]});
    expect(h.observe(b).autonomy).toBeUndefined();
  });
  await open({},async h=>{
    expect(await tick(h)).toMatchObject({balance:4,lampOwned:true,lampInstalled:false});
    await expect(h.buyLamp(player,request(h))).rejects.toThrow('SOLD_OUT');
    await expect(h.placeLamp(player,request(h))).rejects.toThrow('NOT_OWNED');
  });
  await open({},async h=>{
    const a=await tick(h);
    expect(a.lampInstalled).toBe(true);
    expect(a.ledger.map(r=>r.amount)).toEqual([12,8]);
    await h.coffee(player,request(h));
    expect(h.observe(player).economy.balance).toBe(12);
    expect(h.observe(principal).autonomy.balance).toBe(4);
    await tick(h,24);
    for(let i=0;i<5&&h.observe(principal).autonomy.balance===4;i++)await tick(h);
    expect(h.observe(principal).autonomy.balance).toBe(16);
  });
  await open({autonomy:null},async h=>expect(h.observe(player).economy).toMatchObject({
    balance:12,stock:0,lamp:{ownerId:'life_resident_a',installed:true}}));
}),30000);

it('rolls back an interrupted trade without losing beans, then respects a player purchase',()=>fixture(async({open,player,tick,request})=>{
  await open({maxSteps:1},async h=>{
    const a=await tick(h);
    expect(a.history.at(-1).status).toBe('blocked');
    expect(a.balance).toBe(0);
    expect(h.observe(player).economy.stock).toBe(3);
  });
  await open({},async h=>{
    await h.coffee(player,request(h));
    await h.buyLamp(player,request(h));
    await h.placeLamp(player,request(h));
    for(let i=0;i<5;i++)await tick(h);
    expect(h.observe(player).economy).toMatchObject({balance:4,lamp:{ownerId:'life_player',installed:true}});
    expect(h.observe(player).autonomy.lampOwned).toBe(false);
  });
}),30000);

it('carries a verified three-day plan across host restarts without sharing the diary',()=>fixture(async({open,player,b,tick})=>{
  const inputs=[];
  const autonomy={policy:async view=>{
    inputs.push(view);
    return {actionId:view.preferred};
  }};
  for(const [day,expected] of ['work_cafe','buy_lamp','place_lamp'].entries()){
    await open({autonomy},async h=>{
      const a=await tick(h,24);
      expect(a.history.at(-1)).toMatchObject({action:expected,status:'verified',source:'model'});
      expect(a.memory.days).toHaveLength(day+1);
      expect(h.observe(player).autonomy.memory).toBeUndefined();
      expect(h.observe(b).autonomy).toBeUndefined();
      if(day===2){
        expect(a.lampInstalled).toBe(true);
        expect(a.balance).toBe(4);
        expect(a.agenda).not.toContain('buy_lamp');
      }
    });
  }
  expect(inputs[1].memory.yesterday.earned).toBe(12);
  expect(inputs[2].memory.yesterday.spent).toBe(8);
  expect(inputs[2].carried).toContain('place_lamp');
  expect(inputs[2].actions).not.toContain('buy_lamp');
}),30000);
