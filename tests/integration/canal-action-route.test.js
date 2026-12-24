import {expect,test} from 'vitest';
import {setImmediate} from 'node:timers/promises';
import {createCanalStation} from '../../examples/canal-station/station.js';
const plan=(f)=>f.host.scene.diagnoseNavigation({actor:f.actor,position:f.station});
const actions=p=>p.actionRoute.legs.filter(leg=>leg.kind==='action').map(leg=>leg.target);
async function run(f,interaction){
  const api=f.host.scene,started=api.interact(interaction);
  for(let i=0;i<1800&&api.getJob(started.id).status==='running';i++){
    api.step();if(i%12===0)await setImmediate();else await Promise.resolve();
  }
  const job=api.getJob(started.id);
  expect(job.status,'job did not finish: '+JSON.stringify(job)).not.toBe('running');
  return await api.waitJob(started.id);
}
test('ordinary navigation cannot cross the two real gaps; shortest action chain selects the near shuttle',async()=>{
  const f=await createCanalStation();
  try{
    const before=f.host.scene.observe({actor:f.actor});
    const p=await plan(f);
    expect(p.current.reachable).toBe(false);
    expect(p.actionRoute).toMatchObject({reachable:true,executionVerified:false,optimalWithinSnapshot:true,availableLinks:3});
    expect(actions(p)).toEqual(['north-shuttle','east-shuttle']);
    expect(f.host.scene.observe({actor:f.actor}).actors).toEqual(before.actors);
    expect(f.shuttles.every(s=>s.read().revision===0)).toBe(true);
  }finally{f.close();}
},30000);
test('blocked near shuttle selects alternate and each replan continues only after verified physical arrival',async()=>{
  const f=await createCanalStation({blocked:['north-shuttle']});
  try{
    let p=await plan(f);
    expect(actions(p)).toEqual(['south-shuttle','east-shuttle']);
    const evidence=[];
    for(let i=0;i<10;i++){
      p=await plan(f);
      expect(p.actionRoute.reachable,JSON.stringify(p.actionRoute)).toBe(true);
      const next=p.actionRoute.recommendation;
      if(!next)break;
      const job=await run(f,next);
      expect(job.status,JSON.stringify(job)).toBe('succeeded');
      expect(job.result.verification.status,JSON.stringify(job)).toBe('verified');
      if(next.action==='invoke')evidence.push([next.target,job.result.value]);
    }
    expect(evidence.map(e=>e[0])).toEqual(['south-shuttle','east-shuttle']);
    const sample=await run(f,{action:'invoke',actor:f.actor,target:'sample-button',source:'project',name:'sample'});
    expect(sample.result.verification.status,JSON.stringify(sample)).toBe('verified');
    expect(f.host.scene.inspect('sample-button',{actor:f.actor}).state).toMatchObject({measured:true,travel:expect.closeTo(.075,3)});
  }finally{f.close();}
},30000);
test('blocked both alternatives cannot yield an invented route',async()=>{
  const f=await createCanalStation({blocked:['north-shuttle','south-shuttle']});
  try{
    const p=await plan(f);
    expect(p.actionRoute).toMatchObject({reachable:false,reason:'ACTION_ROUTE_NO_ROUTE',legs:[]});
    expect(p.current.reachable).toBe(false);
  }finally{f.close();}
},30000);
test('repositioned obstruction changes revision and stale crossing cannot execute',async()=>{
  const f=await createCanalStation();
  try{
    const p=await plan(f),leg=p.actionRoute.legs.find(l=>l.kind==='action');
    const shuttle=f.shuttles.find(s=>s.id===leg.target);
    shuttle.setBlocked(true);for(let i=0;i<6;i++)f.host.scene.step();
    shuttle.setBlocked(false);for(let i=0;i<6;i++)f.host.scene.step();
    const walk=await run(f,p.actionRoute.recommendation);
    expect(walk.status).toBe('succeeded');
    const job=await run(f,leg.interaction);
    expect(job.status).toBe('failed');
    expect(job.result.verification.status).not.toBe('verified');
    expect(job.result.diagnostics[0].code).toBe('SHUTTLE_ROUTE_STALE');
  }finally{f.close();}
},30000);

test('cancel partway through a crossing, retain the actor, then verify physical return to the original shore',async()=>{
  const f=await createCanalStation();
  try{
    const api=f.host.scene;
    const first=await plan(f);
    expect((await run(f,first.actionRoute.recommendation)).status).toBe('succeeded');
    const next=(await plan(f)).actionRoute.recommendation;
    const started=api.interact(next);
    for(let i=0;i<500;i++){
      api.step();if(i%12===0)await setImmediate();else await Promise.resolve();
      if(f.shuttles[0].read().position[2]>.22){api.cancelJob(started.id);break;}
    }
    const cancelled=await api.waitJob(started.id);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.result.verification.status).not.toBe('verified');
    expect(f.shuttles[0].read()).toMatchObject({state:'needs-recovery',owner:f.actor});
    const recover=await run(f,{action:'invoke',actor:f.actor,target:'north-shuttle',name:'recover',source:'project',args:{}});
    expect(recover.result.verification.status,JSON.stringify(recover)).toBe('verified');
    expect(f.shuttles[0].read()).toMatchObject({state:'ready',owner:null,last:{recovered:true}});
    expect(api.actors().agents[0].position[2]).toBeLessThan(-1.6);
    expect((await plan(f)).actionRoute.reachable).toBe(true);
  }finally{f.close();}
},30000);
test('maintenance interlock excludes a shuttle before solver sync and clears only after physical clearance',async()=>{
  const f=await createCanalStation();
  try{
    const {host,actor}=f,api=host.scene,shuttle=f.shuttles[0];
    const crossingAvailable=()=>api.inspect(shuttle.id,{actor}).actions.find(a=>a.name==='cross').available;
    const stopX=()=>host.world.physics.getPosition(shuttle.id+'-stop')[0];
    const tick=host.world.simulation.tick;
    expect(actions(await plan(f))).toEqual(['north-shuttle','east-shuttle']);
    expect(crossingAvailable()).toBe(true);
    expect(stopX()).toBe(-5.5);

    shuttle.setBlocked(true);
    expect(shuttle.read()).toMatchObject({blocked:true,revision:1});
    expect(host.world.simulation.tick).toBe(tick);
    expect(stopX()).toBe(-5.5); // old solver pose must not admit a maintenance route
    expect(crossingAvailable()).toBe(false);
    expect(actions(await plan(f))).toEqual(['south-shuttle','east-shuttle']);
    api.step();
    expect(stopX()).toBe(-2);
    expect(actions(await plan(f))).toEqual(['south-shuttle','east-shuttle']);

    shuttle.setBlocked(false);
    expect(shuttle.read()).toMatchObject({blocked:false,revision:2});
    expect(stopX()).toBe(-2); // physical obstacle still prevents crossing
    expect(crossingAvailable()).toBe(false);
    expect(actions(await plan(f))).toEqual(['south-shuttle','east-shuttle']);
    api.step();
    expect(stopX()).toBe(-5.5);
    expect(crossingAvailable()).toBe(true);
    expect(actions(await plan(f))).toEqual(['north-shuttle','east-shuttle']);
  }finally{f.close();}
},30000);
