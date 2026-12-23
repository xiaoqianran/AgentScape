import {describe,expect,it,vi} from 'vitest';
import {createFixedStepAction} from '../../modules/world/runtime/behavior/FixedStepAction.js';
import {LocomotionSystem} from '../../modules/world/runtime/systems/LocomotionSystem.js';

describe('fixed-step physical action lifecycle',()=>{
  it('runs only on explicit finite fixed steps, and never treats a step as a verified result',async()=>{
    const release=vi.fn(), runner=createFixedStepAction({reserveMovement:()=>release});
    const promise=runner.begin('actor',{observations:[]}),job=runner.active;
    const update=vi.fn((j,dt,tick)=>j.observations.push([dt,tick]));
    expect(job.fixedStep).toEqual({ticks:0,seconds:0,lastTick:null});
    expect(update).not.toHaveBeenCalled();
    expect(runner.step(.02,5,update)).toBe(true);
    expect(runner.step(.02,6,update)).toBe(true);
    expect(job.fixedStep).toEqual({ticks:2,seconds:.04,lastTick:6});
    expect(runner.active).toBe(job);
    const readback={position:7,verified:false};
    expect(runner.finish(job,{value:readback})).toBe(true);
    expect(await promise).toBe(readback);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('rejects pre-cancelled work before reserving; synchronous active cancellation cannot return success',async()=>{
    const signal1=new AbortController();signal1.abort();
    const release=vi.fn(),reserveMovement=vi.fn(()=>release);
    const runner=createFixedStepAction({reserveMovement,onCancel:job=>runner.finish(job,{value:'fake success'})});
    expect(()=>runner.begin('actor',{},{signal:signal1.signal})).toThrow('FIXED_ACTION_CANCELLED');
    expect(reserveMovement).not.toHaveBeenCalled();
    const signal2=new AbortController(),promise=runner.begin('actor',{},{signal:signal2.signal});
    const rejection=expect(promise).rejects.toMatchObject({code:'FIXED_ACTION_CANCELLED'});
    signal2.abort();
    await rejection;
    expect(runner.active).toBeNull();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('ignores callbacks completing a replaced job and removes old abort listeners',async()=>{
    const aController=new AbortController(),releaseA=vi.fn(),releaseB=vi.fn();
    const runner=createFixedStepAction({reserveMovement:vi.fn().mockReturnValueOnce(releaseA).mockReturnValueOnce(releaseB)});
    const a=runner.begin('actor',{},{signal:aController.signal}),old=runner.active;
    runner.finish(old,{value:1});
    expect(await a).toBe(1);
    const b=runner.begin('actor',{}),current=runner.active;
    aController.abort();
    expect(runner.finish(old,{value:999})).toBe(false);
    expect(runner.active).toBe(current);
    expect(current.owner).not.toBe(old.owner);
    expect(releaseA).toHaveBeenCalledTimes(1);
    expect(releaseB).not.toHaveBeenCalled();
    runner.finish(current,{value:2});
    expect(await b).toBe(2);
    expect(releaseB).toHaveBeenCalledTimes(1);
  });

  it('retains on physical failure and only the original actor can recover the same lease',async()=>{
    const release=vi.fn(),reserveMovement=vi.fn(()=>release);
    const runner=createFixedStepAction({reserveMovement});
    const trip=runner.begin('actor',{stage:'up'}),original=runner.active;
    const failure=Error('exit blocked');
    runner.finish(original,{error:failure,retain:true});
    await expect(trip).rejects.toBe(failure);
    expect(runner.retained).toBe(original);
    expect(runner.releaseRetained('other')).toBe(false);
    expect(()=>runner.begin('other',{},{recovering:true})).toThrow('FIXED_ACTION_RECOVERY');
    expect(()=>runner.begin('actor',{})).toThrow('FIXED_ACTION_OCCUPIED');
    const recovery=runner.begin('actor',{stage:'down'},{recovering:true}),job=runner.active;
    expect(job.owner).toBe(original.owner);
    expect(job.recovering).toBe(true);
    expect(reserveMovement).toHaveBeenCalledTimes(1);
    expect(runner.finish(original,{value:'late trip'})).toBe(false);
    runner.finish(job,{value:'recovered'});
    expect(await recovery).toBe('recovered');
    expect(release).toHaveBeenCalledTimes(1);
    expect(runner.retained).toBeNull();
  });

  it('times out before moving beyond the fixed tick budget and permits synchronous recovery cleanup',async()=>{
    const release=vi.fn(),update=vi.fn();
    const runner=createFixedStepAction({reserveMovement:()=>release,maxTicks:2,maxSeconds:1,
      onCancel:(job,error)=>runner.finish(job,{error,retain:true})});
    const promise=runner.begin('actor',{}), job=runner.active;
    runner.step(.05,0,update);
    runner.step(.05,1,update);
    expect(runner.step(.05,2,update)).toBe(false);
    await expect(promise).rejects.toMatchObject({code:'FIXED_ACTION_TIMEOUT'});
    expect(update).toHaveBeenCalledTimes(2);
    expect(runner.retained).toBe(job);
    expect(release).not.toHaveBeenCalled();
    runner.dispose();
    runner.dispose();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('diverts invalid/duplicate ticks and simulated elapsed budget without a domain update',async()=>{
    for(const [nextDt,nextTick,code] of [[.02,1,'INVALID_STEP'],[NaN,2,'INVALID_STEP'],[.2,2,'TIMEOUT']]){
      const runner=createFixedStepAction({maxSeconds:.1}),update=vi.fn();
      const promise=runner.begin('actor',{});
      runner.step(.02,1,update);
      expect(runner.step(nextDt,nextTick,update)).toBe(false);
      await expect(promise).rejects.toMatchObject({code:'FIXED_ACTION_'+code});
      expect(update).toHaveBeenCalledTimes(1);
    }
  });

  it('dispose cancels and releases once even when cleanup asks to retain',async()=>{
    const release=vi.fn(),runner=createFixedStepAction({reserveMovement:()=>release,
      onCancel:(job,error)=>runner.finish(job,{error,retain:true})});
    const promise=runner.begin('actor',{});
    runner.dispose();runner.dispose();
    await expect(promise).rejects.toMatchObject({code:'FIXED_ACTION_DISPOSED'});
    expect(runner.active).toBeNull();
    expect(runner.retained).toBeNull();
    expect(release).toHaveBeenCalledTimes(1);
    expect(()=>runner.begin('actor',{})).toThrow('FIXED_ACTION_UNAVAILABLE');
  });

  it('a late movement release cannot clear a new lease even with the same owner token',async()=>{
    const actor={manifest:{type:'agent',actions:['navigate'],physics:{body:'kinematic'}},state:{}};
    const locomotion=new LocomotionSystem({store:new Map([['actor',actor]]),
      physics:{getPosition:()=>[0,0,0]},navigation:{findPath:async()=>({reachable:true,path:[[0,0,0]],cost:0})}});
    const owner=Symbol('reused-owner'), first=locomotion.reserveMovement('actor',owner);
    expect(first).toBeTypeOf('function');
    first();
    const second=locomotion.reserveMovement('actor',owner);
    expect(second).toBeTypeOf('function');
    first();
    expect(locomotion.reserveMovement('actor',Symbol())).toBeNull();
    expect(await locomotion.navigate('actor',[0,0,0])).toMatchObject({reason:'LOCOMOTION_RESERVED'});
    expect(await locomotion.navigate('actor',[0,0,0],{owner})).toMatchObject({status:'arrived'});
    second();
    expect(await locomotion.navigate('actor',[0,0,0])).toMatchObject({status:'arrived'});
  });
  it('stops before touching a new object that reused an active actor id',async()=>{
    const store=new Map([['actor',{}]]),locomotion=new LocomotionSystem({store});
    const onCancel=vi.fn(),update=vi.fn();
    const runner=createFixedStepAction({reserveMovement:locomotion.reserveMovement.bind(locomotion),onCancel});
    const promise=runner.begin('actor',{});
    store.set('actor',{});
    const fresh=locomotion.reserveMovement('actor',Symbol('fresh'));
    expect(runner.step(.02,3,update)).toBe(false);
    await expect(promise).rejects.toMatchObject({code:'FIXED_ACTION_MOVEMENT'});
    expect(update).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(fresh.isCurrent()).toBe(true);
    fresh();
  });

  it('rejects late success and retained recovery after actor replacement',async()=>{
    const store=new Map([['actor',{}]]),locomotion=new LocomotionSystem({store});
    const runner=createFixedStepAction({reserveMovement:locomotion.reserveMovement.bind(locomotion)});
    const trip=runner.begin('actor',{}),old=runner.active;
    store.set('actor',{});
    expect(runner.finish(old,{value:{verified:true}})).toBe(true);
    await expect(trip).rejects.toMatchObject({code:'FIXED_ACTION_MOVEMENT'});
    const blocked=runner.begin('actor',{});
    const error=Error('blocked');
    runner.finish(runner.active,{error,retain:true});
    await expect(blocked).rejects.toBe(error);
    store.set('actor',{});
    expect(()=>runner.begin('actor',{},{recovering:true})).toThrow('FIXED_ACTION_MOVEMENT');
    expect(runner.retained).toBeNull();
    expect(locomotion.reserveMovement('actor',Symbol())).toBeTypeOf('function');
  });

  it('retains on throwing cleanup, records the secondary error, and releases on teardown',async()=>{
    const release=vi.fn(),cleanupError=Error('physical stop threw'),controller=new AbortController();
    const runner=createFixedStepAction({reserveMovement:()=>release,onCancel:()=>{throw cleanupError;}});
    const promise=runner.begin('actor',{},{signal:controller.signal}), job=runner.active;
    controller.abort();
    await expect(promise).rejects.toMatchObject({code:'FIXED_ACTION_CANCELLED'});
    expect(job.stopError).toBe(cleanupError);
    expect(runner.retained).toBe(job);
    expect(release).not.toHaveBeenCalled();
    runner.dispose();
    expect(runner.retained).toBeNull();
    expect(release).toHaveBeenCalledTimes(1);
  });
  it('handles deleted actors when the store throws on get of a missing ID',async()=>{
    let actor={};
    const store={has:()=>Boolean(actor),get:()=>{
      if(!actor)throw new Error('Object not found');
      return actor;
    }};
    const locomotion=new LocomotionSystem({store});
    const runner=createFixedStepAction({reserveMovement:locomotion.reserveMovement.bind(locomotion)});
    const promise=runner.begin('actor',{}),update=vi.fn();
    actor=null;
    expect(runner.step(.02,1,update)).toBe(false);
    await expect(promise).rejects.toMatchObject({code:'FIXED_ACTION_MOVEMENT'});
    expect(update).not.toHaveBeenCalled();
    expect(runner.active).toBeNull();
  });

  it('fails closed and settles if an optional lease validity probe throws',async()=>{
    const release=Object.assign(vi.fn(),{isCurrent:()=>{throw new Error('Probe unavailable');}});
    const runner=createFixedStepAction({reserveMovement:()=>release}),onStep=vi.fn();
    const promise=runner.begin('actor',{});
    expect(runner.step(.02,1,onStep)).toBe(false);
    await expect(promise).rejects.toMatchObject({code:'FIXED_ACTION_MOVEMENT'});
    expect(onStep).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
  });
});
