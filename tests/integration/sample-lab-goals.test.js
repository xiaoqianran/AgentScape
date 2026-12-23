import {expect,test} from 'vitest';
import {setImmediate} from 'node:timers/promises';
import {createSampleLab,sampleLabScenario} from '../../examples/sample-lab/world.js';
async function execute(f,interaction){
  const api=f.host.scene,start=api.interact({actor:f.actor,...interaction});
  for(let i=0;i<2400&&api.getJob(start.id).status==='running';i++){
    api.step();if(i%12===0)await setImmediate();else await Promise.resolve();
  }
  expect(api.getJob(start.id).status).not.toBe('running');
  const job=await api.waitJob(start.id);
  expect(job.status,JSON.stringify(job)).toBe('succeeded');
  expect(job.result.verification.status).toBe('verified');
  return job;
}
async function register(f,wrong=false){
  const goal=f.criteria;
  const on=goal.find(g=>g.id==='correct-specimen-on-destination');
  const selected=wrong?goal.find(g=>g.id==='untargeted-specimen-on-original-rack').subject:on.subject;
  const scanner=goal.find(g=>g.id==='verified-registration').targetId;
  const api=f.host.scene;
  expect(api.inspect(scanner,{actor:f.actor}).capabilities.find(c=>c.name==='register').available).toBe(false);
  await execute(f,{action:'invoke',target:selected,source:'native-physics',name:'pickup'});
  await execute(f,{action:'invoke',target:on.object,source:'native-physics',name:'place',args:{surfaceId:'top'}});
  const state=api.inspect(scanner,{actor:f.actor}).state;
  expect(state.loadedSpecimen).toBe(selected);
  await execute(f,{action:'navigate',position:state.approach});
  await execute(f,{action:'invoke',target:scanner,name:'register',source:'project',args:{specimenId:selected}});
  return f.verify();
}
test('seeded benchmark fixes its rubric before actions and varies goals, opaque identities and layout',()=>{
  const first=sampleLabScenario(9247);
  expect(sampleLabScenario(9247)).toEqual(first);
  const variants=Array.from({length:20},(_,i)=>sampleLabScenario(i+1));
  expect(new Set(variants.map(v=>v.goal)).size).toBe(4);
  expect(new Set(variants.map(v=>v.samples[0].z)).size).toBe(2);
  expect(new Set(variants.map(v=>v.samples[0].id)).size).toBe(20);
});
const physicalVariants=new Map();
for(let seed=1;seed<=128&&physicalVariants.size<8;seed++){
  const task=sampleLabScenario(seed),criterion=task.criteria[0];
  const sample=task.samples.find(s=>s.id===criterion.subject),station=task.stations.find(s=>s.id===criterion.object);
  const key=sample.label+'/'+station.label+'/'+(sample.z===station.z?'same aisle':'cross aisle');
  if(!physicalVariants.has(key))physicalVariants.set(key,seed);
}
test('physical test seeds cover all four goal pairs on both relative layouts',()=>expect(physicalVariants.size).toBe(8));
for(const [variant,seed] of physicalVariants)test('complete a seed-specific natural goal with real carry, solver support and registration '+variant+' seed '+seed,async()=>{
  const f=await createSampleLab({seed});
  try{
    expect(f.verify().verification.status).toBe('unverified');
    const result=await register(f);
    expect(result.value,JSON.stringify(result.value)).toMatchObject({status:'world-accepted',verifiedCount:6,failedCount:0});
    expect(result.value.checks.find(c=>c.id==='correct-specimen-on-destination')).toMatchObject({verified:true,evidenceKind:'solver-contact+spatial-geometry'});
  }finally{f.close();}
},30000);
test('valid physical actions on the wrong sample cannot satisfy the independent natural-goal rubric',async()=>{
  const f=await createSampleLab({seed:9247});
  try{
    const result=await register(f,true);
    expect(result.value.status).toBe('world-incomplete');
    expect(result.value.checks.find(c=>c.id==='verified-registration').verified).toBe(true);
    for(const id of ['correct-specimen-on-destination','correct-specimen-registered','untargeted-specimen-on-original-rack'])
      expect(result.value.checks.find(c=>c.id===id).verified).toBe(false);
  }finally{f.close();}
},30000);
