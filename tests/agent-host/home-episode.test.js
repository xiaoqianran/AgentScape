import {describe, expect, it, vi} from 'vitest';
import {runHomeEpisode} from '../../apps/agent-host/HomeEpisode.js';
import {createHomeModelPolicy} from '../../apps/agent-host/HomeModelPolicy.js';

function light() {
  let on = true, revision = 0;
  const observe = vi.fn(() => ({revision:++revision,actions:[{id:'choice-'+revision,label:'Turn off lamp'}]}));
  const act = vi.fn(({expectedRevision}) => {
    expect(expectedRevision).toBe(revision);
    on = false;
    return {status:'applied'};
  });
  return {objective:'Turn off the lamp', observe, act,
    decide:vi.fn(({observation}) => ({actionId:observation.actions[0].id})),
    verify:vi.fn(() => ({passed:!on,privateJudgeKey:'not-for-policy'}))};
}

describe('bounded Home AgentHost episode', () => {
  it('independently checks actual state before and after a write, with isolated observations', async () => {
    const env = light();
    const result = await runHomeEpisode({...env,decide:ctx => {
      expect(ctx).not.toHaveProperty('verify');
      expect(JSON.stringify(ctx)).not.toContain('privateJudgeKey');
      const action = ctx.observation.actions[0];
      action.label = 'model mutation';
      return {actionId:action.id};
    }});
    expect(result).toMatchObject({status:'completed',steps:1,verification:{passed:true}});
    expect(env.act.mock.calls[0][0].action.label).toBe('Turn off lamp');
    expect(env.verify).toHaveBeenCalledTimes(2);
  });
  it('never takes credit for a success receipt, model self-report, or invented action', async () => {
    const env = light();
    await expect(runHomeEpisode({...env,verify:() => ({passed:false}),maxSteps:1})).resolves.toMatchObject({code:'STEP_LIMIT'});
    await expect(runHomeEpisode({...env,verify:() => ({passed:false}),decide:() => ({done:true})})).resolves.toMatchObject({code:'GOAL_UNVERIFIED'});
    const fresh = light();
    await expect(runHomeEpisode({...fresh,decide:() => ({actionId:'world.admin'})})).resolves.toMatchObject({code:'INVALID_DECISION'});
    expect(fresh.act).not.toHaveBeenCalled();
  });
  it('does not act for an already-satisfied goal or an unverifiable goal', async () => {
    const env = light();
    await expect(runHomeEpisode({...env,verify:() => ({passed:true})})).resolves.toMatchObject({status:'completed',steps:0});
    await expect(runHomeEpisode({...env,verify:() => ({passed:'true'})})).resolves.toMatchObject({code:'VERIFY_FAILED'});
    expect(env.decide).not.toHaveBeenCalled();
  });
  it.each(['stale','rejected'])('reobserves and asks for a fresh action after %s', async status => {
    const env = light();
    env.act.mockImplementationOnce(() => ({status}));
    const result = await runHomeEpisode(env);
    expect(result).toMatchObject({status:'completed',steps:2});
    expect(env.decide.mock.calls[1][0].previous).toMatchObject({status,actionId:'choice-1'});
    expect(env.act.mock.calls.map(([{action}]) => action.id)).toEqual(['choice-1','choice-2']);
  });
  it('rejects duplicate IDs and a stale policy choice without writing', async () => {
    const env = light();
    await expect(runHomeEpisode({...env,observe:() => ({revision:1,actions:[{id:'a',label:'A'},{id:'a',label:'B'}]})})).resolves.toMatchObject({code:'INVALID_OBSERVATION'});
    env.act.mockImplementationOnce(() => ({status:'stale'}));
    await expect(runHomeEpisode({...env,decide:() => ({actionId:'choice-1'})})).resolves.toMatchObject({code:'INVALID_DECISION'});
    expect(env.act).toHaveBeenCalledTimes(1);
  });
  it.each([() => ({status:'unknown'}), () => {throw Error('transport');}, () => ({ok:true})])('never replays an uncertain write', async act => {
    const env = light(), write = vi.fn(act);
    await expect(runHomeEpisode({...env,act:write})).resolves.toMatchObject({status:'incomplete',code:'ACTION_OUTCOME_UNKNOWN',steps:1});
    expect(write).toHaveBeenCalledTimes(1);
  });
  it('does not dispatch a pre-cancelled run or a decision returned after cancellation', async () => {
    const env = light(), controller = new AbortController();
    controller.abort();
    await expect(runHomeEpisode({...env,signal:controller.signal})).resolves.toMatchObject({status:'cancelled',steps:0});
    const next = new AbortController();
    const result = await runHomeEpisode({...env,signal:next.signal,decide:() => {next.abort();return new Promise(() => {});}});
    expect(result.status).toBe('cancelled');
    expect(env.act).not.toHaveBeenCalled();
  });
  it('treats cancellation during writes as uncertain, bounds unresponsive reads', async () => {
    const env = light(), controller = new AbortController();
    await expect(runHomeEpisode({...env,signal:controller.signal,act:() => {controller.abort();return new Promise(() => {});}})).resolves.toMatchObject({code:'ACTION_OUTCOME_UNKNOWN'});
    await expect(runHomeEpisode({...env,timeoutMs:20,observe:() => new Promise(() => {})})).resolves.toMatchObject({code:'DEADLINE_EXCEEDED',steps:0});
    await expect(runHomeEpisode({...env,maxSteps:Infinity})).rejects.toThrow('INVALID_EPISODE_CONFIG');
  });
  it('passes bounded text only to that observed input; never copies arbitrary policy fields or logs typed text', async () => {
    const env = light(), view = env.observe();
    const run = (input, fields) => runHomeEpisode({...env, observe:() => ({...view,actions:[{id:'edit',label:'Desk note',input}]}),
      decide:() => ({actionId:'edit',...fields})});
    for (const [input,fields] of [[undefined,{text:'no'}],['text',{text:'x'.repeat(257)}],['text',{text:123}],['text',{field:'secret'}],['text',{text:'x',selector:'bad'}]]) {
      expect((await run(input,fields)).code).toBe('INVALID_DECISION');
    }
    expect(env.act).not.toHaveBeenCalled();
    const result = await run('text',{text:'an ordinary note'});
    expect(result.status).toBe('completed');
    expect(env.act.mock.calls[0][0].text).toBe('an ordinary note');
    expect(JSON.stringify(result.trace)).not.toContain('an ordinary note');
  });
  it('honors smaller limits declared by a specific textbox', async () => {
    const env = light();
    const result = await runHomeEpisode({...env,observe:() => ({revision:0,actions:[{id:'a',label:'Note',input:'text',maxLength:2}]}),
      decide:() => ({actionId:'a',text:'abc'})});
    expect(result.code).toBe('INVALID_DECISION');
    expect(env.act).not.toHaveBeenCalled();
  });
  it('does not deliver typed input to a now-stale control', async () => {
    const env = light();
    env.observe.mockImplementationOnce(() => ({revision:1,actions:[{id:'old',label:'Text',input:'text'}]}));
    env.act.mockImplementationOnce(() => ({status:'stale'}));
    const result = await runHomeEpisode({...env,decide:() => ({actionId:'old',text:'note'})});
    expect(result.code).toBe('INVALID_DECISION');
    expect(env.act).toHaveBeenCalledTimes(1);
    expect(env.act.mock.calls[0][0].expectedRevision).toBe(1);
  });
  it('uses the configured JSON model proposal through the same public objective and choices', async () => {
    const env = light();
    const request = vi.fn(async (_url, options) => {
      const {messages} = JSON.parse(options.body);
      const input = JSON.parse(messages[1].content);
      expect(Object.keys(input).sort()).toEqual(['history','objective','observation','step']);
      expect(JSON.stringify(input)).not.toContain('privateJudgeKey');
      return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{
        content:JSON.stringify({actionId:input.observation.actions[0].id})
      }}]}));
    });
    const decide = createHomeModelPolicy({configuration:{baseUrl:'http://localhost:1/v1',modelId:'fixture',apiKey:'fake'},request});
    await expect(runHomeEpisode({...env,decide})).resolves.toMatchObject({status:'completed'});
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe('Home structured model choices',()=>{
  const configured={baseUrl:'http://localhost:1/v1',modelId:'fixture',apiKey:'fake'};
  const reply=content=>Response.json({choices:[{message:{content:JSON.stringify(content)}}]});
  it('normalizes only an exact action alias; no additional requests or writes',async()=>{
    const env=light();
    const request=vi.fn(async(_url,{body})=>{
      const {messages}=JSON.parse(body),obs=JSON.parse(messages[1].content).observation;
      expect(messages[0].content).toContain('Decision JSON Schema:');
      expect(messages[0].content).toContain(obs.actions[0].id);
      return reply({action:obs.actions[0].id});
    });
    const result=await runHomeEpisode({...env,decide:createHomeModelPolicy({configuration:configured,request})});
    expect(result).toMatchObject({status:'completed',steps:1});
    expect(request).toHaveBeenCalledTimes(1);expect(env.act).toHaveBeenCalledTimes(1);
  });
  it('repairs before dispatch with a fresh choice, charged against maxSteps; leaves no fictitious receipt',async()=>{
    const env=light(),request=vi.fn(async(_url,{body})=>{
      const {messages}=JSON.parse(body),obs=JSON.parse(messages[1].content).observation;
      if(request.mock.calls.length===1)return reply({actionId:obs.actions[0].id,verified:true});
      expect(messages[0].content).toContain('Previous decision was rejected before execution');
      expect(obs.revision).toBe(2);
      return reply({actionId:obs.actions[0].id});
    });
    const result=await runHomeEpisode({...env,maxSteps:2,decide:createHomeModelPolicy({configuration:configured,request})});
    expect(result).toMatchObject({status:'completed',steps:2,rejections:[{step:1,revision:1,reason:'This action accepts only actionId.'}]});
    expect(result.trace).toHaveLength(1);expect(result.trace[0].step).toBe(2);
    expect(env.act).toHaveBeenCalledTimes(1);expect(request).toHaveBeenCalledTimes(2);
  });
  it('never chooses a forbidden action or retries a network failure, ambiguous write, or exhausted budget',async()=>{
    for(const mode of ['bad','limit','network','unknown']){
      const env=light(),request=vi.fn(async(_url,{body})=>{
        if(mode==='network')return new Response('',{status:503});
        const obs=JSON.parse(JSON.parse(body).messages[1].content).observation;
        return mode==='unknown'?reply({actionId:obs.actions[0].id}):reply({action:'world.admin',actionId:obs.actions[0].id});
      });
      if(mode==='unknown')env.act.mockReturnValue({status:'unknown'});
      const result=await runHomeEpisode({...env,maxSteps:mode==='limit'?1:24,decide:createHomeModelPolicy({configuration:configured,request})});
      expect(result.code).toBe(mode==='network'?'POLICY_FAILED':mode==='unknown'?'ACTION_OUTCOME_UNKNOWN':'INVALID_DECISION');
      expect(request).toHaveBeenCalledTimes(mode==='bad'?2:1);
      expect(env.act).toHaveBeenCalledTimes(mode==='unknown'?1:0);
    }
  });
});
