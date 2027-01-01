import {it,expect} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {researchScenario} from '../../examples/open-resident/research.mjs';
import {groundQuestion,researchSources,researchView,validateResearch,recordResearch} from '../../apps/life/domain/residents/ResidentResearch.mjs';
import {openProposalTools} from '../../apps/life/domain/residents/ResidentExploration.mjs';

const a='life_resident_a',b='life_resident_b',wait={actionId:'wait'};
const steps=(view,operation,index=0)=>{
  const visible=view.exploration.visible.filter(o=>o.operations?.some(s=>s.name===operation)).sort((x,y)=>x.position[0]-y.position[0]);
  const o=visible.at(index);
  expect(o,'Expected a visible, independently admitted experiment target').toBeDefined();
  const op=o.operations.find(s=>s.name===operation);
  return {target:o.id,partName:op.partName,name:op.name};
};
// A deterministic test policy, identical in the problem/control worlds. Its
// choice to study depends on measured unmet range, not a branch on scenario.
// The phases below exercise executor/persistence paths; they aren't prompts or
// evidence of autonomous language-model motivation.
async function comparison(goalScenario,run){
  installHeadlessAssetIO();
  const directory=await mkdtemp(join(tmpdir(),'life-research-motivation-')),principal={},player={},readerB={};
  const {objects,affordances,commitments}=researchScenario({goalScenario});
  let minute=0,phase='goal',viewA,viewB;
  const policy=view=>{
    viewA=view;
    const r=view.exploration.research,g=r.goalOutcomes?.[0];
    if(phase==='goal')return {actionId:view.exploration.goals[0].action};
    if(phase==='work')return {actionId:view.actions.includes('work_cafe')?'work_cafe':'wait'};
    if(phase==='home')return {actionId:view.actions.includes('home')?'home':view.actions.includes('rest')?'rest':'wait'};
    if(phase==='rest')return {actionId:view.actions.includes('rest')?'rest':'wait'};
    if(g?.met===false){
      if(phase==='study')return {...wait,study:{fromMinute:g.minute,question:`Why does ${g.id} remain below its target after a verified action?`},
        intention:{goal:'Understand the unmet working range'}};
      if(phase==='restoreView')return {moveTo:[-11,5]};
      if(phase==='face')return {moveTo:[-11,3.6]};
      if(phase==='ordinary')return {trySteps:[steps(view,'open')]};
      if(phase==='close')return {trySteps:[steps(view,'close')]};
      if(phase==='publish')return {trySteps:[steps(view,'open')],learnAs:'working travel',
        publish:{step:0,joint:g.joint,minDelta:g.min-g.before}};
      if(phase==='abandon')return {...wait,study:null,intention:null};
    }
    return wait;
  };
  const peerPolicy=view=>{
    viewB=view;const r=view.exploration.research,paper=r.findings[0];
    if(phase==='peerReturn')return {moveTo:[11,5]};
    if(phase==='peerFace')return {moveTo:[11,3.6]};
    if(!paper)return wait;
    if(phase==='publish')return {retest:paper.id,targets:[steps(view,'open').target]};
    if(phase==='challenge')return {retest:paper.id,targets:[steps(view,'open',-1).target]};
    return wait;
  };
  const open=fn=>withResidentShiftHost({directory,principal,playerPrincipal:player,grants:new Map([[readerB,b]]),
    worldId:'motivation-check',ownerId:'owner',now:()=>1700000000000+minute*60000,pollMs:999999,
    autonomy:{openEnded:true,policy,research:{peerPolicy},affordances,commitments}},fn);
  const wake=async(host,at,mode='idle')=>{minute=at;phase=mode;await host.wake(principal);return host.observe(principal);};
  try{await run({open,wake,objects,views:()=>({A:viewA,B:viewB}),principal,player,readerB});}
  finally{await rm(directory,{recursive:true,force:true});}
}

