import {it,expect} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {lifeModelPolicy} from '../../apps/agent-host/LifeModelPolicy.js';
import {choose,inspectProposal,normalizeProposal} from '../../apps/life/domain/residents/ResidentPolicy.mjs';
import {openProposalTools} from '../../apps/life/domain/residents/ResidentExploration.mjs';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {shadowTheatreCandidate} from '../../examples/evolution/shadowTheatre.mjs';
import baseline from '../fixtures/life-policy-blind-proposals.json';

const config={AGENTSCAPE_TEST_LLM_API_KEY:'fixture',AGENTSCAPE_TEST_LLM_MODEL:'offline',AGENTSCAPE_TEST_LLM_BASE_URL:'https://example.invalid/v1'};
const prediction={step:0,joint:'prismatic',minDelta:.1};
const openStep={target:'observed_unit_B',partName:'lift',name:'open'};
const own={minute:0,action:'experiment',source:'model',status:'verified',procedure:{steps:[{slot:0,partName:'lift',name:'open'}]}};
const viewFor=({actor='B',minute=60}={})=>{
  const visible=[{id:'observed_unit_'+actor,operations:['open','close'].map(name=>({name,partName:'lift',joint:'prismatic',coordinate:0}))}];
  return {minute,actions:['wait','work_cafe','stroll'],history:minute>0?[own]:[],exploration:{visible,places:[],
    procedures:minute>0&&actor==='B'?[{name:'open shadow theatre lift',steps:own.procedure.steps}]:[],
    bounds:{min:[-14,-5],max:[14,5]},research:{actor,publication:{open:true},findings:[]}}};
};

it('replays sixteen recorded DeepSeek proposal shapes; does not substitute simulated outcomes for the original run',()=>{
  // Only object IDs are anonymized. The exact original proposal field shapes,
  // text and minutes are retained. The fixture supplies compatible mocked
  // grants/bindings, not the original live world or its solver receipts.
  const results=baseline.map(event=>{
    const view=viewFor(event),procedure={prepare(input){
      const ids=new Set(view.exploration.visible.map(o=>o.id));
      return (input.targets??input.trySteps.map(s=>s.target)).every(id=>ids.has(id))?{fixture:true}:null;
    }};
    const plan={view,procedures:procedure,researchHistory:view.history};
    return inspectProposal(plan,event.proposal);
  });
  expect(baseline).toHaveLength(16);
  expect(results.filter(r=>r.decision)).toHaveLength(14);
  expect(results.filter(r=>r.message).map(r=>r.message)).toEqual([
    expect.stringContaining('requires a grounded research question'),expect.stringContaining('requires a grounded research question')]);
  expect(results[11].decision.action).toBe('experiment');
  expect(results[15].decision.action).toBe('explore');
});

it('normalizes explicit aliases and copied timestamps, never outcomes or conflicting commands',()=>{
  const plan={view:viewFor(),procedures:{prepare:()=>({fixture:true})}};
  const input={action:'repeat',repeat:'open shadow theatre lift',targets:[openStep.target],intention:{goal:'learn',since:0,updated:60}};
  const unchanged=structuredClone(input);
  expect(normalizeProposal(input)).toEqual({repeat:input.repeat,targets:input.targets,intention:{goal:'learn'}});
  expect(input).toEqual(unchanged);
  for(const value of [
    {action:'wait',actionId:'stroll'}, {action:'repeat',actionId:'wait',repeat:input.repeat,targets:input.targets},
    {action:'wait',verified:true},{action:'wait',intention:{goal:'x',since:'bad'}},
    {action:'wait',intention:{goal:'x',updated:60,completed:true}},
    {trySteps:[{...openStep,grant:'forged'}]}, {trySteps:[openStep],measurement:{before:0,after:1}},
    {trySteps:[openStep],jobs:['fake']}
  ])expect(inspectProposal(plan,value).message).toBeTruthy();
});

it('offers schemas only for visible operations and available references',()=>{
  const view=viewFor(),tools=openProposalTools(view);
  expect(tools.map(t=>t.name)).toEqual(['activity','move','experiment','repeat']);
  const experiment=tools.find(t=>t.name==='experiment').schema;
  expect(experiment.safeParse({trySteps:[openStep],study:{fromMinute:0,question:'How far?'}}).success).toBe(true);
  expect(experiment.safeParse({trySteps:[{...openStep,target:'hidden'}]}).success).toBe(false);
  expect(experiment.safeParse({trySteps:[openStep],study:{fromMinute:999,question:'How far?'}}).success).toBe(false);
  expect(experiment.safeParse({trySteps:[openStep],publish:prediction,verified:true}).success).toBe(false);
  expect(openProposalTools({...view,exploration:{...view.exploration,visible:[]}}).map(t=>t.name)).toEqual(['activity','move']);
});

