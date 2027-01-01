import {it,expect} from 'vitest';
import {newIndustry,industryTurn,industrySchema,industryPerspective} from '../../apps/life/domain/economy/LifeIndustry.js';
import {workshopBook,workshopRaw,workshopTotals} from '../../examples/open-resident/factory.mjs';
import {industryResearchPolicy} from '../../apps/agent-host/LifeModelPolicy.js';

const A='life_resident_a',B='life_resident_b',wait={action:'wait'};
const round=(s,policy,peerPolicy,book=workshopBook)=>industryTurn(JSON.parse(JSON.stringify(s)),s.next,{book,policy,research:{peerPolicy}});
const reset=()=>newIndustry(workshopRaw());
const plan=(lanes,quantity=4)=>({action:'produce',product:'bracket',quantity,lanes});
const sample=()=>({action:'sample',product:'bracket',quantity:2,lanes:[2,2]});
const assertLedger=s=>{
  expect(industrySchema.safeParse(s).success).toBe(true);
  expect(s.cash[A]+s.cash[B]+s.market).toBe(1620);
  expect(s.raw.stock+(s.sold.bracket??0)+Object.values(s.workshop.samples).reduce((n,v)=>n+v,0)).toBe(40);
  expect(s.raw.parts+s.history.reduce((n,j)=>n+(j.tooling?.delta??0),0)).toBe(16);
  expect(s.next).toBe(s.workshop.elapsed);
  expect(new Set(s.history.map(j=>j.job)).size).toBe(s.history.length);
  for(const j of s.history){
    expect(j.steps.every(p=>p.actor===j.owner)).toBe(true);
    expect(j.paid).toBe(j.kind==='sale'?j.quantity*j.price:0);
    expect(j.elapsed).toBe(j.workTicks+j.maintenanceTicks);
  }
};
// Direct-first is intentionally strong: a resident can derive and deploy the
// identical useful layout immediately and keep its own real receipt forever.
function baseline(mode,target){
  return view=>{
    const quantity=Math.min(4,target-(view.sold.bracket??0));
    if(quantity<=0)return wait;
    const previous=view.ownJobs.findLast(j=>j.product==='bracket'&&j.workTicks<j.manual);
    return plan(mode==='manual'?[1,1]:previous?.lanes??[2,2],quantity);
  };
}
function researchPolicies(target){
  return [
    view=>{
      const own=view.ownJobs.find(j=>j.kind==='sample'),f=view.findings.find(f=>f.author===A);
      if(!own)return sample();
      if(!f)return {action:'publish',job:own.job,minQuantity:2,maxQuantity:4};
      const quantity=Math.min(4,target-(view.sold.bracket??0));
      if(quantity<=0)return wait;
      return f.status==='reproduced'?{action:'apply',finding:f.id,quantity}:plan(own.lanes,quantity);
    },
    view=>{
      const f=view.findings.find(f=>f.author===A),quantity=Math.min(4,target-(view.sold.bracket??0));
      if(quantity<=0)return wait;
      if(!f)return plan([1,1],quantity); // useful direct work while A has a private result
      return {action:f.status==='candidate'?'retest':'apply',finding:f.id,quantity};
    }
  ];
}
async function episode(mode,target){
  let s=reset();
  const ps=mode==='research'?researchPolicies(target):[baseline(mode,target),baseline(mode,target)];
  for(let i=0;i<40&&(s.sold.bracket??0)<target;i++){
    s=await round(s,...ps);
    expect(s.workshop.rejections).toBeUndefined();
    assertLedger(s);
  }
  expect(s.sold.bracket).toBe(target);
  return s;
}
it('reuses an independently reproduced layout across real orders; compares the same sold output against a learning direct-first control',async()=>{
  const states={};
  for(const mode of ['manual','direct','research'])states[mode]=await episode(mode,32);
  const manual=workshopTotals(states.manual),direct=workshopTotals(states.direct),study=workshopTotals(states.research);
  console.log('FACTORY 32',JSON.stringify({manual,direct,study},null,2));
  expect(study.gameMinutes).toBeLessThan(manual.gameMinutes);
  // A deliberate pilot is not free: both controls may learn. The direct
  // control knows the deterministic disclosed process and is not handicapped.
  expect(direct.gameMinutes).toBeLessThan(study.gameMinutes);
  expect(study.cash).toBe(direct.cash-2);
  expect(study.sampleUnits).toBe(2);expect(study.reproduced).toBe(1);
  expect(study.reused).toBeGreaterThanOrEqual(5);
  expect(study.stock.stock).toBe(manual.stock.stock-2);
  expect(study.toolingSpent).toBeGreaterThanOrEqual(4);
  const f=states.research.workshop.findings[0],jobs=states.research.history;
  const d=jobs.find(j=>j.job===f.demonstration),p=jobs.find(j=>j.job===f.replication);
  expect(d.owner).toBe(A);expect(p.owner).toBe(B);expect(p.kind).toBe('sale');
  expect(p.tool).not.toBe(d.tool);expect(d.job).not.toBe(p.job);
  expect(jobs.length).toBeGreaterThan(8); // historical evidence is not rotated away
  expect(jobs.filter(j=>j.finding===f.id&&j.minute>p.minute).every(j=>j.workTicks<j.manual)).toBe(true);
  expect(states.direct.workshop.findings).toEqual([]);
  expect(states.direct.history.every(j=>j.kind==='sale'&&j.workTicks<j.manual)).toBe(true);
});
it('a small production horizon may not repay a deliberate experiment; no forced research reward',async()=>{
  const [manual,direct,study]=await Promise.all(['manual','direct','research'].map(mode=>episode(mode,8).then(workshopTotals)));
  console.log('FACTORY 8',JSON.stringify({manual,direct,study},null,2));
  expect(study.gameMinutes).toBeGreaterThan(manual.gameMinutes);
  expect(study.gameMinutes).toBeGreaterThan(direct.gameMinutes);
  expect(study.sold).toBe(direct.sold);expect(study.cash).toBe(direct.cash-2);
});
it('hides private evidence, needs a different owner and real job, refuses out-of-scope deployment, records an actual counterexample and withdraws',async()=>{
  let s=reset();
  const step=async(value)=>{
    s=await round(s,view=>{
      expect(view.role).toBe('independent-workshop');return typeof value==='function'?value(view):value;
    },view=>typeof value==='function'?value(view):value);
    return s;
  };
  await step(sample());
  const demo=s.history[0];
  expect(industryPerspective(s).history).toEqual([]);
  expect(industryPerspective(s,B).history).toEqual([]);
  expect(industryPerspective(s,B).tools).toEqual({});
  expect(industryPerspective(s,B).workshop.findings).toEqual([]);
  await step(view=>{
    expect(view.actor).toBe(B);expect(view.ownJobs).toEqual([]);expect(view.findings).toEqual([]);
    expect(view.offers.every(o=>!('rate'in o)&&!('elapsed'in o)&&!('learned'in o))).toBe(true);
    return wait;
  });
  await step({action:'publish',job:demo.job,minQuantity:1,maxQuantity:4});
  const id=s.workshop.findings[0].id;
  expect(industryPerspective(s).workshop.findings).toEqual([]);
  expect(industryPerspective(s,B).workshop.findings[0].status).toBe('candidate');
  await step({action:'retest',finding:id,quantity:3});
  const first=s.workshop.findings[0],rep=s.history.at(-1);
  expect(first.replication).toBe(rep.job);expect(rep.owner).toBe(B);
  expect(rep.tool).not.toBe(demo.tool);
  expect(industryPerspective(s).workshop.findings[0].status).toBe('reproduced');
  await step({action:'apply',finding:id,quantity:5}); // actual range/demand boundary
  expect(s.workshop.rejections.at(-1).message).toBe('LIFE_FINDING_SCOPE_OR_REVIEW');
  expect(s.history.at(-1).job).toBe(rep.job);
  await step({action:'retest',finding:id,quantity:1}); // measurable within overbroad claim
  const bad=s.history.at(-1);
  expect(bad.owner).toBe(B);expect(bad.workTicks).toBe(bad.manual);
  expect(s.workshop.findings[0].counterexample).toBe(bad.job);
  expect(industryPerspective(s).workshop.findings[0].status).toBe('disputed');
  await step({action:'apply',finding:id,quantity:4});
  expect(s.history.at(-1).job).toBe(bad.job);
  expect(s.workshop.rejections.at(-1).message).toBe('LIFE_FINDING_SCOPE_OR_REVIEW');
  expect(s.workshop.findings[0].replication).toBe(rep.job);
  const forged=structuredClone(s);forged.workshop.findings[0].replication=demo.job;
  expect(industrySchema.safeParse(forged).success).toBe(false);
  assertLedger(s);
});
it('does not manufacture a replacement for an invalid proposal or unavailable jig and prevents early dispatch / recipe drift',async()=>{
  let s=newIndustry({stock:8,parts:0});
  s=await round(s,()=>plan([999,1]),()=>wait);
  expect(s.history).toEqual([]);expect(s.raw).toEqual({stock:8,parts:0});
  expect(s.workshop.rejections.at(-1).message).toBe('LIFE_WORKSHOP_PROPOSAL_INVALID');
  const before=structuredClone(s);
  s=await round(s,()=>wait,()=>plan([2,2]));
  expect(s.workshop.rejections.at(-1).message).toBe('LIFE_WORKSHOP_TOOL_UNAVAILABLE');
  expect(s.cash).toEqual(before.cash);expect(s.raw).toEqual(before.raw);expect(s.tools).toEqual({});
  await expect(industryTurn(s,s.next-1,{book:workshopBook,policy:()=>wait,research:{peerPolicy:()=>wait}})).rejects.toThrow('LIFE_WORKSHOP_NOT_DUE');
  await expect(industryTurn(s,s.next)).rejects.toThrow('LIFE_WORKSHOP_RESEARCH_REQUIRED');
  s=await round(s,view=>{expect(view.rejection).toBe('LIFE_WORKSHOP_PROPOSAL_INVALID');return plan([1,1]);},()=>wait);
  expect(s.sold.bracket).toBe(4);
  expect(s.history.at(-1).elapsed).toBe(s.history.at(-1).manual);
  let t=reset();t=await round(t,()=>plan([2,2]),()=>wait);const first=t.history[0];
  t=await round(t,()=>wait,()=>wait);
  t=await round(t,()=>({action:'publish',job:first.job,minQuantity:2,maxQuantity:4}),()=>wait);
  const id=t.workshop.findings[0].id;
  const drift=structuredClone(workshopBook);drift.blank.ticks++;
  t=await round(t,()=>wait,()=>({action:'retest',finding:id,quantity:4}),drift);
  expect(t.workshop.rejections.at(-1).message).toBe('LIFE_FINDING_SCOPE_OR_REVIEW');
  expect(t.history).toHaveLength(1);
  let u=reset();u=await round(u,()=>plan([2,2]),()=>wait);const d=u.history[0];
  u=await round(u,()=>wait,()=>wait);
  u=await round(u,()=>({action:'publish',job:d.job,minQuantity:1,maxQuantity:4}),()=>wait);
  u=await round(u,()=>wait,()=>({action:'retest',finding:u.workshop.findings[0].id,quantity:1}));
  expect(u.workshop.findings[0].counterexample).toBeDefined();
  expect(industryPerspective(u).workshop.findings).toEqual([]);
  expect(industryPerspective(u,B).workshop.findings[0].status).toBe('disputed');
});
it('a verified layout is not a universal claim: an outside-range actual order does not falsely extend or dispute it',async()=>{
  let s=reset();
  s=await round(s,()=>sample(),()=>wait);
  const j=s.history[0];
  s=await round(s,()=>wait,()=>wait);
  s=await round(s,()=>({action:'publish',job:j.job,minQuantity:2,maxQuantity:4}),()=>wait);
  const id=s.workshop.findings[0].id;
  s=await round(s,()=>wait,()=>({action:'retest',finding:id,quantity:3}));
  const proof=s.workshop.findings[0].replication;
  s=await round(s,()=>({action:'apply',finding:id,quantity:1}),()=>wait);
  expect(s.workshop.rejections.at(-1).message).toBe('LIFE_FINDING_SCOPE_OR_REVIEW');
  s=await round(s,()=>wait,()=>plan([2,2],1));
  const actual=s.history.at(-1);
  expect(actual.quantity).toBe(1);expect(actual.workTicks).toBe(actual.manual);
  expect(actual.finding).toBeUndefined(); // real direct work, not attributed to the claim
  expect(s.workshop.findings[0].replication).toBe(proof);
  expect(s.workshop.findings[0].counterexample).toBeUndefined();
  assertLedger(s);
});
it('offers native function parameters and a bounded JSON compatibility path without computing any result',async()=>{
  const env={AGENTSCAPE_TEST_LLM_BASE_URL:'http://127.0.0.1:9',AGENTSCAPE_TEST_LLM_API_KEY:'test',AGENTSCAPE_TEST_LLM_MODEL:'fixture',LIFE_TOOL_MODE:'native'};
  const bodies=[];
  const policy=industryResearchPolicy(env,undefined,async(_,opts)=>{
    const body=JSON.parse(opts.body);bodies.push(body);
    if(bodies.length===1)return new Response('unsupported tools',{status:400});
    return new Response(JSON.stringify({choices:[{message:{content:'{"action":"wait"}'},finish_reason:'stop'}]}),{status:200});
  });
  // This exercises only a mock transport, not a real endpoint.
  expect(await policy({role:'independent-workshop'})).toEqual(wait);
  expect(bodies[0].tools.map(t=>t.function.name)).toEqual(['wait','produce','sample','publish','retest','apply']);
  expect(bodies[1].tools).toBeUndefined();
});
