import {expect,it} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {initial,advance,residentState} from '../../apps/life/domain/residents/ResidentRuntime.mjs';
import {assertUseEpisodeScope,lastUseEpisode} from '../../apps/life/domain/residents/ResidentMemory.mjs';
import {ownerSnapshotFile} from '../../apps/agent-host/OwnerSnapshotFile.mjs';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {lifeEconomyCodec} from '../../apps/life/domain/economy/LifeEconomy.js';

const actor='life_resident_a',peer='life_resident_b';
const target='survey_instrument',recipeId='survey_cycle';
const use=(id,version)=>'use:'+id+':'+recipeId+'@'+version;
const box=(id,position,size,parent=null)=>({id,position,size,parent,shape:'box',color:'#68634f'});
const moving=(id,position)=>({id,position,shape:'group',size:[1,1,1],color:'#395a78',collision:false});
function mechanism(name,type){
  return {schema:'agentscape.mechanical-draft',schemaVersion:1,name,type:'survey_mechanism',
    components:type!=='slide'?
      [box('Mount',[0,.95,0],[.55,1.9,.48]),moving('Guide',[0,2.07,0]),box('Pointer',[.10,0,0],type==='lever'?[.32,.13,.18]:[.36,.13,.12],'Guide')]:
      [box('Foot',[0,.12,0],[.8,.24,.7]),box('Stand',[-.27,.52,0],[.12,.64,.16]),moving('Guide',[0,.8,0]),box('Marker',[0,0,0],[.36,.11,.25],'Guide')],
    motions:[{id:'guide',node:'Guide',...(type!=='slide'?
      {type:'revolute',axis:[0,1,0],limits:[0,1.2],open:1,mass:1,stiffness:160,damping:20}:
      {type:'prismatic',axis:[0,1,0],limits:[0,.6],open:.5,mass:1,stiffness:600,damping:30})}]};
}
function object(id,name,type,position,versions){
  return {id,position,asset:mechanism(name,type),purposes:versions.map(version=>({need:'curiosity',recipe:recipeId,version}))};
}
function stopper(id,position){
  return {id,position:[position[0],.99,position[2]],asset:{
    schema:'agentscape.asset-recipe',schemaVersion:1,id:'endStop',parts:[{id:'Stop',geometry:{type:'box',size:[.5,.12,.42]}}],
    capabilities:{level:'physical',physics:{body:'fixed',colliders:[{shape:'box',halfExtents:[.25,.06,.21]}]}}}};
}
const recipe=version=>({recipe:{schema:'agentscape.skill-recipe',schemaVersion:1,id:recipeId,version,
  description:'Sweep the survey indicator across its calibrated span, then return to zero.',
  slots:['instrument'],steps:['open','close'].map(name=>({slot:'instrument',source:'asset',name,partName:'guide'}))},
  criteria:[{id:'returned',kind:'interaction-verified',targetId:'instrument',capability:'CLOSE',partName:'guide',source:'physical-articulation'}]});
