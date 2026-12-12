import {it,expect} from 'vitest';
import {ActionBudget} from '../../apps/mcp-server/ActionBudget.js';
import {HeadlessWorldHost} from '../../apps/mcp-server/HeadlessWorldHost.js';

async function drain(budget){
  for(let i=0;i<256;i++)await budget.acquire();
}

it('refills by monotonic time without banking extra burst capacity',async()=>{
  let now=0;
  const budget=new ActionBudget({renewable:true,now:()=>now});
  now=1e8;
  await drain(budget);
  expect(budget.snapshot()).toMatchObject({remaining:0,totalUsed:256,retryAfterMs:100});
  now+=99;
  expect(budget.snapshot().retryAfterMs).toBe(1);
  now+=201;
  expect(budget.snapshot()).toMatchObject({remaining:3,totalUsed:256});
  now+=1e8;
  expect(budget.snapshot().remaining).toBe(256);
});

it('waits for one token and charges the original request only once',async()=>{
  let now=0;
  const budget=new ActionBudget({renewable:true,now:()=>now});
  await drain(budget);
  const pending=budget.acquire();
  expect(budget.snapshot()).toMatchObject({waitCount:1,totalUsed:256});
  now+=100;
  await pending;
  expect(budget.snapshot()).toMatchObject({remaining:0,totalUsed:257,waitCount:1});
});

it('aborts queued work on cancellation or close without touching the world',async()=>{
  const host=await HeadlessWorldHost.create({codeExecution:{mode:'disabled'}});
  try{
    host.budget=new ActionBudget({renewable:true,now:()=>0});
    await drain(host.budget);
    const tick=host.world.simulation.tick;
    const controller=new AbortController();
    const args={actorId:'agent_01',targetId:'cabinet_01',action:'open'};
    const pending=host.execute('approachAndInteract',args,controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow('ACTION_CANCELLED');
    expect(host.world.simulation.tick).toBe(tick);
    const last=host.execute('approachAndInteract',args);
    host.close();
    await expect(last).rejects.toThrow('ACTION_CANCELLED');
    expect(host.actionBudget.totalUsed).toBe(256);
  }finally{host.close()}
});

it('does not refill a fixed budget even after a long idle period',async()=>{
  let now=0;
  const budget=new ActionBudget({now:()=>now});
  await drain(budget);
  now=1e9;
  await expect(budget.acquire()).rejects.toThrow('ACTION_BUDGET_EXHAUSTED');
  expect(budget.snapshot()).toMatchObject({mode:'fixed',totalUsed:256,remaining:0});
});

it('bounds failed action history without falsely verifying truncated evidence',()=>{
  const host=Object.assign(Object.create(HeadlessWorldHost.prototype),{world:{},unresolved:new Map()});
  for(let i=0;i<300;i++)host.recordOutcome('moveObject',{i},'failed');
  expect(host.unresolved.size).toBe(256);
  for(let i=0;i<300;i++)host.recordOutcome('moveObject',{i},'verified');
  expect(host.world.lastTaskObservation.unresolvedMutations).toEqual([{state:'failed',reason:'UNRESOLVED_HISTORY_TRUNCATED'}]);
});
