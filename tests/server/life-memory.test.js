import {it,expect} from 'vitest';
import {remember} from '../../apps/life/domain/residents/ResidentMemory.mjs';
import {advance,initial,plan,residentState} from '../../apps/life/domain/residents/ResidentRuntime.mjs';

const choice=action=>({action,source:'rule'});
const paid={canWork:true,canBuy:true,price:8,balance:12,lampAvailable:true};

it('remembers missed visits after recent actions expire and changes the next priority',()=>{
  let state=initial();
  for(let i=0;i<12;i++)state=advance(state,i*60,choice('wait'),true,['music_hall']);
  const finance={canWork:true,balance:12,price:8};
  expect(state.history).toHaveLength(8);
  expect(plan(state,1440,'home',finance).choice).toBe('music_hall');
  const done=advance(state,800,choice('music_hall'),true,['music_hall']);
  expect(plan(done,1440,'home',finance).choice).toBe('work_cafe');
  expect(plan(done,1440,'home',finance).view.memory.yesterday.done.wait).toBe(12);
});

it('does not retry a blocked action immediately or assume the lamp is still available',()=>{
  const state=advance(initial(),1430,choice('buy_lamp'),false,['buy_lamp','place_lamp']);
  const tomorrow=plan(state,1440,'street',paid);
  expect(tomorrow.view.actions).not.toContain('buy_lamp');
  expect(tomorrow.view.memory.yesterday.blocked.buy_lamp).toBe(1);
  const changed=plan(state,1500,'street',{...paid,canBuy:false,lampAvailable:false});
  expect(changed.agenda).not.toContain('buy_lamp');
  expect(changed.agenda).not.toContain('place_lamp');
});

it('bounds summaries, keeps milestones, treats old history as partial and skips empty days',()=>{
  let state=advance(initial(),0,choice('music_hall'),true,[]);
  delete state.memory;
  expect(plan(state,1440,'home',paid).view.memory.yesterday.partial).toBe(true);
  expect(plan(state,14400,'home',paid).view.memory.yesterday).toBeUndefined();
  for(let i=10;i<45;i++)state=advance(state,i*1440,choice('rest'),true,[]);
  expect(state.memory.days).toHaveLength(30);
  expect(state.memory.milestones.music_hall).toBe(0);
  expect(()=>residentState.parse({...state,memory:{...state.memory,pending:['untrusted']}})).toThrow();
});

it('keeps committed snapshots and direct remember results detached from their inputs',()=>{
  const freeze=value=>{
    if(value&&typeof value==='object')Object.values(Object.freeze(value)).forEach(freeze);
    return value;
  };
  const earlier=advance(initial(),0,choice('music_hall'),true,[]);
  const before=freeze(advance(earlier,1440,choice('work_cafe'),true,['buy_lamp'],12));
  const expected=structuredClone(before);
  const direct=remember(before,{minute:1450,action:'buy_lamp',status:'verified'},[], -8);
  const next=advance(before,1450,choice('buy_lamp'),true,[],-8);

  expect(next.memory).toEqual(direct);
  expect(next.memory.days[1]).toMatchObject({
    done:{work_cafe:1,buy_lamp:1},earned:12,spent:8,unfinished:[]
  });
  next.memory.days[0].done.music_hall=2;
  direct.days[0].done.music_hall=3;
  expect(before).toEqual(expected);
  expect(next.memory.days[0].done.music_hall).toBe(2);
  expect(direct.days[0].done.music_hall).toBe(3);
});

it('retains legacy partial history, counts committed money and caps blocked work',()=>{
  const {memory:_,...legacy}=advance(initial(),0,choice('wait'),true,[]);
  const current=advance(legacy,40,choice('work_cafe'),true,['work_cafe','buy_lamp'],12);
  expect(current.memory.days[0]).toMatchObject({
    day:0,partial:true,done:{wait:1,work_cafe:1},earned:12,spent:0,unfinished:['buy_lamp']
  });
  const blocked=advance(current,1440,choice('buy_lamp'),false,
    ['buy_lamp','place_lamp','work_cafe','music_hall','practice_piano','cafe'],100);
  expect(blocked.memory.days[1]).toMatchObject({
    day:1,partial:false,blocked:{buy_lamp:1},earned:0,spent:0
  });
  expect(blocked.memory.pending).toEqual(['buy_lamp','place_lamp','work_cafe','music_hall','practice_piano']);
  expect(blocked.memory.milestones).not.toHaveProperty('buy_lamp');
});

it('keeps the first matching day and the last two relevant summaries in stored order',()=>{
  let state=initial();
  for(const [minute,action] of [[0,'music_hall'],[1440,'music_hall'],[2880,'work_cafe'],[1450,'work_cafe']]){
    state=advance(state,minute,choice(action),true,[]);
  }
  const view=plan(state,1460,'home',{canWork:true,balance:0,price:8}).view;
  expect(view.memory.today.done).toEqual({music_hall:1});
  expect(view.memory.yesterday.day).toBe(0);
  expect(view.memory.relevant.map(row=>row.day)).toEqual([2,1]);
});

it('preserves original action order when free-time preferences tie',()=>{
  const state=advance(initial(),10,choice('music_hall'),false,[]);
  const intent=plan(state,20,'home');
  expect(intent.view.preferred).toBeUndefined();
  expect(intent.view.actions).not.toContain('music_hall');
  expect(intent.choice).toBe('cafe');
});

it('still rejects invalid historical rows and decisions at the final schema boundary',()=>{
  const before=advance(initial(),0,choice('music_hall'),true,[]);
  expect(()=>advance(before,1,choice('untrusted'),true,[])).toThrow();
  const malformed=structuredClone(before);
  malformed.memory.days[0].spent=-1;
  expect(()=>advance(malformed,1440,choice('rest'),true,[])).toThrow();
});
