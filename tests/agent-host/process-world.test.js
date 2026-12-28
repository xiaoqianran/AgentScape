import {beforeAll,it,expect} from 'vitest';
import {readFile} from 'node:fs/promises';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {compileProcessBlueprint,proposeProcessWorld} from '../../apps/agent-host/ProcessBlueprint.mjs';
import {openProcessWorld} from '../../apps/agent-host/ProcessWorld.mjs';
import {openScenePackage} from '../../application/scene/ScenePackage.js';

const source=JSON.parse(await readFile(new URL('../../examples/evolution/dew-workshop.json',import.meta.url),'utf8'));
let report;
const open=(candidate,policy=()=>true,resources={})=>openProcessWorld(candidate,{expectedDigest:candidate.digest,authorize:r=>r===candidate,allowUse:policy,...resources});
beforeAll(async()=>{installHeadlessAssetIO();report=await proposeProcessWorld('雾器修复间',{proposal:source});},60000);
it('accepts only an exact independently trialled data proposal, never self-authored success or executable grants',async()=>{
  expect(report.status).toBe('awaiting-approval');expect(report.trials.map(t=>t.trials.map(x=>x.passed))).toEqual([[true,true],[true,true]]);
  const invalid=structuredClone(source);invalid.links[1].bed=invalid.links[1].control;
  expect(()=>compileProcessBlueprint(invalid)).toThrow();
  expect(()=>compileProcessBlueprint({...source,success:true})).toThrow();
  await expect(open(structuredClone(report))).rejects.toThrow('PROCESS_APPROVAL_REQUIRED');
  await expect(openProcessWorld(report,{expectedDigest:report.digest,authorize:()=>false,allowUse:()=>true})).rejects.toThrow('PROCESS_APPROVAL_REQUIRED');
  const audited=[];const bad=await proposeProcessWorld('unknown grant',{proposal:{...source,grant:true},onCandidate:p=>audited.push(p)});
  expect(bad).toMatchObject({status:'rejected',reason:'PROCESS_SCHEMA_INVALID',usage:{calls:0,totalTokens:null}});
  expect(audited[0].grant).toBe(true);
});
it('uses both perceived capabilities, verifies independent same-bed measurements, restores without power or irrigation grants',async()=>{
  const session=await open(report);
  let readonly,fresh,starter,restored;
  try{
    const authored=(await session.scene.save()).value;starter=await openScenePackage(authored);
    expect(starter.snapshot().objects).toHaveLength(1+source.objects.length);
    const initial=await session.save();readonly=await session.reopen(initial,()=>false);
    expect(readonly.select()).toEqual([]);
    expect((await readonly.solve()).goal).toMatchObject({status:'incomplete',verified:false});
    fresh=await session.reopen(initial,()=>true);
    const used=await fresh.solve();expect(used.goal,JSON.stringify(used)).toMatchObject({status:'achieved',verified:true});
    expect(used.trace.filter(x=>x.verified).map(x=>x.need).sort()).toEqual(['moisture','warmth']);
    expect(used.trace.filter(x=>x.verified).every(x=>fresh.scene.getJob(x.jobs[0]).result.outcome.physicsVerified)).toBe(true);
    expect(used.read.energyJ).toBeGreaterThan(0);
    expect(2-used.read.tankL).toBeCloseTo(used.read.irrigationL,6);
    const checkpoint=await fresh.save();
    await expect(fresh.reopen(checkpoint)).rejects.toThrow('PROCESS_REBIND_REQUIRED');
    restored=await fresh.reopen(checkpoint,()=>false);
    expect(restored.read()).toMatchObject({deliveredW:0,irrigationEnabled:false,energyJ:used.read.energyJ});
    expect(restored.read().bedC).toBeCloseTo(used.read.bedC,6);
    expect(restored.read().soilL).toBeCloseTo(used.read.soilL,6);
    expect(restored.verify()).toMatchObject({verified:false,status:'already-satisfied'});
    const after=restored.step(30);
    expect(after.tankL).toBeCloseTo(used.read.tankL,8);expect(after.energyJ).toBe(used.read.energyJ);
  }finally{restored?.close();starter?.close();fresh?.close();readonly?.close();session.close();}
},60000);
it('rejects a fresh physical stall, dry reservoir, and disconnected supply despite other successful operations',async()=>{
  for(const [label,resources] of [['stalled',{}],['empty',{initialWaterL:0}],['off',{supplyOn:false}]]){
    const s=await open(report,()=>true,resources);
    try{
      if(label==='stalled'){
        // Map the visible heater's actual location to an independent fixed stop in its upward sweep.
        const offer=s.select().find(o=>o.need==='warmth');
        const item=s.scene.observeAgents({actorIds:['visitor'],view:'actor'}).observations[0].observations.find(v=>'object:'+v.id===offer.resource);
        const {status}=await s.scene.addModel({id:'stop',position:[item.position[0],.86,item.position[2]],asset:{
          schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Hard stop',type:'stop',components:[{id:'Stop',shape:'box',position:[0,0,0],size:[.33,.10,.34],color:'#c47950'}],motions:[]}});
        expect(status).toBe('succeeded');
      }
      const result=await s.solve();expect(result.goal.verified,JSON.stringify(result)).toBe(false);
      if(label==='empty'){expect(result.read.energyJ).toBeGreaterThan(0);expect(result.read.irrigationL).toBe(0);}
      else {expect(result.read.energyJ).toBe(0);if(label==='off')expect(result.read.irrigationL).toBeGreaterThan(0);}
      if(label==='stalled')expect(result.trace.some(r=>r.stepReason==='STALL')).toBe(true);
    }finally{s.close();}
  }
},90000);
it('a host can request moisture without triggering heat, and revoke a live grant before the next host step',async()=>{
  let enabled=true;
  const s=await open(report,()=>enabled,{thresholds:{bedC:20,soilL:.4}});
  try{
    const offers=s.select();expect(offers.map(o=>o.need)).toEqual(['moisture']);
    expect((await s.operate(offers[0].action)).verified).toBe(true);
    s.step(10);const start=s.read();expect(start.irrigationL).toBeGreaterThan(0);expect(start.energyJ).toBe(0);
    enabled=false;const end=s.step(120);expect(end.irrigationL).toBe(start.irrigationL);expect(end.irrigationEnabled).toBe(false);
    expect(s.verify().verified).toBe(false);
  }finally{s.close();}
});
it('uses a different role/order and layout, without hardcoded target ids or a fixed action order',async()=>{
  const data=structuredClone(source);
  data.name='North glass kiln';data.objects.reverse();
  const [a,b]=[data.objects.find(o=>o.id==='reed'),data.objects.find(o=>o.id==='pearl')];
  a.at=[-1.2,5.1];b.at=[.25,2.6];
  for(const obj of data.objects)obj.id='north_'+obj.id;
  for(const link of data.links){link.bed='north_'+link.bed;link.control='north_'+link.control;if(link.reservoir)link.reservoir='north_'+link.reservoir;link.skill='north_'+link.skill;}
  data.links.reverse();
  const candidate=await proposeProcessWorld(data.name,{proposal:data});
  expect(candidate.status,JSON.stringify(candidate.trials.map(r=>r.trials.map(x=>x.reason)))).toBe('awaiting-approval');
  const s=await open(candidate);
  try{const r=await s.solve();expect(r.goal.verified,JSON.stringify(r)).toBe(true);expect(r.trace.filter(x=>x.verified).map(x=>x.need)).toEqual(['moisture','warmth']);}
  finally{s.close();}
},60000);


it('maintains a bounded band over repeated fixed windows, stops actual consumption and never counts a held state as new verification',async()=>{
  const s=await open(report);
  try{
    const result=await s.maintain({windows:3,ticks:600,band:{bedC:[22,25],soilL:[.4,.6]}});
    console.log('BOUNDED_MAINTENANCE',JSON.stringify(result));
    expect(result.ticks).toBe(1800);expect(result.windows).toHaveLength(3);
    expect(result.windows.some(w=>w.status==='recovered'&&w.goal.verified)).toBe(true);
    expect(result.windows.some(w=>w.status==='maintained'&&!w.goal.verified)).toBe(true);
    expect(result.windows.flatMap(w=>w.events).some(e=>e.reason==='BAND_REACHED'&&e.controlReleased&&e.physicalOpen)).toBe(true);
    expect(result.read).toMatchObject({deliveredW:0,irrigationEnabled:false});
    expect(2-result.read.tankL).toBeCloseTo(result.read.irrigationL,7);
    const excess=await s.maintain({windows:2,ticks:120,band:{bedC:[18,20.01],soilL:[.05,.15]}});
    expect(excess.windows.every(w=>w.status==='incomplete'&&!w.goal.verified)).toBe(true);
    expect(excess.windows.every(w=>w.reasons.some(r=>r.reason==='ABOVE_BAND_NO_ACTIVE_REMOVAL'))).toBe(true);
    expect(excess.read.energyJ).toBe(result.read.energyJ);
    expect(excess.read.irrigationL).toBe(result.read.irrigationL);
    await expect(s.maintain({windows:7})).rejects.toThrow('PROCESS_MAINTENANCE_CONFIG');
  }finally{s.close();}
},60000);
it('fresh authorization can resume consumption from a retained open pose, while lack of water/power remains explicitly incomplete',async()=>{
  const s=await open(report);
  let restored,denied;
  try{
    await s.solve();
    const previous=s.read(),checkpoint=await s.save();
    const band={bedC:[0,60],soilL:[Math.min(.9,previous.soilL+.06),Math.min(1,previous.soilL+.17)]};
    denied=await s.reopen(checkpoint,()=>false);
    const dryRun=await denied.maintain({windows:1,ticks:240,band});
    expect(dryRun.windows[0].status).toBe('incomplete');
    expect(dryRun.windows[0].reasons).toContainEqual({need:'moisture',reason:'CONTROL_FORBIDDEN'});
    expect(dryRun.read.irrigationL).toBe(previous.irrigationL);
    let allowed=true;
    restored=await s.reopen(checkpoint,()=>allowed);
    const fresh=await restored.maintain({windows:2,ticks:600,band});
    console.log('MAINTENANCE_FRESH',JSON.stringify(fresh));
    expect(fresh.windows.flatMap(w=>w.trace).some(r=>r.rebound===true&&r.verified===false)).toBe(true);
    expect(fresh.windows.some(w=>w.goal.verified)).toBe(true);
    expect(fresh.read.irrigationL).toBeGreaterThan(previous.irrigationL);
    allowed=false;
    const revoked=await restored.maintain({windows:1,ticks:120,band:{bedC:[0,60],soilL:[.95,1]}});
    expect(revoked.windows[0].reasons).toContainEqual({need:'moisture',reason:'CONTROL_FORBIDDEN'});
    expect(revoked.read.irrigationL).toBe(fresh.read.irrigationL);
  }finally{denied?.close();restored?.close();s.close();}
  const limited=await open(report,()=>true,{initialWaterL:0,supplyOn:false});
  try{
    const result=await limited.maintain({windows:2,ticks:120,band:{bedC:[22,25],soilL:[.4,.6]}});
    expect(result.windows.every(w=>w.status==='incomplete'&&!w.goal.verified)).toBe(true);
    expect(result.windows[0].reasons).toEqual([{need:'warmth',reason:'SUPPLY_UNAVAILABLE'},{need:'moisture',reason:'RESERVOIR_EMPTY'}]);
    expect(result.read).toMatchObject({energyJ:0,irrigationL:0,tankL:0});
  }finally{limited.close();}
},60000);


it('maintenance reports a real blocked actuator and a finite reservoir exhausted during attempted recovery',async()=>{
  const blocked=await open(report),limited=await open(report,()=>true,{initialWaterL:.05});
  try{
    const offer=blocked.select().find(o=>o.need==='warmth');
    const item=blocked.scene.observeAgents({actorIds:['visitor'],view:'actor'}).observations[0].observations.find(v=>'object:'+v.id===offer.resource);
    expect((await blocked.scene.addModel({id:'stop',position:[item.position[0],.86,item.position[2]],asset:{
      schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Hard stop',type:'stop',components:[{id:'Stop',shape:'box',position:[0,0,0],size:[.33,.10,.34],color:'#c47950'}],motions:[]}})).status).toBe('succeeded');
    const result=await blocked.maintain({windows:1,ticks:1200,band:{bedC:[22,25],soilL:[.4,.6]}});
    expect(result.windows[0].reasons).toContainEqual({need:'warmth',reason:'CONTROL_BLOCKED'});
    expect(result.windows[0].goal.verified).toBe(false);expect(result.read.energyJ).toBe(0);
    expect(result.windows[0].trace.some(r=>r.stepReason==='STALL')).toBe(true);
    const drought=await limited.maintain({windows:2,ticks:600,band:{bedC:[22,25],soilL:[.4,.6]}});
    expect(drought.read.tankL).toBeCloseTo(0,8);expect(drought.read.irrigationL).toBeCloseTo(.05,8);
    expect(drought.windows.every(w=>w.status==='incomplete'&&!w.goal.verified&&w.reasons.some(r=>r.reason==='RESERVOIR_EMPTY'))).toBe(true);
    expect(drought.windows.flatMap(w=>w.events).some(e=>e.reason==='RESERVOIR_EMPTY'&&e.controlReleased)).toBe(true);
  }finally{blocked.close();limited.close();}
},60000);
