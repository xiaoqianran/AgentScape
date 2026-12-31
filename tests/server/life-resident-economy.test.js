import {lifeModelPolicy} from '../../apps/agent-host/LifeModelPolicy.js';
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

it('handles player coffee after a shared home stop and a host restart',()=>fixture(async({open,player,request,tick})=>{
  // Replay the observed day-one route. The new idle guard may replace repeated strolls.
  const route='work_cafe buy_lamp place_lamp music_hall home rest practice_piano stroll stroll home rest rest stroll stroll stroll stroll home rest rest music_hall stroll stroll home rest'.split(' ');
  await open({autonomy:{policy:async view=>({actionId:route[Math.floor(view.minute/60)]})}},async h=>{
    for(let i=0;i<24;i++)await tick(h);
  });
  await open({},async h=>{
    const input=request(h);
    const result=await h.coffee(player,input);
    expect(result.status).toBe('verified');
    expect(await h.coffee(player,input)).toEqual(result);
    expect(h.observe(player).economy.balance).toBe(12);
    expect(h.observe(player).autonomy.balance).toBe(4);
  });
}),30000);


it('routes A to a free arrival point when the player stays in the studio',()=>fixture(async({open,player,tick,request,principal})=>{
  await open({autonomy:{policy:async()=>({actionId:'creation_studio'})}},async h=>{
    await h.walk(player,{...request(h),place:'creation_studio'});
    const before=h.observe(player).positions.life_player;
    const a=await tick(h);
    expect(a.history.at(-1)).toMatchObject({action:'creation_studio',status:'verified'});
    const positions=h.observe(principal).positions;
    expect(h.observe(player).positions.life_player).toEqual(before);
    expect(Math.abs(positions.life_resident_a[0]-before[0])).toBeGreaterThan(.8);
  });
}),20000);

it('reuses tables over three finite shipments and cannot work from an empty store',()=>fixture(async({open,player,principal,tick,request})=>{
  const autonomy={policy:async view=>({actionId:view.actions.includes('work_cafe')?'work_cafe':view.preferred??view.actions[0]})};
  await open({autonomy},async h=>{
    await h.coffee(player,request(h));
    const req=request(h);
    const cleared=await h.clearCup(player,req);
    expect(await h.clearCup(player,req)).toEqual(cleared);
    expect(h.observe(player).economy).toMatchObject({cleared:1,balance:12,supported:false});
  });
  for(let day=0;day<18;day++){
    await open({autonomy},async h=>{
      for(let i=0;i<6;i++){
        const a=await tick(h);
        if(a.history.at(-1)?.action==='work_cafe'&&a.history.at(-1).status==='verified')break;
      }
      await tick(h,24);
    });
  }
  await open({autonomy},async h=>{
    const e=h.observe(player).economy;
    console.log('service-cycle',e);
    expect(e).toMatchObject({served:12,stock:0,reserve:0,shipments:3,cleared:10});
    expect(h.observe(principal).autonomy.ledger.filter(r=>r.kind==='wage')).toHaveLength(11);
    await expect(h.restock(player,request(h))).rejects.toThrow('LIFE_CAFE_NOT_NEEDED');
  });
}),120000);

it.runIf(process.env.LIFE_LIVE==='1')('uses a live resident decision for the fourth cup, then reopens',()=>fixture(async({open,player,principal,tick,request})=>{
  await open({},async h=>{
    await tick(h);await tick(h);await tick(h);
    await h.coffee(player,request(h));
    await tick(h,24);
    for(let i=0;i<6&&h.observe(player).economy.stock;i++)await tick(h);
    expect(h.observe(player).economy).toMatchObject({served:3,stock:0,reserve:9});
    await tick(h,24);
  });
  const tokens=[];
  const decide=lifeModelPolicy(process.env,n=>tokens.push(n));
  const policy=async(view,signal)=>{
    try{
      const response=await decide(view,signal);
      console.log('live decision',Object.keys(response),view.actions.includes(response.actionId));
      return response;
    }catch(error){console.error('live error',error.message?.startsWith('TASK_')?error.message:error.name);throw error;}
  };
  await open({autonomy:{policy}},async h=>{
    for(let i=0;i<8&&h.observe(player).economy.served===3;i++){
      const a=await tick(h);
      const event=a.history.at(-1);
      console.log('live action',event.action,event.status,event.source);
      expect(event.source).not.toBe('fallback');
    }
    const event=h.observe(principal).autonomy.history.at(-1);
    expect(event).toMatchObject({action:'work_cafe',source:'model',status:'verified'});
    console.log('live service',process.env.AGENTSCAPE_TEST_LLM_MODEL,tokens);
  });
  await open({},async h=>{
    expect(h.observe(player).economy).toMatchObject({served:4,stock:2,reserve:6,shipments:1,cleared:1});
  });
}),230000);

