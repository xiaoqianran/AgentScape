import {describe,it,expect,vi} from 'vitest';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {attachNativeScene} from '../../application/native-scene/NativeSceneHost.js';
import {mountNativeCarrier,nativeCarrierStateCodec} from '../../application/native-scene/NativeCarrier.js';
import {WorldStorage} from '../../application/scene/WorldStorage.js';
import {MemoryWorldBlocks} from '../../application/scene/MemoryWorldBlocks.js';

import {layouts,createCarrierWorld,registerRide} from '../../examples/native-carrier/worlds.mjs';
const fixture=(layout,options)=>createCarrierWorld({attach:attachNativeScene,mount:mountNativeCarrier,codec:nativeCarrierStateCodec},layout,options);
const vecDistance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
async function run(f,to,{signal,recover=false,onTick}={}){
  let settled=false,result;
  f.carrier.begin(to,{signal,recover}).then(value=>{settled=true;result={value};},error=>{settled=true;result={error};});
  for(let i=0;i<3000&&!settled;i++){f.step();const side=onTick?.(i);if(side)await side;if(i%12===0)await yieldTurn();else await Promise.resolve();}
  expect(settled,JSON.stringify(f.carrier.read())).toBe(true);
  return result;
}
describe('native straight carrier actual solver transport',()=>{
  it('moves independent pre-boarded residents and 3kg cargo on actual horizontal/sloped routes; reopens at dock with no old lease',async()=>{
    const results=[];
    for(const [name,layout] of Object.entries(layouts)){
      const f=await fixture(layout);let reopened;
      try{
        f.step(60);
        const initial=f.read(),physics=f.host.world.physics;
        const writes=['setHeldTarget','setHeldPose','setPosition'].map(key=>vi.spyOn(physics,key));
        const result=await run(f,'to');
        for(const spy of writes){expect(spy.mock.calls.some(([key])=>layout.cargoIds.includes(key))).toBe(false);spy.mockRestore();}
        expect(f.carrier.verifyArrival('to')).toMatchObject({verified:true,cargoPhysicsVerified:true,physicsVerified:false});
        expect(result.error,JSON.stringify(f.carrier.read())).toBeUndefined();
        const value=result.value;
        expect(value).toMatchObject({ok:true,dock:'to',cargoPhysicsVerified:true,physicsVerified:false,motionTicks:360,contactTicks:360});
        expect(value.maxDriftM).toBeLessThan(.12);expect(vecDistance(value.position,layout.to)).toBeLessThan(.003);
        expect(vecDistance(initial.cargo,value.cargo[0].position)).toBeGreaterThan(3);
        if(layout.exits){
          expect(value.actor[2]).toBeGreaterThan(2);
          const a=physics.getPosition(layout.actorId);
          physics.setHeldPose(layout.actorId,[a[0],a[1]+.12,a[2]]);
          expect(f.carrier.verifyArrival('to').verified).toBe(false);
          physics.setHeldPose(layout.actorId,a);f.step();
          expect(f.carrier.verifyArrival('to').verified).toBe(true);
        }
        const saved=f.carrier.snapshot();
        expect(()=>nativeCarrierStateCodec.parse({...saved,lease:'forged'})).toThrow();
        await f.host.scene.extensionState.set(nativeCarrierStateCodec.id,saved,{required:true});
        const storage=new WorldStorage(new MemoryWorldBlocks()),overlay=await f.host.scene.saveOverlay(storage);
        reopened=await fixture(layout,{dock:saved.dock,spawnActor:false,install:false});
        await reopened.host.scene.restoreOverlay(storage,overlay);
        const state=reopened.host.scene.extensionState.get(nativeCarrierStateCodec.id);
        expect(state).toEqual(saved);
        reopened.mount(state);const before=reopened.read();reopened.step(20);
        expect(reopened.carrier.read()).toMatchObject({state:'to',owner:null,phase:null,last:null});
        expect(reopened.carrier.verifyArrival('to').verified).toBe(false);
        expect(vecDistance(reopened.read().deck,before.deck)).toBeLessThan(.003);
        expect(()=>reopened.mount(state)).toThrow('CARRIER_BODY_CLAIMED');
        results.push({name,position:value.position,cargo:value.cargo[0].position,actor:value.actor,contacts:value.contactTicks,drift:value.maxDriftM});
      }finally{reopened?.close();f.close();}
    }
    console.log('carrier-proof',JSON.stringify(results));
  },60000);
  it('allows only the host-approved actor to obtain a real existing action job and verifies live arrival',async()=>{
    const f=await fixture(layouts.pallet);
    try{
      f.step(60);
      await f.host.scene.addModel({id:'visitor',asset:'builtin://agent',position:[4,0,4]});
      const unregister=registerRide(f,layouts.pallet);
      async function invoke(actor){
        const job=f.host.scene.interact({action:'invoke',actor,target:layouts.pallet.platformId,name:'ride'});
        for(let i=0;i<1500&&f.host.scene.getJob(job.id).status==='running';i++){f.step();if(i%12===0)await yieldTurn();else await Promise.resolve();}
        return f.host.scene.waitJob(job.id);
      }
      const before=f.read().deck;
      const denied=await invoke('visitor');expect(denied.status).not.toBe('succeeded');expect(f.read().deck).toEqual(before);
      const result=await invoke(layouts.pallet.actorId);
      expect(result.status,JSON.stringify(f.carrier.read())).toBe('succeeded');
      expect(result.result.verification.status).toBe('verified');
      expect(f.carrier.verifyArrival('to')).toMatchObject({verified:true,cargoPhysicsVerified:true,physicsVerified:false});
      unregister();
    }finally{f.close();}
  },30000);
  it('rejects stale contacts, a mismatched deck and hovering characters without stepping',async()=>{
    const f=await fixture(layouts.pallet);
    try{
      const physics=f.host.world.physics,id=layouts.pallet.cargoIds[0];
      f.step(60);
      const suspended=()=>{
        const p=physics.getPosition(id);
        physics.setHeldPose(id,[p[0],p[1]+2,p[2]]);
        expect(physics.getPosition(id)[1]-p[1]).toBeCloseTo(2);
        expect(physics.articulationContacts(id,'$root').some(h=>h.target.objectId===layouts.pallet.platformId&&h.activeContactCount>0)).toBe(true);
        return p;
      };
      const actorId=layouts.pallet.actorId,actorStart=physics.getPosition(actorId);
      const hover=()=>{const a=physics.getPosition(actorId);physics.setHeldPose(actorId,[a[0],a[1]+.14,a[2]]);
        expect(physics.getPosition(actorId)[1]-a[1]).toBeCloseTo(.14);return a;};
      const before=f.read().deck;hover();
      expect(()=>f.carrier.begin('to')).toThrow('CARRIER_SUPPORT_LOST');
      expect(f.read().deck).toEqual(before);
      physics.setHeldPose(actorId,actorStart);f.step(60);
      const p=suspended();
      expect(()=>f.carrier.begin('to')).toThrow('CARRIER_SUPPORT_LOST');
      expect(f.read().deck).toEqual(before);
      physics.setHeldPose(id,p);f.step(60);
      f.deck.rotateY(.2);
      expect(()=>f.carrier.begin('to')).toThrow('CARRIER_DOCK_REQUIRED');
      f.deck.rotateY(-.2);
      const result=await run(f,'to');expect(result.value?.ok).toBe(true);
      expect(f.carrier.verifyArrival('to').cargoPhysicsVerified).toBe(true);
      const actorEnd=hover();expect(f.carrier.verifyArrival('to').verified).toBe(false);
      physics.setHeldPose(actorId,actorEnd);f.step(1);
      expect(f.carrier.verifyArrival('to').verified).toBe(true);
      f.deck.rotateY(.2);
      expect(f.carrier.verifyArrival('to').verified).toBe(false);
      f.deck.rotateY(-.2);
      suspended();
      expect(f.carrier.verifyArrival('to')).toMatchObject({verified:false,cargoPhysicsVerified:false});
      expect(()=>f.carrier.begin('from')).toThrow('CARRIER_SUPPORT_LOST');
    }finally{f.close();}
  },30000);
  it('rejects a missing contact, concurrent ownership, route obstruction and actual blocked egress',async()=>{
    const missing=await fixture(layouts.ferry,{noCargo:true});
    try{missing.step(60);expect(()=>missing.carrier.begin('to')).toThrow('CARRIER_SUPPORT_LOST');}
    finally{missing.close();}
    const blocked=await fixture(layouts.ferry,{blocked:true});
    try{
      blocked.step(60);
      const claim=blocked.host.world.locomotion.reserveMovement(layouts.ferry.actorId,Symbol('other job'));
      expect(()=>blocked.carrier.begin('to')).toThrow('CARRIER_MOVEMENT');claim();
      const act=await run(blocked,'to');
      expect(act.error?.code).toBe('CARRIER_ROUTE_BLOCKED');expect(blocked.carrier.read().last).toMatchObject({ok:false,detail:{clearance:{blockedBy:['route_obstacle']}}});
      expect(blocked.read().deck[0]).toBeLessThan(layouts.ferry.to[0]-.1);
    }finally{blocked.close();}
    const exit=await fixture(layouts.ferry,{exitBlocked:true});
    try{
      exit.step(60);expect(exit.host.world.physics.raycast([1.2,.8,1.3],[1.2,.8,1.9])?.id).toBe('exit_barrier');const act=await run(exit,'to');
      expect(act.error?.code).toBe('CARRIER_EXIT_BLOCKED');
      expect(vecDistance(exit.read().deck,layouts.ferry.to)).toBeLessThan(.003);
      expect(exit.carrier.read().last.ok).toBe(false);
    }finally{exit.close();}
  },60000);
  it('refuses a mixed host and never transfers authority to a same-name cargo replacement',async()=>{
    const a=await fixture(layouts.ferry),b=await fixture(layouts.pallet);
    try{
      a.step(60);b.step(60);
      expect(()=>mountNativeCarrier({scene:b.host.scene,world:a.host.world},layouts.ferry)).toThrow('CARRIER_SOLVER_REQUIRED');
      let replacedAt;
      const result=await run(a,'to',{onTick:i=>{if(i===60){a.makeCargoReplacement();replacedAt=a.read().deck;}}});
      expect(result.error?.code).toBe('CARRIER_STALE');a.step(20);
      expect(vecDistance(a.read().deck,replacedAt)).toBeLessThan(.003);
      expect(Math.hypot(a.read().cargo[0]-4,a.read().cargo[2]-4)).toBeLessThan(.01);
      expect(()=>a.carrier.begin('from')).toThrow('CARRIER_STALE');
      expect(b.carrier.read()).toMatchObject({state:'from',owner:null});
    }finally{b.close();a.close();}
  },30000);
  it('never drives a same-ID replacement actor when the movement lease is lost',async()=>{
    const f=await fixture(layouts.pallet);
    try{
      f.step(60);let replacedAt;
      const result=await run(f,'to',{onTick:i=>i===60?(async()=>{
        const world=f.host.world,old=world.store.get(layouts.pallet.actorId);
        world.remove(layouts.pallet.actorId);
        await world.spawn(old.assetId,{id:layouts.pallet.actorId,position:[4,0,4]});
        expect(world.store.get(layouts.pallet.actorId)).not.toBe(old);replacedAt=f.read().deck;
      })():undefined});
      expect(result.error?.code).toBe('CARRIER_MOVEMENT');
      f.step(20);expect(vecDistance(f.read().deck,replacedAt)).toBeLessThan(.003);
      expect(f.read().actor).toEqual([4,0,4]);
      expect(()=>f.carrier.begin('from')).toThrow('CARRIER_STALE');
    }finally{f.close();}
  },30000);
  it('cancellation stops actual motion, requires fresh recovery, never drives a same-ID replacement',async()=>{
    const f=await fixture(layouts.ferry);
    try{
      f.step(60);const ctl=new AbortController();
      const first=await run(f,'to',{signal:ctl.signal,onTick:i=>{if(i===100)ctl.abort();}});
      expect(first.error?.code).toBe('CARRIER_CANCELLED');const stop=f.read().deck;f.step(20);
      expect(vecDistance(f.read().deck,stop)).toBeLessThan(.003);
      expect(()=>f.carrier.snapshot()).toThrow('CARRIER_SAVE_AT_DOCK_REQUIRED');
      expect(()=>f.carrier.begin('from')).toThrow('CARRIER_DOCK_REQUIRED');
      const recovered=await run(f,'from',{recover:true});
      expect(recovered.value?.ok,JSON.stringify(f.carrier.read())).toBe(true);
      expect(vecDistance(f.read().deck,layouts.ferry.from)).toBeLessThan(.003);
      let replacement;
      const second=await run(f,'to',{onTick:i=>{if(i===60)replacement=f.makeReplacement();}});
      expect(second.error?.code).toBe('CARRIER_STALE');f.step(4);
      expect(f.read().deck).toEqual([3,2,3]);
      expect(()=>f.carrier.begin('from')).toThrow('CARRIER_STALE');
    }finally{f.close();}
  },60000);
});