const json=value=>Response.json({choices:[{message:{content:JSON.stringify(value)}}]});
const native=(name,args)=>Response.json({choices:[{finish_reason:'tool_calls',message:{content:null,tool_calls:[
  {type:'function',id:'fixture-call',function:{name,arguments:JSON.stringify(args)}}]}}]});
async function hostFixture(run){
  const directory=await mkdtemp(join(tmpdir(),'life-decision-protocol-')),principal={},player={};
  let minute=0;
  const open=(autonomy,operate)=>withResidentShiftHost({directory,worldId:'decision-fixture',ownerId:'owner',principal,playerPrincipal:player,
    now:()=>1700000000000+minute*60000,pollMs:999999,autonomy:{...autonomy,openEnded:true}},operate);
  try{await run({open,principal,player,at:m=>{minute=m;}});}
  finally{await rm(directory,{recursive:true,force:true});}
}

it('repairs native arguments before actual execution and only performs one solver job',()=>hostFixture(async ({open,principal})=>{
  installHeadlessAssetIO();
  const objects=[{id:'fixture_unit',position:[-11.8,0,2.46],asset:structuredClone(shadowTheatreCandidate.world.models[0].asset)}];
  const requests=[];
  const policy=lifeModelPolicy({...config,LIFE_TOOL_MODE:'native'},undefined,async(_,options)=>{
    const body=JSON.parse(options.body);requests.push(body);
    const offer=body.tools.find(t=>t.function.name==='experiment');
    expect(body.parallel_tool_calls).toBe(false);expect(body.response_format).toBeUndefined();
    expect(offer.function.parameters.additionalProperties).toBe(false);
    const s={target:'fixture_unit',partName:'lift',name:'open'};
    if(requests.length===1)return native('experiment',{trySteps:[s],verified:true});
    expect(body.messages[0].content).toContain('previous proposal was rejected before execution');
    return native('experiment',{trySteps:[s],learnAs:'lift'});
  });
  await open({policy,affordances:{objects,recipes:[],authorize:({target})=>target==='fixture_unit',allowPart:()=>true}},async host=>{
    await host.wake(principal);
    const a=host.observe(principal).autonomy;
    expect(a.calls).toBe(2);expect(requests).toHaveLength(2);
    expect(a.history).toHaveLength(1);
    expect(a.history[0]).toMatchObject({source:'model',action:'experiment',status:'verified'});
    expect(a.history[0].procedure.jobs).toHaveLength(1);
    expect(a.exploration.procedures[0].name).toBe('lift');
  });
}),20000);

it('uses explicit JSON fallback for an unsupported native endpoint, then avoids repeated negotiation; network failure executes nothing',()=>hostFixture(async({open,principal,player,at})=>{
  const requests=[];
  const policy=lifeModelPolicy({...config,LIFE_TOOL_MODE:'native'},undefined,async(_,options)=>{
    const body=JSON.parse(options.body);requests.push(body);
    if(requests.length===1){expect(body.tools).toBeDefined();return new Response('',{status:400});}
    expect(body.tools).toBeUndefined();
    expect(body.response_format).toEqual({type:'json_object'});
    if(requests.length===2){
      expect(body.messages[0].content).toContain('Endpoint did not accept native tools');
      return json({action:'wait',intention:{goal:'learn',since:0,updated:99}});
    }
    return new Response('',{status:503});
  });
  await open({policy},async host=>{
    await host.wake(principal);
    let a=host.observe(principal).autonomy;
    expect(a.calls).toBe(2);expect(a.history).toHaveLength(1);
    expect(a.exploration.intention).toEqual({goal:'learn',since:0,updated:0});
    at(60);await host.wake(principal);
    a=host.observe(principal).autonomy;
    expect(requests).toHaveLength(3);expect(a.calls).toBe(3);
    expect(a.history).toHaveLength(1);expect(a.lastProposalRejection.message).toContain('transport failed');
    expect(host.observe(player).autonomy).not.toHaveProperty('lastProposalRejection');
  });
}),20000);