it('restores interrupted supply and deduplicates player service across restarts',()=>fixture(async({open,request,player})=>{
  let transfer,repeat;
  await open({autonomy:null},async h=>{
    await h.coffee(player,request(h));
    await expect(h.serve(player,request(h))).rejects.toThrow('LIFE_CAFE_NOT_NEEDED');
    await h.clearCup(player,request(h));
  });
  await open({autonomy:null,maxSteps:1},async h=>{
    const before=h.observe(player);
    await expect(h.restock(player,request(h))).rejects.toThrow('LIFE_CAFE_BLOCKED');
    expect(h.observe(player).economy).toEqual(before.economy);
    expect(h.observe(player).playerVersion).toBe(before.playerVersion);
  });
  await open({autonomy:null},async h=>{
    transfer=request(h);await h.restock(player,transfer);
    repeat=request(h);await h.serve(player,repeat);
  });
  await open({autonomy:null},async h=>{
    const {epoch}=request(h);
    await h.restock(player,{...transfer,epoch});
    await h.serve(player,{...repeat,epoch});
    expect(h.observe(player).economy).toMatchObject({stock:2,reserve:8,shipments:1,served:2,balance:24});
  });
}),30000);

it('runs workshop decisions on the clock, serializes settlement and protects paused or stale worlds',()=>fixture(async({open,player,principal,tick})=>{
  const autonomy={policy:'duo',industry:{}};
  let quote;
  await open({},async h=>expect(h.observe(player).industry).toBeUndefined());
  await open({autonomy},async h=>{
    await tick(h);
    const {epoch,industry}=h.observe(player);
    expect(industry.version).toBe(1);
    quote={epoch,version:industry.version};
    expect(()=>h.industry(player,quote)).toThrow();
    const results=await Promise.allSettled([h.industry(principal,quote),h.industry(principal,quote)]);
    expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
    expect(h.observe(player).industry.history).toHaveLength(1);
    await h.pause(principal,{epoch,paused:true});
    await tick(h);
    expect(h.observe(player).industry.version).toBe(2);
  });
  await open({autonomy},async h=>{
    await h.pause(principal,{epoch:h.observe(principal).epoch,paused:false});
    await expect(h.industry(principal,{...quote,version:2})).rejects.toThrow();
    await tick(h);await tick(h);
    expect(h.observe(player).industry.history).toHaveLength(2);
  });
}),60000);

it('discards an outstanding workshop decision on pause even after immediate resume',()=>fixture(async({open,principal})=>{
  let entered,release;
  const started=new Promise(resolve=>{entered=resolve;});
  const pending=new Promise(resolve=>{release=resolve;});
  const autonomy={policy:'duo',industry:{policy:()=>{entered();return pending;}}};
  await open({autonomy},async h=>{
    const {epoch}=h.observe(principal);
    const request=h.industry(principal,{epoch,version:0});
    await started;
    try{
      await h.pause(principal,{epoch,paused:true});
      await h.pause(principal,{epoch,paused:false});
    }finally{release({index:0,lanes:[2,2,1]});}
    await expect(request).rejects.toThrow('LIFE_INDUSTRY_STALE');
    expect(h.observe(principal).industry.version).toBe(0);
  });
}),30000);

