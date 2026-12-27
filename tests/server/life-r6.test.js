import {it,expect} from 'vitest';
import {initial,plan,choose,advance} from '../../apps/life/domain/residents/ResidentRuntime.mjs';
import {lifeModelPolicy} from '../../apps/agent-host/LifeModelPolicy.js';

const config={AGENTSCAPE_TEST_LLM_API_KEY:'fixture',AGENTSCAPE_TEST_LLM_MODEL:'test',AGENTSCAPE_TEST_LLM_BASE_URL:'https://example.invalid/v1'};

it('uses JSON responses, falls back on a lost connection and recovers on the next call',async()=>{
  const input=plan(initial(),0,'street');
  let requests=0,tokens=0;
  const policy=lifeModelPolicy(config,n=>tokens+=n,async(_,options)=>{
    expect(JSON.parse(options.body).response_format).toEqual({type:'json_object'});
    if(!requests++)throw new Error('disconnected');
    return Response.json({choices:[{message:{content:'{"actionId":"stroll"}'}}],usage:{total_tokens:57}});
  });
  expect((await choose(input,policy)).source).toBe('fallback');
  expect(await choose(input,policy)).toEqual({action:'stroll',source:'model'});
  expect(tokens).toBe(57);
});

it('breaks repeat strolls without blocking a necessary return home',()=>{
  let state=initial();
  for(const minute of [0,60])state=advance(state,minute,{action:'stroll',source:'model'},true);
  expect(plan(state,120,'street').view.actions).not.toContain('stroll');
  expect(plan({...state,energy:10},120,'street').view.actions).toEqual(['home']);
});

import {summarize} from '../../dev/acceptance/life-r6-summary.mjs';

it('requires a fresh host epoch on every simulation day even with retries',()=>{
  const opens=Array.from({length:7},(_,day)=>({type:'open',day,epoch:'host-'+day}));
  const restart=events=>summarize([{type:'start',model:'fixture'},...events]).checks.restart;
  expect(restart(opens)).toBe(true);
  expect(restart([...opens,{...opens[6],epoch:'retry'}])).toBe(true);
  expect(restart([...opens.slice(0,6),{...opens[6],day:5}])).toBe(false);
  expect(restart([...opens,opens[6]])).toBe(false);
});

it('keeps policy changes out of resident memory and the approved action list',async()=>{
  const view={actions:['rest','stroll'],history:[],memory:{lastSuccess:{rest:2}}};
  const before=structuredClone(view);
  const result=await choose({choice:'rest',calls:0,view},async input=>{
    input.memory.lastSuccess.rest=8;
    input.history.push({action:'forged'});
    input.actions.push('forged');
    return {actionId:'forged'};
  });
  expect(result).toEqual({action:'rest',source:'fallback'});
  expect(view).toEqual(before);
});
