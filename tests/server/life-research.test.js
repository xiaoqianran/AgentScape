import {it,expect} from 'vitest';
import {researchExample} from '../../examples/open-resident/research.mjs';
import {groundQuestion,researchView,recordResearch,validateResearch,canRetest,worldKnowledge} from '../../apps/life/domain/residents/ResidentResearch.mjs';
import {openDecision} from '../../apps/life/domain/residents/ResidentExploration.mjs';

it('persists grounded research, reproduces on another body, and withdraws after an independent measured miss',async()=>{
  const {trials,status}=await researchExample();
  expect(status).toBe('disputed');
  expect(trials.replication.after-trials.replication.before).toBeGreaterThan(.25);
  expect(trials.counterexample.after-trials.counterexample.before).toBeLessThan(.25);
},30000);

const a='life_resident_a',b='life_resident_b',world=crypto.randomUUID(),key=()=>crypto.randomUUID();
const steps=[{slot:0,partName:'wheel',name:'turn'}];
const question={question:'How far can it move?',fromMinute:1};
const event={minute:1,action:'explore',status:'blocked',journey:{target:[1,2]}};
const predicted={step:0,minDelta:.25,joint:'revolute'};
const investigate={study:groundQuestion(question,[event])};
function run(command,target,before,after){
  return {...command,procedure:{measurement:()=>({targets:[target],before,after}),learn:{name:'nudge'}},
    receipt:{steps,jobs:['job_'+key()]}};
}
function candidate(){
  const book=recordResearch(undefined,world,a,5,investigate);
  return recordResearch(book,world,a,10,run({publish:predicted},'wheel_a',0,.33));
}

it('distinguishes failed execution, wrong prediction and genuinely confirmed operation',()=>{
  const book=candidate(),f=book.findings[0],trial={retest:f.id};
  expect(canRetest(f,a,['new'])).toBe(false);
  expect(canRetest(f,b,['wheel_a'])).toBe(false);
  expect(canRetest(f,b,['wheel_b'])).toBe(true);
  const inconclusive=recordResearch(book,world,b,20,{...trial,receipt:{steps},procedure:{measurement:()=>undefined}});
  expect(inconclusive.findings).toEqual(book.findings);
  expect(researchView(inconclusive,b,true).lastTest.outcome).toBe('inconclusive');
  const miss=recordResearch(inconclusive,world,b,30,run(trial,'wheel_b',3.10,-3.10));
  expect(miss.findings[0].counterexample).toBeDefined();
  expect(worldKnowledge(miss)).toEqual([]); // A disputed but never-reproduced proposal was never public.
  expect(researchView(miss,b,true).lastTest.delta).toBeCloseTo(.0831853,5);
  const revision=recordResearch(miss,world,a,40,run({publish:{...predicted,minDelta:.06},revises:f.id},'wheel_a',0,.12));
  expect(revision.findings[1].revises).toBe(f.id);
  expect(researchView(revision,b).findings.map(f=>f.status)).toEqual(['disputed','candidate']);
  expect(researchView(revision,a)).not.toHaveProperty('question');
  expect(researchView(revision,a,true).question).toBe(question.question);
});

it('requires an own genuine observation and rejects self-replication, made-up outcome fields and unrelated revisions',()=>{
  const book=candidate(),f=book.findings[0],procedure={prepare:()=>({})};
  const view={actions:['wait'],minute:12,exploration:{research:researchView(book,a,true)}};
  const read=input=>openDecision(view,input,procedure,book,[event]);
  expect(read({actionId:'wait',study:question}).study.origin).toMatchObject({minute:1,point:[1,2]});
  expect(read({actionId:'wait',study:{...question,fromMinute:123}})).toBeNull();
  expect(groundQuestion(question,[{...event,action:'wait',status:'verified'}])).toBeNull();
  expect(read({retest:f.id,targets:['wheel_b']})).toBeNull();
  const submit={trySteps:[{target:'wheel_a',name:'turn',partName:'wheel'}],learnAs:'turn',publish:predicted};
  expect(read({...submit,verified:true})).toBeNull();
  expect(read({...submit,revises:f.id})).toBeNull();
  expect(openDecision({...view,exploration:{}},submit,procedure)).toBeNull();
});

it('rejects wrong-world, future, duplicated and non-independent receipts on reopen',()=>{
  const book=candidate(),f=book.findings[0];
  const confirmed=recordResearch(book,world,b,20,run({retest:f.id},'other',0,.3));
  expect(()=>validateResearch(confirmed,world,20)).not.toThrow();
  expect(()=>validateResearch(confirmed,key(),20)).toThrow();
  expect(()=>validateResearch(confirmed,world,19)).toThrow();
  for(const field of ['jobs','actor','targets']){
    const forged=structuredClone(confirmed);forged.findings[0].replication[field]=f.demonstration[field];
    expect(()=>validateResearch(forged,world,100)).toThrow();
  }
});

it('keeps independently tested evidence when a resident repeatedly submits new hypotheses',()=>{
  let book=candidate();
  const id=book.findings[0].id;
  book=recordResearch(book,world,b,20,run({retest:id},'other',0,.3));
  for(let t=21;t<35;t++)book=recordResearch(book,world,a,t,run({publish:predicted},'wheel_a',0,.3));
  expect(book.findings).toHaveLength(9);
  expect(worldKnowledge(book).map(f=>f.id)).toEqual([id]);
});

it('never evicts a reproduced or disputed result at capacity, and still admits counterevidence',()=>{
  let book=recordResearch(undefined,world,a,5,investigate),oldest;
  const limit=researchView(book,a,true).publication.capacity;
  for(let i=0;i<limit;i++){
    const t=10+i*2;
    book=recordResearch(book,world,a,t,run({publish:predicted},'wheel_a',0,.3));
    const f=book.findings.at(-1);oldest??=f.id;
    book=recordResearch(book,world,b,t+1,run({retest:f.id},'independent',0,.3));
  }
  const actorView=researchView(book,a,true);
  expect(actorView.publication.open).toBe(false);
  const view={actions:['wait'],minute:100,exploration:{research:actorView}};
  const submit={trySteps:[{target:'wheel_a',name:'turn',partName:'wheel'}],learnAs:'new',publish:predicted};
  expect(openDecision(view,submit,{prepare:()=>({})},book,[])).toBeNull();
  expect(book.findings[0].id).toBe(oldest);
  book=recordResearch(book,world,b,100,run({retest:oldest},'short',0,.02));
  expect(worldKnowledge(book)[0].status).toBe('disputed');
});

it('keeps all research commands out of ordinary open mode',()=>{
  const prepare=()=>{throw Error('must not bind without research config');};
  const ordinary={actions:['wait'],minute:9,exploration:{procedures:[],places:[]}};
  for(const input of [{actionId:'wait',study:question},{retest:key(),targets:['new']},
    {trySteps:[{target:'item',partName:'wheel',name:'turn'}],learnAs:'x',publish:predicted}])
    expect(openDecision(ordinary,input,{prepare})).toBeNull();
});