it('derives a personal order from a live shift and restores ownership after restart',()=>fixture(async({open,principal,tick})=>{
  const autonomy={policy:'duo',industry:{raw:{原木:10,棉花:3,零件:4},needs:[{after:'work_cafe',need:'工具袋',base:'包覆',finish:'系紧'}]}};
  const observe=h=>h.observe(principal).industry;
  await open({autonomy},async h=>{
    await tick(h);
    expect(observe(h).pending.request).toEqual({buyer:'life_resident_a',need:'工具袋',goal:{retain:3,access:1}});
  });
  await open({autonomy},async h=>{
    await tick(h);
    const [g]=observe(h).goods;
    expect(g.id).toBe('life_satchel_0');
    expect(g.design).toMatchObject({form:'life_satchel',turn:true,rejected:['APPROACH_CORRECTION_FAILED']});
    expect(h.observe(principal).objects[g.seat]).toBeDefined();
    expect(g.seat).toBe('workshop_stand_e3_0_life_satchel_turn');
    expect(h.observe(principal).objects.workshop_stand_e3_0_life_satchel).toBeUndefined();
    const route=g.design.route;
    expect(route.excessCm).toBeGreaterThan(50);
    expect(route.chosen).toBe(true);
    expect(route.direct).toBeLessThan(route.walk);
    expect(g.packed).toBe(true);
    expect(new Set([...g.demo,...g.practice]).size).toBe(4);
    expect(h.observe(principal).objects[g.id].position[1]).toBeCloseTo(.77,1);
    expect(observe(h).possessions['life_resident_a/工具袋']).toBe('帆布·纱线工具袋');
  });
  await open({autonomy},async h=>{
    await tick(h);
    expect(observe(h).goods).toHaveLength(1);
    expect(h.observe(principal).objects.life_satchel_0.position[1]).toBeCloseTo(.77,1);
    expect(observe(h).requests).toEqual([]);
    expect(observe(h).skills['life_resident_b/帆布·纱线工具袋']).toBe(1);
    expect(observe(h).raw.零件).toBe(1);
    expect(observe(h).goods[0].design.route.chosen).toBe(true);
    expect(observe(h).goods[0].packed).toBe(true);
    await tick(h);
    expect(observe(h).goods[0].packed).toBe(false);
    expect(observe(h).raw.零件).toBe(0);
    expect(observe(h).tools['life_resident_a/木凳'].life).toBe(1);
  });
}),30000);

it('displays four separate deliveries, including cushions, without reusing a seat',()=>fixture(async({open,principal,tick})=>{
  const needs=['坐垫','布袋','软垫','工具袋'].map((need,i)=>({need,after:'work_cafe',base:i%2?'包覆':'支撑',finish:i%2?'系紧':'柔软'}));
  const autonomy={policy:'duo',industry:{needs}};
  await open({autonomy},async h=>{
    await tick(h);
    for(let i=1;i<8;i++){
      const {epoch,industry}=h.observe(principal);
      await h.industry(principal,{epoch,version:industry.version});
    }
    const {industry,objects}=h.observe(principal);
    expect(industry.goods.some(({design:{route:r}})=>r.direct!==null&&r.direct<r.walk&&!r.chosen)).toBe(true);
    expect(new Set(industry.goods.map(g=>g.seat)).size).toBe(4);
    expect(industry.goods.find(g=>g.design.form==='life_cushion').design.edges).toBe(1);
    expect(industry.goods.some(g=>g.id.startsWith('life_cushion'))).toBe(true);
    expect(industry.goods[2].design).toMatchObject({turn:true,rejected:[]});
    expect(industry.goods.some(g=>g.learned&&g.practice.length===2)).toBe(true);
    for(const g of industry.goods)expect(objects[g.id].position[1]).toBeCloseTo(.77,1);
  });
  await open({autonomy},async h=>expect(h.observe(principal).industry.goods).toHaveLength(4));
}),60000);

it('rolls back a blocked handoff without charging the buyer or leaking props',()=>fixture(async({open,principal,tick})=>{
  const autonomy={policy:'duo',industry:{needs:[{after:'work_cafe',need:'坐垫',base:'支撑',finish:'柔软'}]}};
  let before;
  await open({autonomy},async h=>{await tick(h);before=h.observe(principal).industry;});
  await open({autonomy,maxSteps:1},async h=>{
    const {epoch}=h.observe(principal);
    await expect(h.industry(principal,{epoch,version:before.version})).rejects.toThrow();
    const {industry,objects}=h.observe(principal);
    expect(industry).toEqual(before);
    expect(Object.keys(objects).some(id=>id.startsWith('workshop_stand_'))).toBe(false);
    expect(objects.workshop_seat_0).toBeUndefined();
    expect(objects.life_cushion_0).toBeUndefined();
  });
  await open({autonomy},async h=>{
    const {epoch}=h.observe(principal);
    await h.industry(principal,{epoch,version:before.version});
    expect(h.observe(principal).industry.goods).toHaveLength(1);
  });
}),30000);
