import {it,expect} from 'vitest';
import {initial,plan,choose,advance} from '../../apps/life/domain/residents/ResidentRuntime.mjs';
import {withResidentOffers} from '../../apps/life/domain/residents/ResidentAffordances.mjs';
import {rankActions} from '../../apps/life/domain/residents/ResidentUtility.mjs';

it('uses only eligible actions and keeps mandatory recovery ahead of other needs',async()=>{
  const tired={...initial(),energy:10,enjoyment:0};
  for(const [place,action] of [['street','home'],['home','rest']]){
    const intent=plan(tired,0,place,{canWork:true});
    expect(await choose(intent,'utility')).toEqual({action,source:'rule'});
  }
  const blocked=advance(initial(),0,{action:'creation_studio',source:'rule'},false);
  expect(rankActions(plan(blocked,10,'street').view).map(r=>r.action)).not.toContain('creation_studio');
});

it('explains stable scores and promotes leisure when enjoyment drops',()=>{
  const view=plan(initial(),0,'street').view;
  const rows=rankActions(view);
  expect(rankActions(view)).toEqual(rows);
  expect(rows.map(r=>r.action).sort()).toEqual([...view.actions].sort());
  for(const r of rows)expect(r.score).toBe(Object.values(r.reasons).reduce((x,y)=>x+y,0));
  const leisure=n=>rankActions({...view,enjoyment:n}).find(r=>r.action==='stroll').score;
  expect(leisure(0)).toBeGreaterThan(leisure(100));
});

it('uses need and distance scores below the rule threshold without inventing a new goal',async()=>{
  const base=plan(initial(),0,'street');
  base.view={...base.view,actions:['wait'],agenda:[],preferred:undefined};
  const near='use:near:read@1.0.0',far='use:far:read@1.0.0';
  const intent=withResidentOffers({...base,choice:'wait',agenda:[]},[
    {action:far,score:34,need:'curiosity'},{action:near,score:35,need:'curiosity'}
  ]);
  expect((await choose(intent,'utility')).action).toBe(near);
  expect((await choose(intent)).action).toBe('wait');
  const practiced={...intent,view:{...intent.view,history:[{action:near}]}};
  expect((await choose(practiced,'utility')).action).toBe(far);
});

it('replans free time around energy and enjoyment while a destination is blocked',()=>{
  const state=advance(initial(),0,{action:'music_hall',source:'rule'},false);
  const decide=energy=>plan({...state,energy,enjoyment:0},10,'street');
  expect(decide(85).choice).toBe('stroll');
  expect(decide(30).choice).toBe('home');
  expect(decide(85).view.actions).not.toContain('music_hall');
  expect(plan(state,60,'street').choice).toBe('music_hall');
});

it('uses the resident interest to break leisure ties without changing eligibility',()=>{
  const view={...plan(initial(),0,'street').view,actions:['creation_studio','shop'],enjoyment:100};
  const pick=curiosity=>rankActions(view,undefined,{curiosity})[0].action;
  expect(pick(10)).toBe('shop');
  expect(pick(90)).toBe('creation_studio');
});
