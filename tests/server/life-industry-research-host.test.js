import {it,expect} from 'vitest';
import {factoryEpisode} from '../../examples/open-resident/factory.mjs';
const A='life_resident_a',produce=lanes=>({action:'produce',product:'bracket',quantity:4,lanes});
it('commits the same independent workshop through the real Life host and restores private and reproduced knowledge',async()=>{
  const result=await factoryEpisode({target:16,turnLimit:12,
    policyA:view=>{
      const own=view.ownJobs.find(j=>j.kind==='sample'),f=view.findings.find(f=>f.author===A);
      if(!own)return {action:'sample',product:'bracket',quantity:2,lanes:[2,2]};
      if(!f)return {action:'publish',job:own.job,minQuantity:2,maxQuantity:4};
      return {action:'apply',finding:f.id,quantity:4};
    },
    policyB:view=>{
      const f=view.findings[0];
      return f?{action:f.status==='candidate'?'retest':'apply',finding:f.id,quantity:4}:produce([1,1]);
    }});
  expect(result.requests).toBe(0);
  expect(result.turns[0].job.kind).toBe('sample');
  expect(result.turns[0].public.findings).toEqual([]);
  expect(result.turns[1].readerB.findings).toEqual([]);
  expect(result.turns[2].public.findings).toEqual([]);
  expect(result.turns[2].readerB.findings[0].status).toBe('candidate');
  expect(result.turns[3].public.findings[0].status).toBe('reproduced');
  expect(result.totals.sold).toBe(16);
  expect(result.totals.reused).toBe(2);
  expect(result.state.cash.life_resident_a+result.state.cash.life_resident_b+result.state.market).toBe(1620);
  const p=result.views.find(v=>v.view.actor===A&&v.view.minute===result.turns[2].minute);
  expect(p.view.ownJobs[0].job).toBe(result.turns[0].job.job);
},90000);