it('same layout and goal: actual short travel makes a persistent goal gap, not failed action or automatic motive',async()=>{
  const outcomes=[];
  for(const scenario of ['control','problem'])await comparison(scenario,async({open,wake,views})=>{
    let observation,initialView;
    await open(async host=>{
      const s=await wake(host,0,'goal'),e=s.autonomy.history.at(-1);
      const c=s.autonomy.commitments.entries[0];observation=c.observation;
      expect(e.status).toBe('verified');expect(e.use.jobs).toEqual([observation.job]);
      expect(s.research?.questions??[]).toEqual([]);
      initialView=structuredClone(views().A);
      const offered=initialView.exploration.goals[0];
      expect(offered).toMatchObject({min:.35,max:.48,daysAchieved:0,observed:{coordinate:0,joint:'prismatic',rangeMet:false}});
      for(let i=1;i<=9;i++)await wake(host,i*60);
      const current=await wake(host,600);
      expect(current.autonomy.history.some(x=>x.minute===0)).toBe(false);
      expect(current.autonomy.commitments.entries[0].observation).toEqual(observation);
    });
    await open(async host=>{
      const s=await wake(host,1440,'study'),r=views().A.exploration.research;
      expect(r.goalOutcomes[0]).toMatchObject({minute:0,after:observation.after,min:.35,max:.48});
      expect(views().B.exploration.research).not.toHaveProperty('goalOutcomes');
      expect(JSON.stringify(views().B)).not.toContain(observation.job);
      outcomes.push({observation,initialView,met:r.goalOutcomes[0].met,question:s.research?.questions[0],
        needs:{energy:s.autonomy.energy,enjoyment:s.autonomy.enjoyment,balance:s.autonomy.balance}});
      if(scenario==='problem'){
        expect(s.research.questions[0].origin.goal).toEqual(observation);
        expect(s.research.questions[0].origin.minute).toBe(0);
        expect(s.research.findings).toEqual([]);
      }else expect(s.research?.questions??[]).toEqual([]);
    });
  });
  expect(outcomes[0].met).toBe(true);expect(outcomes[0].observation.after).toBeGreaterThan(.35);
  expect(outcomes[1].met).toBe(false);expect(outcomes[1].observation.after).toBeLessThan(.12);
  expect(outcomes[0].question).toBeUndefined();expect(outcomes[1].question).toBeDefined();
  expect(outcomes[0].initialView).toEqual(outcomes[1].initialView);
  expect(outcomes[0].needs).toEqual(outcomes[1].needs); // study earns nothing
},30000);

it('ordinary physical samples survive history rotation, then a supported study can create, reproduce, dispute and abandon a finding',()=>comparison('problem',async({open,wake,views,player,objects})=>{
  let measured;
  await open(async host=>{
    await wake(host,0,'goal');await wake(host,60,'study');
    // The useful target is a purpose-bound asset. Only the separately
    // admitted experimental asset may be used by bare trySteps.
    const v=views().A.exploration.visible.find(x=>x.id===objects[0].id);
    expect(v?.operations??[]).toEqual([]);
    await wake(host,120,'restoreView');await wake(host,180,'face');
    const s=await wake(host,240,'ordinary'),trial=s.autonomy.history.at(-1);
    expect(trial).toMatchObject({action:'experiment',status:'verified'});
    expect(trial.procedure.jobs).toHaveLength(1);
    expect(trial.procedure.samples).toHaveLength(1);
    measured=trial.procedure.samples[0];
    expect(measured).toMatchObject({target:objects[1].id,joint:'prismatic'});expect(measured.before).toBeCloseTo(0,5);
    expect(measured.after).toBeGreaterThan(.35);
    expect(s.research.findings).toEqual([]); // ordinary evidence isn't a publish
    for(let i=5;i<=14;i++)await wake(host,i*60);
    const view=views().A.exploration.research;
    expect(view.trials.find(t=>t.minute===240).samples[0].delta).toBeCloseTo(measured.after,5);
    expect(views().B.exploration.research).not.toHaveProperty('trials');
  });
  await open(async host=>{
    const s=await wake(host,1440,'home'),r=views().A.exploration.research;
    expect(r.trials.find(t=>t.minute===240).samples[0].after).toBe(measured.after);
    expect(s.autonomy.history.some(e=>e.minute===240)).toBe(false);
    expect(s.research.questions[0].origin.goal.after).toBeLessThan(.12);
    const origin=groundQuestion({fromMinute:240,question:'Compare the working travel'},researchSources(s.research,a,s.autonomy));
    expect(origin.origin.samples[0]).toEqual(measured);
    // The author chooses to try a learned/useful procedure, not declare a result.
    await wake(host,1500,'rest');await wake(host,1560,'restoreView');await wake(host,1620,'face');await wake(host,1680,'close');
    await wake(host,1740,'home');await wake(host,1800,'rest');await wake(host,1860,'restoreView');await wake(host,1920,'face');
    const recreated=await wake(host,1980,'publish'),paper=recreated.research.findings[0];
    expect(paper?.replication).toBeDefined();
    expect(paper.demonstration.actor).toBe(a);expect(paper.replication.actor).toBe(b);
    expect(paper.demonstration.targets[0]).not.toBe(paper.replication.targets[0]);
    expect(paper.question.origin.goal.after).toBeLessThan(.12);
    expect(host.observe(player).knowledge[0].status).toBe('reproduced');
    await wake(host,2040,'peerReturn');await wake(host,2100,'peerFace');
    const refuted=await wake(host,2160,'challenge');
    const disputed=refuted.research.findings[0];
    expect(disputed.counterexample).toBeDefined();
    expect(disputed.counterexample.after-disputed.counterexample.before).toBeLessThan(.12);
    expect(host.observe(player).knowledge[0].status).toBe('disputed');
    const abandoned=await wake(host,2220,'abandon');
    expect(abandoned.research.questions.some(q=>q.actor===a)).toBe(false);
    expect(abandoned.research.findings[0].question.origin.goal).toBeDefined();
  });
}),30000);

