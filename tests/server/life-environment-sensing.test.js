import {expect,it} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {residentAffordances} from '../../apps/life/domain/residents/ResidentAffordances.mjs';
import {initial as initialResident} from '../../apps/life/domain/residents/ResidentRuntime.mjs';
import {startLifeHttpHost} from '../../apps/life/domain/residents/LifeHostHttp.mjs';
import {createResidentSensing,surfaceAcousticsStateCodec} from '../../apps/life/domain/residents/ResidentSensing.mjs';
import {lifeEconomyCodec} from '../../apps/life/domain/economy/LifeEconomy.js';
import {ownerSnapshotFile} from '../../apps/agent-host/OwnerSnapshotFile.mjs';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {readSceneSurfaceWetness} from '../../application/scene/SceneSurfaceAcoustics.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';

const actor='life_resident_a',peer='life_resident_b',wet='rain_spectrum',covered='covered_spectrum';
const purpose={need:'curiosity',recipe:'raise_spectrum',version:'1.0.0'};
const recipe={schema:'agentscape.skill-recipe',schemaVersion:1,id:purpose.recipe,version:purpose.version,
  description:'Raise the optical guide to its measurement mark.',slots:['device'],
  steps:[{slot:'device',source:'asset',name:'open',partName:'guide'}]};
const criteria=[{id:'raised',kind:'interaction-verified',targetId:'device',capability:'OPEN',source:'physical-articulation',partName:'guide'}];
const box=(id,position,size,parent=null)=>({id,position,size,parent,shape:'box',color:'#665533'});
const mechanism=(id,position,need='curiosity')=>({id,position,purposes:[{...purpose,need}],asset:{
  schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Optical spectrum bench',type:'spectrum_bench',
  components:[box('Foot',[0,.12,0],[.8,.24,.7]),box('Stand',[-.27,.52,0],[.12,.64,.16]),
    {id:'Guide',shape:'group',position:[0,.8,0],size:[1,1,1],color:'#338899',collision:false},
    box('LensCell',[0,0,0],[.36,.11,.25],'Guide')],
  motions:[{id:'guide',node:'Guide',type:'prismatic',axis:[0,1,0],limits:[0,.6],open:.5,mass:1,stiffness:600,damping:30}]}});
const barrier=(id,position,size)=>({id,position,asset:{schema:'agentscape.asset-recipe',schemaVersion:1,id,
  parts:[{id:'body',geometry:{type:'box',size}}],capabilities:{level:'physical',physics:{body:'fixed',colliders:[{shape:'box',halfExtents:size.map(n=>n/2)}]}}}});
const use=id=>'use:'+id+':'+purpose.recipe+'@'+purpose.version;
const sensingConfig=ids=>({surfaces:ids.map(id=>({id,material:'metal',exposure:{type:'vertical-probe',localPosition:[0,1.45,0]}}))});
const catalogue=(objects,authorize,threshold=.2)=>({objects,recipes:[{recipe,criteria}],authorize,
  availability:objects.filter(o=>o.purposes).map(o=>({target:o.id,recipe:recipe.id,version:recipe.version,kind:'surface-wetness',maxWetness:threshold}))});
const codecs=[lifeEconomyCodec,surfaceAcousticsStateCodec],extensionId=surfaceAcousticsStateCodec.id;
const readMoisture=bundle=>bundle.snapshot.extensions[extensionId].state.surfaces;
const coordinate=(scene,id)=>scene.inspect(id).actions.find(a=>a.partName==='guide'&&a.action==='open').state.coordinate;

async function setup(run){
  installHeadlessAssetIO();
  const directory=await mkdtemp(join(tmpdir(),'life-sensing-')),principal={},player={},reader={};
  let now=Date.now();
  const disk=ownerSnapshotFile(directory,{kind:'life-resident-shifts',worldId:'test',actorId:'owner',maxBytes:1048576});
  const open=(autonomy,serve)=>withResidentShiftHost({directory,worldId:'test',ownerId:'owner',principal,playerPrincipal:player,
    grants:new Map([[reader,peer]]),now:()=>now,pollMs:999999,autonomy},serve);
  try{await run({directory,principal,player,reader,disk,open,advance:minutes=>{now+=minutes*60000;}});}
  finally{await rm(directory,{recursive:true,force:true});}
}
function config(objects,authorize,ids,extra={}){
  return {policy:'goap',profile:{curiosity:100,music:0,sociability:0},affordances:catalogue(objects,authorize),
    surfaceAcoustics:sensingConfig(ids),...extra};
}

