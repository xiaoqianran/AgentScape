import {expect,it} from 'vitest';
import {valueEpisode} from '../../examples/open-resident/value.mjs';
const A='life_resident_a',B='life_resident_b',wait={actionId:'wait'};
const sample='unit_7f18',lot='unit_22be',reference='unit_948c';
const opening=id=>'use:'+id+':reveal_silhouette@1.0.0';
const step=(view,id,name)=>{
  const object=view.exploration.visible.find(o=>o.id===id),op=object?.operations?.find(o=>o.name===name);
  return op?{target:id,name,partName:op.partName}:null;
};
// All fixture strategy branches use only actual resident observations. The
// hidden stroke is supplied to the world builder, never to the policy.
function control(strategy){
  const positions=new Map();let selected,minimum;
  return view=>{
    if(!view.exploration)return {actionId:view.actions[0]};
    const {research,visible,position}=view.exploration;
    for(const o of visible)positions.set(o.id,o.position);
    minimum??=view.exploration.goals?.[0]?.min;
    const prior=research.goalOutcomes?.[0];
    if(prior?.met)return wait;
    const approach=id=>{
      if(!positions.has(id))return wait;
      const last=view.history.at(-1);
      if(last?.action==='explore'&&last.status==='blocked')return {moveTo:[position[0],3.6]};
      const [x,z]=positions.get(id),dx=position[0]-x,dz=position[1]-z,n=Math.hypot(dx,dz);
      return n>1.5?{moveTo:[x+dx/n*1.2,z+dz/n*1.2]}:{moveTo:[x,z+2.3]};
    };
    const trial=research.trials?.find(t=>t.samples?.some(s=>s.target===sample));
    if(strategy==='diagnostic'&&!trial){
      const op=step(view,sample,'open');
      return op?{trySteps:[op]}:approach(sample);
    }
    selected??=strategy==='reference'?reference:strategy==='blind'?lot:trial.samples[0].after>=minimum?lot:reference;
    if(prior?.met===false&&prior.action===opening(lot))selected=reference;
    const goal=visible.find(o=>o.id===selected);
    return view.actions.includes(opening(selected))&&goal?.distance<2.2?{actionId:opening(selected)}:approach(selected);
  };
}
const mean=rows=>rows.reduce((n,x)=>n+x.outcome.physicalTicksUntilGoal,0)/rows.length;
function checkEpisode(s){
  expect(s.requests).toBe(0);
  expect(s.outcome.achieved).toBe(true);
  expect(s.outcome.physicalTicksUntilGoal).toBeGreaterThan(0);
  expect(s.commitments[0].days).toBe(1);
  const goal=s.turns.find(t=>t.A.goal?.status==='achieved').A;
  expect(goal.event.use.jobs).toHaveLength(3);
  expect(goal.goal.observation.job).toBe(goal.event.use.jobs.at(-1));
  expect(goal.goal.observation.physicsTicks).toBe(goal.event.physicsTicks);
  expect(goal.goal.observation.after).toBeGreaterThanOrEqual(.35);
  expect(goal.goal.observation.after).toBeLessThanOrEqual(.48);
  expect(s.balance).toBe(0); // the performance objective is not a fictional wage
  expect(s.questions).toEqual([]);expect(s.findings).toEqual([]);
}
for(const value of ['high','low'])it('actual information value: '+value+' diagnostic cost vs two deployment controls',async()=>{
  const results={};
  for(const strategy of ['diagnostic','reference','blind']){
    results[strategy]=[];
    for(const stroke of ['long','short']){
      const s=await valueEpisode({value,stroke,policy:control(strategy)});
      checkEpisode(s);results[strategy].push(s);
      const first=s.views.find(v=>v.actor===A).view;
      expect(first.exploration.goals).toHaveLength(2);
      expect(first.exploration.research.trials).toBeUndefined();
      for(const obj of first.exploration.visible)for(const op of obj.operations??[])expect(op.coordinate).toBeCloseTo(0,5);
      if(strategy==='diagnostic'){
        expect(s.outcome.sampleMeasuredBeforeGoal).toBe(true);
        expect(s.outcome.workingAction).toBe(opening(stroke==='long'?lot:reference));
        const origin=s.trials.find(t=>t.actor===A&&t.receipt.samples?.some(x=>x.target===sample));
        expect(origin.receipt.jobs).toHaveLength(1);
        const afterReopen=s.views.find(v=>v.actor===A&&v.minute===60).view;
        expect(afterReopen.exploration.research.trials[0].samples[0].after).toBe(origin.receipt.samples[0].after);
        expect(afterReopen.exploration.research.trials[0].physicsTicks).toBe(origin.receipt.physicsTicks);
      }else expect(s.trials).toEqual([]);
      if(strategy==='blind'&&stroke==='short'){
        const attempt=s.turns[0].A;
        expect(attempt.event.status).toBe('verified');
        expect(attempt.event.use.jobs).toHaveLength(3);
        expect(attempt.goal.status).toBe('incomplete'); // real work ≠ completed result
      }
    }
    // The hidden long/short conditions produce byte-for-byte equivalent
    // initial model context; there is no quote with oracle timing/stroke.
    expect(results[strategy][0].views.find(v=>v.actor===A).view).toEqual(results[strategy][1].views.find(v=>v.actor===A).view);
  }
  const means=Object.fromEntries(Object.entries(results).map(([k,rows])=>[k,mean(rows)]));
  console.log('LIFE_VALUE',value,means,Object.fromEntries(Object.entries(results).map(([k,rows])=>[k,rows.map(s=>s.outcome)])));
  if(value==='high'){
    // A near probe avoids the cost of a failed three-job preparation on a
    // bad lot. Good lots are cheaper without a probe. Actual route scheduling
    // varies across runs; report (do not force) a total-time advantage.
    const badProbe=results.diagnostic[1].turns[0].A.event;
    const wasted=results.blind[1].turns[0].A.event;
    expect(badProbe.physicsTicks).toBeLessThan(wasted.physicsTicks);
    expect(results.diagnostic[0].outcome.physicalTicksUntilGoal).toBeGreaterThan(results.blind[0].outcome.physicalTicksUntilGoal);
  }else expect(means.diagnostic).toBeGreaterThan(Math.min(means.reference,means.blind));
},240000);

