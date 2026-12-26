import {it,expect} from 'vitest';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const sameObjects=(a,b)=>{
  expect(Object.keys(a)).toEqual(Object.keys(b));
  for(const id of Object.keys(a)){
    expect(a[id].position).toEqual(b[id].position);
    for(let i=0;i<4;i++)expect(a[id].quaternion[i]).toBeCloseTo(b[id].quaternion[i],6);
  }
};
it.each(['precommit','after'])('host lamp keeps one purchase and restores actual support across %s placement crash',async when=>{
  const directory=await mkdtemp(join(tmpdir(),'life-host-shop-')),workers=new Set();
  const player=randomUUID(),owner=randomUUID(),a=randomUUID(),b=randomUUID();
  async function launch(){
    const child=fork(fileURLToPath(new URL('../fixtures/life-resident-shift-host.mjs',import.meta.url)),[directory,'1000','1000000'],
      {execArgv:[],env:{...process.env,SHIFT_PLAYER:player,SHIFT_OWNER:owner,SHIFT_A:a,SHIFT_B:b},stdio:['ignore','ignore','inherit','ipc']});
    workers.add(child);const died=once(child,'exit').then(([code])=>{workers.delete(child);return code;});
    const first=await Promise.race([once(child,'message').then(([m])=>m),died.then(code=>({error:'host exit '+code}))]);
    if(first.error){await died;throw Error(first.error);}
    const call=async(op,body,auth=player)=>fetch('http://127.0.0.1:'+first.port+'/'+op,{method:body?'POST':'GET',headers:{authorization:auth},body:body?JSON.stringify(body):undefined}).then(r=>r.json());
    const arm=async(msg)=>{const ready=once(child,'message');child.send(msg);expect((await ready)[0]).toEqual({armed:msg});};
    return {child,died,call,arm,stop:async()=>{child.send('stop');expect(await died).toBe(0);}};
  }
  const req=v=>({id:randomUUID(),epoch:v.epoch,expectedVersion:v.playerVersion});
  try{
    const first=await launch(),initial=await first.call('observe'),r=req(initial);
    expect(initial.economy).toMatchObject({balance:0,lamp:{price:8,ownerId:null,installed:false,onCounter:true}});
    expect(Object.keys(initial.objects)).toEqual(['shop_lamp','home_desk','shop_counter']);
    expect(await first.call('observe',null,a)).not.toHaveProperty('objects');
    expect(await first.call('observe',null,owner)).not.toHaveProperty('economy');
    expect((await first.call('buy-lamp',r)).error).toBe('LIFE_ECONOMY_INSUFFICIENT_BALANCE');
    expect((await first.call('place-lamp',r)).error).toBe('LIFE_SHOP_NOT_OWNED');
    expect((await first.call('buy-lamp',r,a)).error).toBe('LIFE_PLAYER_FORBIDDEN');
    expect((await first.call('place-lamp',r,owner)).error).toBe('LIFE_PLAYER_FORBIDDEN');
    expect(await first.call('observe')).toMatchObject({fault:false,playerVersion:0,playerRequests:[],economy:initial.economy});
    const earned=await first.call('coffee',r);expect(earned.status).toBe('verified');
    const cafe=await first.call('observe'),buy=req(cafe);
    expect((await first.call('buy-lamp',{...buy,id:r.id})).error).toBe('LIFE_PLAYER_REQUEST_CONFLICT');
    expect((await first.call('buy-lamp',{...buy,expectedVersion:0})).error).toBe('LIFE_PLAYER_VERSION_CONFLICT');
    await first.arm('crash-after-buy');
    const lost=first.call('buy-lamp',buy).then(()=>false,()=>true);
    expect(await first.died).toBe(92);expect(await lost).toBe(true);
    const next=await launch(),bought=await next.call('observe');
    expect(bought.economy).toMatchObject({balance:4,stock:2,supported:true,lamp:{ownerId:'life_player',onCounter:true,installed:false}});
    expect(Math.hypot(bought.positions.life_player[0]-7,bought.positions.life_player[2]+.45)).toBeLessThan(.35);
    expect(bought.objects.shop_lamp.position[0]).toBeCloseTo(7,0);
    const verified=bought.playerRequests.at(-1);
    expect(verified).toMatchObject({id:buy.id,activity:'buy-lamp',status:'verified',purchase:{requestId:buy.id,amount:8,entityId:'shop_lamp'}});
    expect((await next.call('buy-lamp',buy)).error).toBe('LIFE_PLAYER_STALE_SESSION');
    expect(await next.call('buy-lamp',{...buy,epoch:bought.epoch})).toEqual(verified);
    expect((await next.call('buy-lamp',req(bought))).error).toBe('LIFE_ECONOMY_SOLD_OUT');
    expect((await next.call('place-lamp',{...req(bought),id:verified.id})).error).toBe('LIFE_PLAYER_REQUEST_CONFLICT');
    const place=req(bought);await next.arm(when==='precommit'?'crash-before-place-rename':'crash-after-place');
    const interrupted=next.call('place-lamp',place).then(()=>false,()=>true);
    expect(await next.died).toBe(when==='precommit'?93:92);expect(await interrupted).toBe(true);
    const fresh=await launch(),state=await fresh.call('observe'),result=state.playerRequests.at(-1);
    expect(state.economy.balance).toBe(4);expect(state.economy.receipts).toEqual(bought.economy.receipts);
    expect(await fresh.call('place-lamp',{...place,epoch:state.epoch})).toEqual(result);
    if(when==='precommit'){
      expect(result.status).toBe('unknown');expect(state.economy).toEqual(bought.economy);
      expect(state.positions).toEqual(bought.positions);sameObjects(state.objects,bought.objects);
      expect((await fresh.call('place-lamp',req(state))).error).toBe('LIFE_SHOP_REVIEW_REQUIRED');
    }else{
      expect(result).toMatchObject({activity:'place-lamp',status:'verified',objectId:'shop_lamp',supportId:'home_desk'});
      expect(state.economy.lamp).toMatchObject({installed:true,onCounter:false,ownerId:'life_player'});
      expect(state.objects.shop_lamp.position[0]).toBeCloseTo(-7,0);
      expect((await fresh.call('place-lamp',req(state))).error).toBe('LIFE_SHOP_ALREADY_INSTALLED');
    }
    expect((await fresh.call('walk',{...req(state),id:buy.id,place:'home'})).error).toBe('LIFE_PLAYER_REQUEST_CONFLICT');
    expect((await fresh.call('coffee',{...req(state),id:place.id})).error).toBe('LIFE_PLAYER_REQUEST_CONFLICT');
    expect((await fresh.call('observe')).playerRequests).toEqual(state.playerRequests);
    if(when==='after'){
      const moved=await fresh.call('walk',{...req(state),place:'shop'});expect(moved.status).toBe('verified');
      const final=await fresh.call('observe');expect(final.economy).toEqual(state.economy);
      expect(final.objects.shop_lamp.position[0]).toBeCloseTo(-7,0);
      await fresh.stop();const last=await launch(),again=await last.call('observe');
      expect(again.economy).toEqual(final.economy);sameObjects(again.objects,final.objects);await last.stop();
    }else await fresh.stop();
  }finally{
    await Promise.all([...workers].map(async worker=>{const done=once(worker,'exit');worker.kill();await done;}));
    await rm(directory,{recursive:true,force:true});
  }
},60000);
