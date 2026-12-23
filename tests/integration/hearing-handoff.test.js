import {expect,test} from 'vitest';
import {setImmediate} from 'node:timers/promises';
import {createHearingHandoff,handoffScenario} from '../../examples/hearing-handoff/world.js';
const A='west-operator',B='east-operator';
const observe=(f,actor,maxResults)=>f.host.scene.observeAgents({actorIds:[actor],view:'actor',...(maxResults?{maxResults}:{})}).observations[0];
async function run(f,actor,interaction){
  const api=f.host.scene,start=api.interact({actor,...interaction});
  for(let i=0;i<3600&&api.getJob(start.id).status==='running';i++){api.step();if(i%12===0)await setImmediate();else await Promise.resolve();}
  const job=await api.waitJob(start.id);expect(job.status,JSON.stringify(job)).toBe('succeeded');
  expect(job.result.verification.status).toBe('verified');return job;
}
const nav=(f,actor,position)=>run(f,actor,{action:'navigate',position});
const pickup=(f,actor,target)=>run(f,actor,{action:'invoke',target,name:'pickup',source:'native-physics',args:{}});
const place=(f,actor,target)=>run(f,actor,{action:'invoke',target,name:'place',source:'native-physics',args:{surfaceId:'top'}});
async function producer(f){
  const a=observe(f,A);
  const target=a.observations.find(o=>f.goal.includes(o.label)&&o.actionHints.some(h=>h.name==='pickup'));
  const tray=a.observations.find(o=>o.label==='西室交接台');
  expect(target).toBeTruthy();expect(tray).toBeTruthy();
  await pickup(f,A,target.id);await place(f,A,tray.id);
  await nav(f,A,a.origin);
  return target;
}
async function receiver(f,initial,target,listen=true){
  const marker=initial.observations.find(o=>o.label==='南端通道标记');
  expect(marker).toBeTruthy();
  const table=initial.observations.find(o=>o.label==='东室接收台');
  expect(table).toBeTruthy();
  if(listen){
    const heard=observe(f,B);
    expect(heard.sounds).toEqual(expect.arrayContaining([expect.objectContaining({category:'handoff.ready',occluded:true})]));
    expect(heard.observations.some(o=>o.id===target.id)).toBe(false);
    expect(heard.lastSeen.some(o=>o.id===target.id)).toBe(false);
  }
  await nav(f,B,[marker.position[0],0,4.25]);await nav(f,B,[-1.8,0,4.25]);
  await nav(f,B,[-1.8,0,.8]);
  const view=observe(f,B);
  const piece=view.observations.find(o=>f.goal.includes(o.label)&&o.actionHints.some(h=>h.name==='pickup'));
  expect(piece).toBeTruthy();
  await pickup(f,B,piece.id);
  const carrying=observe(f,B);
  expect(carrying.heldObject).toBe(piece.id);
  const memory=carrying.lastSeen.find(o=>o.label==='东室接收台');
  expect(memory?.locationStatus).toBe('unconfirmed');
  const [x,,z]=memory.lastSeenPosition;
  await nav(f,B,[x,0,z+2.2]);
  await nav(f,B,[x,0,z+1.25]);
  const destination=observe(f,B).observations.find(o=>o.id===table.id);
  expect(destination).toBeTruthy();
  await place(f,B,destination.id);
}
test.each([1,2,701,702])('two actors complete acoustic handoff with independent temporal conditions, seed %i',async seed=>{
  const f=await createHearingHandoff({seed});
  try{
    const initial=observe(f,B);
    expect(initial.sounds).toEqual([]);
    expect(initial.observations.some(o=>handoffScenario(seed).pieces.some(p=>p.id===o.id))).toBe(false);
    const target=await producer(f);
    await receiver(f,initial,target);
    expect(f.verify().value).toMatchObject({status:'world-accepted',verifiedCount:6,failedCount:0});
  }finally{f.close();}
},30000);
test('same final physical success without pre-pickup hearing cannot pass temporal evaluator',async()=>{
  const f=await createHearingHandoff({seed:702});
  try{
    const initial=observe(f,B);
    const target=await producer(f);
    // Expire the signal before the receiver takes even its first sensory reading.
    for(let i=0;i<2420;i++)f.host.scene.step();
    await receiver(f,initial,target,false);
    const report=f.verify().value;
    expect(report.checks.find(x=>x.id==='final-delivery').verified).toBe(true);
    expect(report.checks.find(x=>x.id==='receiver-heard-before-departure-and-pickup').verified).toBe(false);
    expect(report.status).toBe('world-incomplete');
  }finally{f.close();}
},30000);

test('departing early and then returning before the signal does not erase the violation',async()=>{
  const f=await createHearingHandoff({seed:701});
  try{
    const initial=observe(f,B);
    await nav(f,B,[initial.origin[0]+.75,0,initial.origin[2]]);
    await nav(f,B,initial.origin);
    const target=await producer(f);
    await receiver(f,initial,target);
    const report=f.verify().value;
    expect(report.checks.find(x=>x.id==='final-delivery').verified).toBe(true);
    expect(report.audit.receiverDeparted).toBeLessThan(report.audit.receiverHeard);
    expect(report.checks.find(x=>x.id==='receiver-heard-before-departure-and-pickup').verified).toBe(false);
    expect(report.status).toBe('world-incomplete');
  }finally{f.close();}
},30000);