it('a useful sample becomes a private grounded question and B measures a distinct sample independently',async()=>{
  const aPolicy=view=>{
    if(!view.exploration)return {actionId:view.actions[0]};
    const {research}=view.exploration;
    if(view.minute===0)return {trySteps:[step(view,sample,'open')]};
    if(view.minute===60)return {actionId:opening(lot),study:{fromMinute:0,question:'What is the repeatable travel of the lot X lift?'}};
    return wait;
  };
  const bPolicy=view=>{
    if(!view.exploration||view.minute!==0)return wait;
    expect(view.exploration.research.trials).toBeUndefined();
    const own=view.exploration.visible.find(o=>o.operations?.some(s=>s.name==='open'));
    return {trySteps:[step(view,own.id,'open')]};
  };
  const s=await valueEpisode({value:'high',stroke:'long',policy:aPolicy,peerPolicy:bPolicy});
  expect(s.outcome.achieved).toBe(true);
  const [a,b]=[A,B].map(actor=>s.trials.find(t=>t.actor===actor));
  expect(a.receipt.samples[0].after).toBeGreaterThan(.35);
  expect(b.receipt.samples[0].after).toBeGreaterThan(.35);
  expect(a.receipt.samples[0].target).not.toBe(b.receipt.samples[0].target);
  expect(a.receipt.jobs[0]).not.toBe(b.receipt.jobs[0]);
  expect(s.questions[0].origin.samples[0]).toEqual(a.receipt.samples[0]);
  expect(s.questions[0].origin.physicsTicks).toBe(a.receipt.physicsTicks);
  const bBefore=s.views.find(v=>v.actor===B&&v.minute===60).view;
  expect(JSON.stringify(bBefore)).not.toContain(s.questions[0].question);
  expect(bBefore.exploration.research.trials[0].samples[0].target).toBe(b.receipt.samples[0].target);
  // Two independent samples are private measurements, not a published claim.
  // life-research-motivation also exercises publication/reproduction/refutation.
  expect(s.findings).toEqual([]);
},90000);

it('a resident can choose ordinary paid work, with no automatic commitment or research reward',async()=>{
  const s=await valueEpisode({value:'high',stroke:'short',policy:view=>({actionId:view.minute===0?'work_cafe':view.actions.includes('wait')?'wait':view.actions[0]})});
  expect(s.balance).toBeGreaterThan(0);
  expect(s.outcome.achieved).toBe(false);
  expect(s.outcome.physicalTicksUntilGoal).toBeNull();
  expect(s.trials).toEqual([]);expect(s.questions).toEqual([]);expect(s.findings).toEqual([]);
},60000);
