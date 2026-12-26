import {it,expect} from 'vitest';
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