it('two malformed proposals are not a verified wait and repair reservations survive reopen with the daily budget',()=>hostFixture(async({open,principal,at})=>{
  let calls=0;
  const policy=lifeModelPolicy(config,undefined,async(_,options)=>{
    calls++;
    if(calls%2===0)expect(JSON.parse(options.body).messages[0].content).toContain('previous proposal was rejected');
    return json({actionId:'wait',verified:true});
  });
  await open({policy},async host=>{
    for(let i=0;i<12;i++){
      at(i*10);await host.wake(principal);
      const a=host.observe(principal).autonomy;
      expect(a.calls).toBe((i+1)*2);expect(a.history).toEqual([]);
      expect(a.lastProposalRejection.minute).toBe(i*10);
      expect(a.totals).toBeUndefined();
    }
  });
  await open({policy},async host=>{
    expect(host.observe(principal).autonomy.calls).toBe(24);
    expect(host.observe(principal).autonomy.history).toEqual([]);
    at(120);await host.wake(principal);
    expect(calls).toBe(24);
    expect(host.observe(principal).autonomy.history[0].source).toBe('rule');
  });
}),20000);

it('does not retry or commit after the host cancels the in-flight repair',()=>hostFixture(async({open,principal})=>{
  let calls=0,started,late,secondSignal;
  const ready=new Promise(r=>{started=r;}),response=new Promise(r=>{late=r;});
  const policy=lifeModelPolicy(config,undefined,async(_,options)=>{
    if(++calls===1)return json({actionId:'unavailable'});
    secondSignal=options.signal;started();return response;
  });
  await open({policy},async host=>{
    const pending=host.wake(principal);await ready;
    const state=host.observe(principal);
    expect(state.autonomy.calls).toBe(2);
    await host.pause(principal,{epoch:state.epoch,paused:true});await pending;
    expect(host.observe(principal).autonomy.history).toEqual([]);
    expect(host.observe(principal).autonomy).not.toHaveProperty('lastProposalRejection');
    expect(secondSignal.aborted).toBe(true);
    late(json({actionId:'wait'}));await new Promise(r=>setTimeout(r,0));
    expect(host.observe(principal).autonomy.history).toEqual([]);
  });
  expect(calls).toBe(2);
}),20000);

it('does not repair twice or charge beyond the last available daily request',async()=>{
  let requests=0,repairs=0;
  const policy=lifeModelPolicy(config,undefined,async()=>{requests++;return json({actionId:'forged'});});
  const answer=await choose({view:viewFor(),calls:23,choice:'wait'},policy,undefined,{reserveRepair:()=>{repairs++;return true;}});
  expect(answer).toMatchObject({rejected:expect.stringContaining('not currently offered')});
  expect(requests).toBe(1);expect(repairs).toBe(0);
});

it('repairs a missing study prerequisite in the same round, then publishes only a measured candidate',()=>hostFixture(async({open,principal,at})=>{
  installHeadlessAssetIO();
  const objects=[{id:'study_fixture',position:[-11.8,0,2.46],asset:structuredClone(shadowTheatreCandidate.world.models[0].asset)}];
  const requests=[];
  const policy=lifeModelPolicy(config,undefined,async(_,options)=>{
    const body=JSON.parse(options.body);requests.push(body);
    const visible=JSON.parse(body.messages[1].content).exploration.visible;
    const o=visible.find(x=>x.id==='study_fixture');
    expect(o).toBeDefined();
    const action={trySteps:[{target:o.id,partName:'lift',name:requests.length===1?'open':'close'}],learnAs:'lift'};
    if(requests.length===1)return json(action);
    const proposal={...action,publish:{step:0,joint:'prismatic',minDelta:-.1}};
    if(requests.length===2)return json(proposal);
    expect(body.messages[0].content).toContain('requires a grounded research question');
    return json({...proposal,study:{fromMinute:0,question:'Can closing lower the lift by at least a tenth of a metre?'}});
  });
  const peerPolicy=()=>({actionId:'wait'});
  await open({policy,research:{peerPolicy},affordances:{objects,recipes:[],authorize:({actor,target})=>actor==='life_resident_a'&&target==='study_fixture',allowPart:()=>true}},async host=>{
    await host.wake(principal);at(60);await host.wake(principal);
    const state=host.observe(principal),a=state.autonomy;
    expect(requests).toHaveLength(3);expect(a.calls).toBe(3);
    expect(a.history).toHaveLength(2);
    expect(a.history.every(e=>e.status==='verified'&&e.action==='experiment')).toBe(true);
    expect(new Set(a.history.flatMap(e=>e.procedure.jobs)).size).toBe(2);
    expect(state.research.questions[0].origin.minute).toBe(0);
    const f=state.research.findings[0];
    expect(f.demonstration.after-f.demonstration.before).toBeLessThan(-.1);
    expect(f.replication).toBeUndefined();
  });
}),20000);