it('Hosted Life mounts real weather perception, commits current moisture and tries an unknown condition, then learns to select the sheltered device across restart',()=>setup(async({directory,principal,player,reader,disk,open,advance})=>{
  const objects=[mechanism(wet,[-15,0,4.35]),mechanism(covered,[-12.5,0,4.2]),
    barrier('spectrum_awning',[-12.5,2.8,4.2],[1.3,.16,1.3])];
  const grants=new Set([wet,covered]),autonomy=config(objects,({actor:a,target})=>a===actor&&grants.has(target),[wet,covered]);
  await open(autonomy,async host=>{expect(host.observe(principal).autonomy.history).toEqual([]);});
  const initial=await disk.read();
  expect(readMoisture(initial.bundle).every(r=>r.wetness===0)).toBe(true);

  // Trusted owner authors the ordinary saved world's weather through the
  // existing scene edit API while the host is stopped. No new HTTP command or
  // invented saved wetness. The subsequent host continues real fixed steps.
  const authored=await openScenePackage(initial.bundle,{extensionCodecs:codecs});
  try{
    await authored.setTransform({id:actor,transform:{position:[-14,0,6],quaternion:[0,0,0,1],scale:1}});
    const sensing=createResidentSensing(autonomy.surfaceAcoustics);expect(sensing.bind(authored)).toBe(false);
    expect(authored.observeAgents({actorIds:[actor],view:'actor'}).observations[0].observations.map(o=>o.id))
      .toEqual(expect.arrayContaining([wet,covered]));
    const service=residentAffordances(autonomy.affordances), state={...initialResident(),profile:autonomy.profile};
    expect(service.rank(authored,actor,state,0).map(row=>row.action)).toEqual([use(wet),use(covered)]);
    await authored.keyframes({operation:'replace',tracks:[{kind:'environment',id:'weather',keyframes:[
      {tick:0,value:{daylight:1,weather:'rain',humidity:1,precipitation:1}}]}]});
    for(let i=0;i<600;i++)authored.step();
    expect(readSceneSurfaceWetness(authored,wet)).toBeGreaterThan(.38);
    expect(readSceneSurfaceWetness(authored,covered)).toBe(0);
    expect(service.rank(authored,actor,state,0).map(row=>row.action)).toEqual([use(wet),use(covered)]);
    await disk.write({...initial,bundle:await sensing.save(authored)});
  }finally{authored.close();}
  const seeded=await disk.read();
  let event,blocked;
  await open(autonomy,async host=>{
    await host.wake(principal);blocked=host.observe(principal).autonomy.history.at(-1);
    expect(blocked).toMatchObject({action:use(wet),status:'blocked',use:{verified:false}});
    advance(10);
    await host.wake(principal);event=host.observe(principal).autonomy.history.at(-1);
    expect(event).toMatchObject({action:use(covered),status:'verified',use:{verified:true,jobs:[expect.any(String)]}});
    expect(host.observe(reader).autonomy).toBeUndefined();
    expect(JSON.stringify(host.observe(player).autonomy)).not.toContain(purpose.recipe);
    expect(JSON.stringify(host.observe(player))).not.toContain(extensionId);
  });
  const saved=await disk.read(),wetness=readMoisture(saved.bundle);
  expect(wetness.find(r=>r.id===wet).wetness).toBeGreaterThan(readMoisture(seeded.bundle).find(r=>r.id===wet).wetness);
  expect(wetness.find(r=>r.id===covered).wetness).toBe(0);
  const reopened=await openScenePackage(saved.bundle,{extensionCodecs:codecs});
  try{
    expect(readSceneSurfaceWetness(reopened,wet)).toBe(null);
    expect(coordinate(reopened,covered)).toBeGreaterThan(.4);
    expect(coordinate(reopened,wet)).toBeLessThan(.02);
    expect(()=>reopened.getJob(event.use.jobs[0])).toThrow();
    expect(reopened.extensionState.get(extensionId).surfaces).toEqual(wetness);
  }finally{reopened.close();}

  // Verify actual Hosted HTTP restart transport without exposing private
  // sensor state, performing model work, or letting another host write.
  const tokens=Object.fromEntries(['operator','player',actor,peer].map(role=>[role,crypto.randomUUID().replaceAll('-','')]));
  const origin='http://localhost:5173';
  const server=await startLifeHttpHost({directory,worldId:'test',ownerId:'owner',origin,port:0,tokens,autonomy,pollMs:999999});
  try{
    const request=async role=>(await fetch('http://127.0.0.1:'+server.port+'/life/state',{headers:{Origin:origin,Authorization:'Bearer '+tokens[role]}})).json();
    const owner=await request('operator'),viewer=await request('player'),resident=await request(actor);
    expect(owner.autonomy.history).toEqual([blocked,event]);
    expect(resident.autonomy.history[0].use).toEqual({verified:false,reason:blocked.use.reason==='OBJECT_PURPOSE_OBSERVED_WET'
      ?blocked.use.reason:'OBJECT_PURPOSE_ATTEMPT_BLOCKED'});
    expect(resident.autonomy.memory.useEpisodes.events[0].use).toEqual(resident.autonomy.history[0].use);
    expect(JSON.stringify(viewer)).not.toContain(extensionId);
    expect(JSON.stringify(viewer.autonomy)).not.toContain(purpose.recipe);
  }finally{await server.close();}
  expect(await disk.read()).toEqual(saved);
  await expect(open({...autonomy,surfaceAcoustics:sensingConfig([wet])},()=>{})).rejects.toThrow('SURFACE_ACOUSTICS_CONFIG_MISMATCH');
  expect(await disk.read()).toEqual(saved);

  // Host disabled: saved extension is inert; both declared conditions cannot
  // satisfy a live sensor, even though a stored dry value exists.
  advance(240);
  const {surfaceAcoustics:_,...disabled}=autonomy;
  await open(disabled,async host=>{
    await host.wake(principal);const last=host.observe(principal).autonomy.history.at(-1);
    expect(last.minute).toBeGreaterThan(event.minute);
    if(last.action.startsWith('use:'))expect(last).toMatchObject({status:'blocked',use:{verified:false,reason:'OBJECT_PURPOSE_CONDITION_UNAVAILABLE'}});
  });
  const disabledSaved=await disk.read();
  expect(readMoisture(disabledSaved.bundle)).toEqual(wetness);
  const disabledMinute=disabledSaved.autonomy.history.at(-1).minute;
  grants.clear();advance(240);
  await open(autonomy,async host=>{
    await host.wake(principal);const last=host.observe(principal).autonomy.history.at(-1);
    expect(last.minute).toBeGreaterThan(disabledMinute);
    expect(last.action).not.toMatch(/^use:/); // Re-mounting does not restore a grant.
  });
  console.log('life-sensing-proof',JSON.stringify({event,wetness:wetness.map(({id,wetness})=>({id,wetness})),disabledInert:true}));
}),60000);

