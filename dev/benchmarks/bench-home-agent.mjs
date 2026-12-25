import {mkdir, writeFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {goals,variants,matchesExpected} from './home-agent-goals.mjs';
import {openBenchmarkCases} from './home-agent-cases.mjs';
import {referencePolicy} from './home-agent-policy.mjs';
import {runHomeEpisode} from '../../apps/agent-host/HomeEpisode.js';

const pool=await openBenchmarkCases(),rows=[];
try{
  for(const [goal,objective] of goals.entries())for(const variant of variants){
    if(process.env.HOME_BENCH_GOAL && String(goal)!==process.env.HOME_BENCH_GOAL)continue;
    let fixture;
    const row={goal,objective,variant,expected:variant==='unavailable'?'incomplete':'completed'};
    try{
      fixture=await pool.open({goal,variant});row.initial=await fixture.verify();
      if(row.initial.passed)throw Error('INVALID_FIXTURE_ALREADY_SATISFIED');
      const result=await runHomeEpisode({...fixture,decide:referencePolicy(),maxSteps:32,timeoutMs:90000});
      row.actual=result.status;row.code=result.code;row.steps=result.steps;row.trace=result.trace;row.final=await fixture.verify();
      row.matches=matchesExpected(row);
    }catch(e){row.actual='fixture-error';row.code=e.message;row.matches=false;}
    finally{await fixture?.close();}
    rows.push(row);console.log(JSON.stringify({goal,variant,actual:row.actual,expected:row.expected,code:row.code,steps:row.steps,reason:row.final?.reason}));
  }
}finally{await pool.close();}
const file=resolve(process.argv[2]||'.tmp/home-agent-benchmark.json');
await mkdir(dirname(file),{recursive:true});
await writeFile(file,JSON.stringify({schema:'agentscape.home-bench.v1',policy:'public-observation-rule-baseline',modelUsed:false,rows},null,2)+'\n');
if(rows.some(row=>!row.matches))process.exitCode=1;