it('an actual unmet goal does not require study: resident can earn income instead',()=>comparison('problem',async({open,wake})=>{
  await open(async host=>{
    await wake(host,0,'goal');
    const s=await wake(host,60,'work');
    expect(s.autonomy.history.at(-1)).toMatchObject({action:'work_cafe',source:'model',status:'verified'});
    expect(s.autonomy.balance).toBeGreaterThan(0);
    expect(s.research?.questions??[]).toEqual([]);
    expect(s.autonomy.commitments.entries[0].observation.after).toBeLessThan(.12);
  });
}),20000);

it('cannot cite another resident’s trial or a satisfied range; retained evidence remains bounded and validated',()=>{
  const W=crypto.randomUUID(),job='job_'+crypto.randomUUID(),sample={step:0,target:'device',joint:'prismatic',before:0,after:.4};
  const book={worldKey:W,questions:[],findings:[],trials:[{actor:b,minute:1,receipt:{steps:[{slot:0,name:'open',partName:'lift'}],jobs:[job],samples:[sample]}}]};
  const state={history:[],commitments:{entries:[{id:'target',observation:{minute:2,action:'use:device:raise@1.0.0',
    joint:'prismatic',before:0,after:.4,min:.35,max:.48,job:'job_'+crypto.randomUUID()}}]}};
  expect(()=>validateResearch(book,W,3)).not.toThrow();
  expect(groundQuestion({fromMinute:1,question:'foreign'},researchSources(book,a,state))).toBeNull();
  expect(groundQuestion({fromMinute:2,question:'Already met'},researchSources(book,a,state))).toBeNull();
  const v={actions:['wait'],minute:3,history:[],exploration:{research:researchView(book,a,true,state),visible:[],places:[]}};
  expect(openProposalTools(v)[0].schema.safeParse({actionId:'wait',study:{fromMinute:2,question:'x'}}).success).toBe(false);
  const invalid=structuredClone(book);invalid.trials[0].receipt.samples[0].step=4;
  expect(()=>validateResearch(invalid,W,3)).toThrow();
});

it('repeated ordinary trials cannot flood the context or immediately erase a different comparable binding',()=>{
  const W=crypto.randomUUID();
  const receipt=target=>({steps:[{slot:0,name:'open',partName:'lift'}],jobs:['job_'+crypto.randomUUID()],
    samples:[{step:0,target,joint:'prismatic',before:0,after:target==='other'?.1:.4}]});
  let book=recordResearch(undefined,W,a,0,{receipt:receipt('other')});
  for(let at=1;at<=24;at++)book=recordResearch(book,W,a,at,{receipt:receipt('repeated')});
  expect(book.trials).toHaveLength(3);
  expect(book.findings).toEqual([]);expect(book.questions).toEqual([]);
  const trials=researchView(book,a,true).trials;
  expect(trials.map(t=>t.samples[0].target)).toEqual(['other','repeated','repeated']);
  expect(groundQuestion({fromMinute:0,question:'Why different?'},researchSources(book,a,{history:[]})).origin.samples[0].after).toBe(.1);
});