const versions=Array.from({length:9},(_,i)=>'3.0.'+i);
const layouts=[
  {name:'wind-research',primary:'Weather vane calibration table',type:'rotary',position:[-11,0,2.38],alternate:'1.1.0',version:'1.0.0',
    stops:[[-12.05,0,2.4],[-9.9,0,2.4]]},
  {name:'canal-control',primary:'Flood-stage gauge lever',type:'lever',position:[-10.85,0,2.35],alternate:'2.1.0',version:'2.0.0',
    stops:[[-11.95,0,2.24],[-9.95,0,2.28]]}
];
async function fixture(layout,run){
  installHeadlessAssetIO();
  const directory=await mkdtemp(join(tmpdir(),'resident-episodes-')),owner={},resident={},other={},player={};
  const disk=ownerSnapshotFile(directory,{kind:'life-resident-shifts',worldId:layout.name,actorId:'owner',maxBytes:1048576});
  let minute=0,requested,seen,allowed=true;
  const blockIds=['jammed_marker_a','jammed_marker_b'];
  const objects=[object(target,layout.primary,layout.type,layout.position,[layout.version,layout.alternate]),
    ...layout.stops.flatMap((p,i)=>[object(blockIds[i],'Jammed tide-measure test rack','slide',p,i?versions.slice(8):versions.slice(0,8)),stopper('end_stop_'+i,p)])];
  const plugin={recipes:[layout.version,layout.alternate,...versions].map(recipe),objects,
    authorize:({actor:a,target:id})=>allowed&&a===actor&&[target,...blockIds].includes(id),needLevel:()=>100};
  const open=serve=>withResidentShiftHost({directory,principal:owner,worldId:layout.name,ownerId:'owner',
    playerPrincipal:player,grants:new Map([[resident,actor],[other,peer]]),pollMs:999999,
    now:()=>1700000000000+minute*60000,autonomy:{affordances:plugin,policy:async view=>{
      seen=structuredClone(view);
      // The policy can mutate its detached input, but cannot commit invented history.
      view.history.push({minute:view.minute,action:'forged',status:'verified'});
      return {actionId:seen.actions.includes(requested)?requested:'wait'};
    }}},serve);
  const act=async(host,at,action)=>{
    minute=at;requested=action;seen=null;await host.wake(owner);
    const view=host.observe(owner);
    return {view,seen,event:view.autonomy.history.at(-1)};
  };
  try{await run({directory,disk,owner,resident,other,player,open,act,blockIds,setMinute:m=>minute=m,revoke:()=>allowed=false,grant:()=>allowed=true});}
  finally{await rm(directory,{recursive:true,force:true});}
}
it.each(layouts)('retains committed use evidence through nine actual blocked jobs, a new day and reopen: $name',async layout=>fixture(layout,async f=>{
  const primary=use(target,layout.version),alternate=use(target,layout.alternate);
  let first,before,worldKey;
  await f.open(async host=>{
    let result=await f.act(host,0,primary);
    expect(result.seen.actions,JSON.stringify(result.seen.offers)).toContain(primary);
    first=result.event;worldKey=result.view.worldKey;
    expect(first,JSON.stringify(first)).toMatchObject({minute:0,action:primary,status:'verified',use:{verified:true,jobs:[expect.any(String),expect.any(String)]}});
    expect(new Set(first.use.jobs).size).toBe(2);
    for(let i=0;i<9;i++){
      const action=use(f.blockIds[i===8?1:0],versions[i]);
      result=await f.act(host,60+10*i,action);
      expect(result.seen.actions,JSON.stringify(result.seen.offers)).toContain(action);
      expect(result.event).toMatchObject({minute:60+10*i,action,status:'blocked',use:{verified:false,reason:'SKILL_RECIPE_STEP_UNVERIFIED'}});
    }
    expect(result.view.autonomy.history).toHaveLength(8);
    expect(result.view.autonomy.history.some(e=>e.action===primary)).toBe(false);
    expect(result.view.autonomy.memory.useEpisodes.events).toHaveLength(10);
    expect(result.view.autonomy.memory.useEpisodes.events[0]).toEqual(first);
    expect(result.view.autonomy.memory.days[0].done[primary]).toBe(1);
    expect(result.view.autonomy.memory.useEpisodes.events.slice(1).every(e=>!e.use.verified)).toBe(true);
    // A different exact version of the same object remains available; only
    // the original use is cooling down, despite its eviction from history.
    result=await f.act(host,150,alternate);
    expect(result.seen.actions).not.toContain(primary);
    expect(result.seen.actions,JSON.stringify({offers:result.seen.offers,positions:result.view.positions})).toContain(alternate);
    expect(result.event).toMatchObject({minute:150,action:alternate,status:'verified'});
    expect(host.observe(f.resident).autonomy.memory.useEpisodes.events).toHaveLength(11);
    expect(host.observe(f.other).autonomy).toBeUndefined();
    expect(JSON.stringify(host.observe(f.player))).not.toContain('useEpisodes');
    expect(JSON.stringify(host.observe(f.player))).not.toContain(recipeId);
    expect(JSON.stringify(result.view.autonomy)).not.toContain('forged');
    before=result.view.autonomy.memory.useEpisodes;
  });
  const persisted=await f.disk.read();
  expect(persisted.autonomy.memory.useEpisodes).toEqual(before);
  expect(persisted.worldKey).toBe(worldKey);
  const scene=await openScenePackage(persisted.bundle,{extensionCodecs:[lifeEconomyCodec]});
  try{
    for(const id of [target,...f.blockIds]){
      const guide=scene.inspect(id,{actor}).actions.find(a=>a.partName==='guide'&&a.action==='open');
      expect(Math.abs(guide.state.coordinate)).toBeLessThan(.2); // actual closed/rollback state
    }
  }finally{scene.close();}
  f.setMinute(159);
  await f.open(async host=>{
    await host.wake(f.owner);
    expect(host.observe(f.owner).autonomy.memory.useEpisodes).toEqual(before);
    expect(host.observe(f.owner).autonomy.history.at(-1).minute).toBe(150);
    const result=await f.act(host,1440,primary);
    expect(result.seen.actions,JSON.stringify(result.seen.offers)).toContain(primary);
    expect(result.seen.offers.find(o=>o.action===primary)?.experience).toEqual({minute:0,status:'verified'});
    expect(result.event).toMatchObject({minute:1440,action:primary,status:'verified'});
    expect(result.event.use.jobs.some(id=>first.use.jobs.includes(id))).toBe(false);
    expect(result.view.autonomy.memory.useEpisodes.events).toHaveLength(12);
    f.revoke();
    const denied=await f.act(host,1500,alternate);
    expect(denied.seen.actions).not.toContain(alternate);
    expect(denied.seen.actions).not.toContain(primary);
    expect(denied.event.action).not.toMatch(/^use:/);
    expect(denied.view.autonomy.memory.useEpisodes.events).toHaveLength(12);
  });
  const saved=await f.disk.read(),scope={worldKey,actorId:actor,gameMinute:1500};
  expect(lastUseEpisode(saved.autonomy,primary,150,scope)).toEqual(first);
  expect(lastUseEpisode(saved.autonomy,primary,1501,scope)).toBeNull();
  expect(lastUseEpisode(saved.autonomy,primary,150,{...scope,actorId:peer})).toBeNull();
  expect(lastUseEpisode(saved.autonomy,primary,150,{...scope,worldKey:crypto.randomUUID()})).toBeNull();
  for(const [alter,code] of [
    [i=>{i.actorId=peer;},'LIFE_MEMORY_SCOPE_MISMATCH'],
    [i=>{i.worldKey=crypto.randomUUID();},'LIFE_MEMORY_SCOPE_MISMATCH'],
    [i=>{i.events.at(-1).minute=1501;},'LIFE_MEMORY_FUTURE']
  ]){
    const corrupted=structuredClone(saved);alter(corrupted.autonomy.memory.useEpisodes);
    await f.disk.write(corrupted);
    await expect(f.open(()=>{throw Error('Should not open world');})).rejects.toMatchObject({code});
    expect(await f.disk.read()).toEqual(corrupted);
  }
  const legacy=structuredClone(saved);delete legacy.autonomy.memory.useEpisodes;
  const futureLegacy=structuredClone(legacy);futureLegacy.autonomy.history.at(-1).minute=1501;
  await f.disk.write(futureLegacy);
  await expect(f.open(()=>{throw Error('Should not open future world');})).rejects.toMatchObject({code:'LIFE_MEMORY_FUTURE'});
  expect(await f.disk.read()).toEqual(futureLegacy);
  await f.disk.write(legacy);f.grant();f.setMinute(1560);
  await f.open(async host=>{
    expect(host.observe(f.owner).autonomy.memory.useEpisodes).toBeUndefined();
    const migrated=await f.act(host,1560,alternate);
    expect(migrated.event).toMatchObject({minute:1560,action:alternate,status:'verified'});
    expect(migrated.view.autonomy.memory.useEpisodes.events).toEqual([migrated.event]);
    const recent=await f.act(host,43200,primary);
    expect(recent.event).toMatchObject({minute:43200,action:primary,status:'verified'});
    expect(recent.view.autonomy.memory.useEpisodes.events.map(e=>e.minute)).toEqual([1560,43200]);
  });
  f.revoke();f.setMinute(44761); // 30 simulated days + 1 minute after the migrated use
  await f.open(async host=>{
    const raw=await f.disk.read(),scope={worldKey,actorId:actor,gameMinute:44761};
    // An idle reopen advances the clock, but doesn't rewrite the world.
    expect(raw.autonomy.memory.useEpisodes.events.map(e=>e.minute)).toEqual([1560,43200]);
    expect(host.observe(f.owner).autonomy.memory.useEpisodes.events.map(e=>e.minute)).toEqual([43200]);
    expect(host.observe(f.resident).autonomy.memory.useEpisodes.events.map(e=>e.minute)).toEqual([43200]);
    expect(lastUseEpisode(raw.autonomy,alternate,1560,scope)).toBeNull();
    expect(lastUseEpisode(raw.autonomy,primary,43200,scope).minute).toBe(43200);
    const aged=await f.act(host,44761,'wait');
    expect(aged.event).toMatchObject({minute:44761,status:'verified'});
    expect(aged.event.action).not.toMatch(/^use:/);
    expect((await f.disk.read()).autonomy.memory.useEpisodes.events.map(e=>e.minute)).toEqual([43200]);
  });
  f.setMinute(86401);
  await f.open(async host=>{
    const raw=await f.disk.read();
    expect(raw.autonomy.memory.useEpisodes.events.map(e=>e.minute)).toEqual([43200]);
    expect(host.observe(f.owner).autonomy.memory.useEpisodes).toBeUndefined();
    expect(host.observe(f.resident).autonomy.memory.useEpisodes).toBeUndefined();
    expect(lastUseEpisode(raw.autonomy,primary,43200,{worldKey,actorId:actor,gameMinute:86401})).toBeNull();
    const aged=await f.act(host,86401,'wait');
    expect(aged.event).toMatchObject({minute:86401,status:'verified'});
    expect(aged.event.action).not.toMatch(/^use:/);
    expect((await f.disk.read()).autonomy.memory.useEpisodes).toBeUndefined();
  });
  console.log('resident-use-proof',JSON.stringify({world:layout.name,worldKey,first:first.use.jobs,blocked:9,
    beforeRestart:before.events.length,afterNextDay:saved.autonomy.memory.useEpisodes.events.length,day:saved.autonomy.day,
    minutes:saved.autonomy.memory.useEpisodes.events.map(e=>e.minute),retention:{partial:44761,empty:86401}}));
}),60000);

