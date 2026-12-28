import { expect, it, vi } from 'vitest';
import { SkillRegistry } from '../../application/skills/SkillRegistry.js';
import { registerCoreSkills } from '../../application/skills/registerCoreSkills.js';

it('keeps navigateTo inside the mutation transaction until locomotion resolves', async () => {
  let finish;
  const deferred=new Promise((resolve)=>{finish=resolve;});
  const order=[];
  const runtime={
    locomotion:{navigate:vi.fn(()=>deferred),status:vi.fn(()=>({status:'moving'}))},
    mutate:vi.fn(async(_label,operation)=>{order.push('begin');const result=await operation();order.push('commit');return result;})
  };
  runtime.navigateAgent=(...args)=>runtime.locomotion.navigate(...args);
  const registry=registerCoreSkills(new SkillRegistry({runtime}),runtime);
  const pending=registry.invoke('navigateTo',{id:'agent_01',end:[3,0,0]},{profile:'builder'});
  await Promise.resolve(); await Promise.resolve();
  expect(order).toEqual(['begin']);
  finish({status:'arrived',id:'agent_01'});
  const result=await pending;
  expect(result).toMatchObject({success:true,result:{status:'arrived',id:'agent_01'}});
  expect(order).toEqual(['begin','commit']);
  expect(runtime.locomotion.navigate).toHaveBeenCalledWith('agent_01',[3,0,0],{speed:undefined});
});

it('does not verify a projected endpoint after a navigation mutation', async()=>{
  const runtime={locomotion:{navigate:vi.fn(async()=>({status:'projected',id:'agent_01',target:[0,.7,0],position:[0,0,0],projectedTarget:[0,.06,0],targetReached:false,projectedReached:true,reason:'REQUESTED_TARGET_NOT_REACHED'}))},
    mutate:vi.fn(async(_label,operation)=>operation())};
  const registry=registerCoreSkills(new SkillRegistry({runtime}),runtime);
  const result=await registry.invoke('navigateTo',{id:'agent_01',end:[0,.7,0]},{profile:'builder'});
  expect(result).toMatchObject({result:{status:'projected',targetReached:false}});
  expect(registry.executionPolicy('navigateTo',result.result)).toMatchObject({outcome:{state:'unverified',verified:false,reason:'REQUESTED_TARGET_NOT_REACHED'}});
});