it('rebinds live perception after Hosted Life rolls back a blocked physical recipe before the next action',()=>setup(async({principal,disk,open,advance})=>{
  const blocked='blocked_spectrum',valid='open_spectrum',grants=new Set([blocked]);
  const objects=[mechanism(blocked,[-15,0,4.35]),barrier('spectrum_stop',[-15,.99,4.35],[.5,.12,.42]),
    mechanism(valid,[-12.5,0,4.2])];
  const autonomy=config(objects,({actor:a,target})=>a===actor&&grants.has(target),[blocked,valid]);
  await open(autonomy,()=>{});
  const original=await disk.read(),authored=await openScenePackage(original.bundle,{extensionCodecs:codecs});
  try{
    await authored.setTransform({id:actor,transform:{position:[-14,0,6],quaternion:[0,0,0,1],scale:1}});
    const sensing=createResidentSensing(autonomy.surfaceAcoustics);sensing.bind(authored);
    await disk.write({...original,bundle:await sensing.save(authored)});
  }finally{authored.close();}
  await open(autonomy,async host=>{
    await host.wake(principal);
    const a=host.observe(principal).autonomy.history.at(-1);
    expect(a).toMatchObject({action:use(blocked),status:'blocked',use:{verified:false}});
    grants.clear();grants.add(valid);advance(10);
    await host.wake(principal);
    const b=host.observe(principal).autonomy.history.at(-1);
    expect(b).toMatchObject({action:use(valid),status:'verified',use:{verified:true,jobs:[expect.any(String)]}});
  });
  const saved=(await disk.read()).bundle;
  expect(readMoisture(saved).map(r=>r.id)).toEqual([blocked,valid]);
  const scene=await openScenePackage(saved,{extensionCodecs:codecs});
  try{
    expect(coordinate(scene,blocked)).toBeLessThan(.2);expect(coordinate(scene,valid)).toBeGreaterThan(.4);
    console.log('life-sensing-rollback-proof',JSON.stringify({blocked:coordinate(scene,blocked),verified:coordinate(scene,valid)}));
  }finally{scene.close();}
}),60000);