it('checks chronological bounds, exact use evidence and legacy non-future history without inventing episodes',()=>{
  const worldKey=crypto.randomUUID(),scope=minute=>({worldKey,actorId:actor,gameMinute:minute});
  const action=use(target,'1.0.0'),decision={action,source:'rule',use:{verified:true,jobs:['job_'+crypto.randomUUID()]}};
  let state=advance(initial(),1,decision,true); // legacy: no scoped index
  expect(state.memory.useEpisodes).toBeUndefined();
  expect(lastUseEpisode(state,action,0,scope(10))).toBeNull();
  expect(lastUseEpisode(state,action,1,scope(10)).use.jobs).toEqual(decision.use.jobs);
  expect(lastUseEpisode(state,action,1,scope(43201)).minute).toBe(1);
  expect(lastUseEpisode(state,action,1,scope(43202))).toBeNull();
  const legacyFake=structuredClone(state);legacyFake.history[0].use.jobs=['not-an-engine-job'];
  expect(residentState.safeParse(legacyFake).success).toBe(true);
  expect(lastUseEpisode(legacyFake,action,1,scope(10))).toBeNull();
  legacyFake.history[0].use.jobs=[decision.use.jobs[0],decision.use.jobs[0]];
  expect(residentState.safeParse(legacyFake).success).toBe(true);
  expect(lastUseEpisode(legacyFake,action,1,scope(10))).toBeNull();
  state=advance(state,2,{...decision,use:{verified:false,reason:'SKILL_RECIPE_STEP_UNVERIFIED'}},false,[],0,scope(2));
  expect(state.memory.useEpisodes.events).toHaveLength(1);
  expect(lastUseEpisode(state,action,1,scope(2)).minute).toBe(1);
  expect(lastUseEpisode(state,action,2,scope(2)).status).toBe('blocked');
  expect(lastUseEpisode(state,action,2,scope(1))).toBeNull();
  expect(()=>advance(state,2,decision,true,[],0,scope(2))).toThrow('LIFE_MEMORY_ORDER');
  expect(()=>advance(state,3,decision,true,[],0,scope(2))).toThrow('LIFE_MEMORY_FUTURE');
  for(let i=3;i<72;i++){
    state=advance(state,i,{...decision,use:{verified:true,jobs:['job_'+crypto.randomUUID()]}},true,[],0,scope(i));
  }
  expect(state.memory.useEpisodes.events).toHaveLength(64);
  expect(state.memory.useEpisodes.events[0].minute).toBe(8);
  const latest=state.memory.useEpisodes.events.at(-1);
  expect(lastUseEpisode(state,action,71,scope(71))).toEqual(latest);
  for(const alter of [
    i=>{i.events=[];},i=>{i.events[0].minute=i.events[1].minute;},
    i=>{i.events[0].use.jobs=['unverified-job'];},i=>{i.events[0].use.jobs=i.events[1].use.jobs;},
    i=>{i.events[0].status='blocked';},i=>{i.grant=true;}
  ]){
    const invalid=structuredClone(state);alter(invalid.memory.useEpisodes);
    expect(residentState.safeParse(invalid).success).toBe(false);
  }
  const inconsistent=structuredClone(state);inconsistent.memory.useEpisodes.events.at(-1).source='model';
  expect(()=>assertUseEpisodeScope(inconsistent,scope(71))).toThrow('LIFE_MEMORY_HISTORY_MISMATCH');
  const missing=structuredClone(state);missing.memory.useEpisodes.events.pop();
  expect(()=>assertUseEpisodeScope(missing,scope(71))).toThrow('LIFE_MEMORY_HISTORY_MISMATCH');
  const unscoped=structuredClone(state);delete unscoped.memory.useEpisodes;
  expect(()=>assertUseEpisodeScope(unscoped,scope(70))).toThrow('LIFE_MEMORY_FUTURE');
  const futureSummary=structuredClone(state);futureSummary.memory.days[0].day=1;
  expect(()=>assertUseEpisodeScope(futureSummary,scope(71))).toThrow('LIFE_MEMORY_FUTURE');
  state=advance(state,43272,{...decision,use:{verified:true,jobs:['job_'+crypto.randomUUID()]}},true,[],0,scope(43272));
  expect(state.memory.useEpisodes.events).toHaveLength(1);
  expect(lastUseEpisode(state,action,43272,scope(43272)).minute).toBe(43272);
});