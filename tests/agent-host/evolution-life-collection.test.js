import {expect,it} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {canonicalJson} from '../../foundation/canonicalJson.js';
import {managedHostWorld} from '../../application/scene/ManagedHostBindings.js';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {createLifeStudioCreator,approveLifeInstrument,composeLifeInstrumentCatalog} from '../../apps/agent-host/LifeStudioCreator.js';
import {installedDeviceGuard,installationCollection,readInstallations,planInstallations} from '../../apps/life/domain/residents/ResidentInstallations.mjs';
import {ownerSnapshotFile} from '../../apps/agent-host/OwnerSnapshotFile.mjs';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {lifeEconomyCodec} from '../../apps/life/domain/economy/LifeEconomy.js';
import {observatoryCandidate,observatoryCriteria,observatoryCases} from '../../examples/evolution/observatoryInstrument.mjs';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';

const A='life_resident_a',B='life_resident_b';
const component=(id,size,position,color='#71868c',parent=null)=>({id,shape:'box',size,position,color,parent,collision:true});
const pivot=position=>({id:'Pivot',shape:'group',size:[1,1,1],position,color:'#bca56a',collision:false});
function candidate(name,type,recipeId,cycle,variant=0){
  const asset={schema:'agentscape.mechanical-draft',schemaVersion:1,name,type:'field_instrument',
    components:type==='rotary'?
      [component('Column',[.46,1.8,.44],[0,.9,0]),pivot([0,1.97,0]),
        component('Pointer',variant?[.34,.11,.14]:[.36,.13,.12],[.10,0,0],'#d5a543','Pivot')]:
      [component('Column',[.38,1.25,.38],[0,.625,0]),pivot([0,1.41,0]),
        component('Indicator',variant?[.28,.16,.18]:[.22,.13,.22],[0,0,0],'#6899ab','Pivot')],
    motions:[{id:'guide',node:'Pivot',...(type==='rotary'?
      {type:'revolute',axis:[0,1,0],limits:[0,1.2],open:1,mass:1,stiffness:160,damping:20}:
      {type:'prismatic',axis:[0,1,0],limits:[0,.55],open:.4,mass:1,stiffness:600,damping:30})}]};
  const recipe={schema:'agentscape.skill-recipe',schemaVersion:1,id:recipeId,version:'1.0.0',
    description:cycle?'Sweep the calibrated marker and reset to its rest stop.':'Move the calibrated marker to its operating stop.',
    slots:['instrument'],steps:(cycle?['open','close']:['open']).map(name=>({slot:'instrument',source:'asset',name,partName:'guide'}))};
  return {candidate:{schema:'agentscape.skill-candidate',schemaVersion:1,recipe,
    world:{name,environment:{type:'builtin',id:'monument-hall'},models:[{id:'instrument',asset,position:[0,0,7],level:'interactive'}]}},
    criteria:[{id:'calibrated',kind:'interaction-verified',targetId:'instrument',capability:cycle?'CLOSE':'OPEN',source:'physical-articulation',partName:'guide'}],
    cases:observatoryCases};
}
const layouts=[
  {world:'weather-workshop',ids:['wind_vane','rain_gauge'],poses:[[10.35,0,2.35],[9.75,0,2.43]],
    designs:[candidate('Wind direction field station','rotary','cycle_wind_vane',true),
      candidate('Rain gauge height calibrator','slide','raise_rain_gauge',false)]},
  {world:'freight-research',ids:['cargo_signal','load_marker'],poses:[[11.65,0,2.35],[12.25,0,2.43]],legacy:true,
    designs:[candidate('Cargo gate direction marker','rotary','raise_freight_marker',false,1),
      candidate('Load height registration mast','slide','raise_freight_marker',false,1)]}
];
const proposer=design=>createLifeStudioCreator({provider:{kind:'synthetic',id:'new-design-fixture',async propose(input){
  expect(input).not.toHaveProperty('criteria');expect(input).not.toHaveProperty('cases');
  return design.candidate;
}}},{allowedEnvironments:['monument-hall'],criteria:design.criteria,cases:design.cases,
  capabilities:[{source:'asset',name:'open'},{source:'asset',name:'close'}]});
const approve=(report,id,position,access)=>approveLifeInstrument(report,{id,position,expectedDigest:report.digest,authorize:()=>true,allowUse:access});
async function fixture(world,run){
  installHeadlessAssetIO();
  const directory=await mkdtemp(join(tmpdir(),'life-creator-collection-')),principal={},reader={},peer={},player={};
  const disk=ownerSnapshotFile(directory,{kind:'life-resident-shifts',worldId:world,actorId:'owner',maxBytes:1048576});
  let minute=0,choice='creation_studio';
  const policy=async()=>({actionId:choice});
  const open=(catalog,serve,duo=false)=>withResidentShiftHost({directory,principal,worldId:world,ownerId:'owner',
    playerPrincipal:player,grants:new Map([[reader,A],[peer,B]]),now:()=>1700000000000+minute*60000,pollMs:999999,
    autonomy:{policy:duo?'duo':policy,peerProfile:{music:0,sociability:0,curiosity:0},...(catalog?{affordances:catalog}:{})}},serve);
  try{await run({directory,disk,principal,reader,peer,player,open,at:(m,c)=>{minute=m;choice=c;}});}
  finally{await rm(directory,{recursive:true,force:true});}
}
async function unchanged(f,catalog,code){
  const before=await f.disk.read();
  await expect(f.open(catalog,()=>{throw Error('Unexpected world open');})).rejects.toThrow(code);
  expect(await f.disk.read()).toEqual(before);
}
it.each(layouts)('installs two independently approved creator instruments over distinct real visits: $world',async layout=>fixture(layout.world,async f=>{
  const [firstId,secondId]=layout.ids,access=[true,false],adapters=[],reports=[];
  await f.open(null,async host=>{
    const brief={host,principal:f.principal,id:'first-brief',summary:layout.designs[0].candidate.world.name};
    const propose=proposer(layout.designs[0]);
    await expect(propose({...brief,principal:f.peer})).rejects.toThrow('LIFE_STUDIO_FORBIDDEN');
    await host.wake(f.principal);
    expect(host.observe(f.principal).autonomy.history.at(-1)).toMatchObject({minute:0,action:'creation_studio',status:'verified'});
    const result=await propose(brief);
    expect(result.status,JSON.stringify(result.attempts)).toBe('awaiting-approval');
    expect(result.report.trials).toHaveLength(2);expect(result.report.trials.every(t=>t.passed)).toBe(true);
    reports.push(result.report);
    const bad=await approve(result.report,firstId,[11,0,3.3],()=>true);
    adapters.push(await approve(result.report,firstId,layout.poses[0],({actor})=>actor===B&&access[0]));
    const approvedAsset=adapters[0].objects[0].asset;
    expect(approvedAsset).not.toBe(result.report.candidate.world.models[0].asset);
    expect(Object.isFrozen(approvedAsset.motions[0])).toBe(true);
    expect(()=>{approvedAsset.motions[0].open=.65;}).toThrow(TypeError);
    await expect(approve(structuredClone(result.report),firstId,layout.poses[0],()=>true)).rejects.toThrow('LIFE_INSTRUMENT_INVALID');
    // The physical world is unchanged until the separately opened handoff.
    expect(host.observe(f.principal).worldKey).toBe(adapters[0].installation.worldKey);
    adapters.push(bad);
  });
  const bad=adapters.pop();
  await unchanged(f,bad,'LIFE_INSTALLATION_PLACEMENT_BLOCKED');
  await unchanged(f,{...adapters[0]},'LIFE_INSTALLATION_PROOF_REQUIRED');
  if(!layout.legacy)await fixture('wrong-world',async other=>{
    await other.open(null,async()=>{});
    await unchanged(other,adapters[0],'LIFE_INSTALLATION_CONFLICT');
  });
  await f.open(adapters[0],async host=>expect(host.observe(f.principal).gameMinute).toBe(0));
  let first=await f.disk.read();
  expect(first.installations).toHaveLength(1);
  expect(first.installations[0]).toMatchObject({schemaVersion:2,id:firstId,visitMinute:0,assetId:expect.stringMatching(/^asset_/),
    digest:reports[0].digest,resourceSha256:expect.stringMatching(/^[a-f0-9]{64}$/),
    definitionSha256:expect.stringMatching(/^[a-f0-9]{64}$/),recipe:expect.objectContaining({id:layout.designs[0].candidate.recipe.id,version:'1.0.0'})});
  await f.open(adapters[0],async()=>{});
  expect(await f.disk.read()).toEqual(first);
  const stale=await approve(reports[0],secondId,layout.poses[1],()=>true);
  expect(()=>composeLifeInstrumentCatalog([adapters[0],stale])).toThrow('LIFE_INSTALLATION_CONFLICT');
  await unchanged(f,stale,'LIFE_INSTALLATION_CONFLICT');
  if(layout.legacy){
    // The original single-entry checkpoint format keeps its actual device and
    // can be extended later. It carries no manufactured v2 proof.
    first=structuredClone(first);
    const {worldKey,visitMinute,digest,id}=first.installations[0];
    first.installation={worldKey,visitMinute,digest,id};delete first.installations;
    await f.disk.write(first);
    await f.open(adapters[0],async()=>{});
    expect(await f.disk.read()).toEqual(first);
  }
  await f.open(adapters[0],async host=>{
    const before=host.observe(f.principal).positions[A];
    f.at(60,'stroll');await host.wake(f.principal);
    const between=host.observe(f.principal);
    // The complete district stroll can be blocked, but the actor actually
    // leaves the studio arrival pose before its second verified visit.
    expect(between.autonomy.history.at(-1)).toMatchObject({minute:60,action:'stroll'});
    expect(Math.hypot(...between.positions[A].map((v,i)=>v-before[i]))).toBeGreaterThan(2);
    f.at(120,'creation_studio');await host.wake(f.principal);
    expect(host.observe(f.principal).autonomy.history.at(-1)).toMatchObject({minute:120,action:'creation_studio',status:'verified'});
    const propose=proposer(layout.designs[1]);
    const result=await propose({host,principal:f.principal,id:'second-brief',summary:layout.designs[1].candidate.world.name});
    expect(result.status,JSON.stringify(result.attempts)).toBe('awaiting-approval');
    expect(result.report.trials).toHaveLength(2);expect(result.report.trials.every(t=>t.passed)).toBe(true);
    reports.push(result.report);
    adapters.push(await approve(result.report,secondId,layout.poses[1],({actor})=>actor===B&&access[1]));
    await expect(propose({host,principal:f.principal,id:'third',summary:'No second proposal for the same visit'})).rejects.toThrow('LIFE_STUDIO_VISIT_USED');
  });
  // The first recipe may share the same versioned implementation with the
  // second but target permissions remain independently scoped.
  const combined=composeLifeInstrumentCatalog(adapters);
  // Exercise just the bounded metadata preflight, not eight simulated assets.
  const prior=await f.disk.read(),capacityRecord={...prior,installation:undefined,installations:Array.from({length:8},(_,i)=>({
    worldKey:prior.worldKey,visitMinute:i,digest:reports[0].digest,id:'prior_device_'+i}))};
  await expect(planInstallations(capacityRecord,adapters[1],120)).rejects.toThrow('LIFE_INSTALLATION_LIMIT');
  expect(()=>composeLifeInstrumentCatalog(Array(9).fill(adapters[0]))).toThrow('LIFE_INSTALLATION_LIMIT');
  expect(combined.recipes).toHaveLength(layout.legacy?1:2);
  await f.open(combined,async()=>{});
  const installed=await f.disk.read();
  expect(installed.installation).toBeUndefined();
  expect(installed.installations.map(r=>[r.id,r.visitMinute])).toEqual([[firstId,0],[secondId,120]]);
  expect(installed.installations[1].digest).toBe(reports[1].digest);
  const finalRow=installed.installations[1];
  expect(installationCollection.safeParse(Array(9).fill(finalRow)).success).toBe(false);
  expect(()=>readInstallations({...installed,claimedStudioMinute:119},120)).toThrow('LIFE_INSTALLATION_CONFLICT');
  expect(()=>readInstallations(installed,119)).toThrow('LIFE_INSTALLATION_CONFLICT');
  expect(()=>readInstallations({...installed,installations:[finalRow,finalRow]},120)).toThrow('LIFE_INSTALLATION_CONFLICT');
  expect(installed.bundle.snapshot.objects.filter(o=>layout.ids.includes(o.id))).toHaveLength(2);
  expect(JSON.stringify(installed.installations)).not.toMatch(/authorize|allowUse|callback|credential/);
  await f.open(combined,async()=>{});
  expect(await f.disk.read()).toEqual(installed);
  const corrupt=structuredClone(installed);corrupt.claimedStudioMinute=121;
  await f.disk.write(corrupt);await unchanged(f,combined,'LIFE_INSTALLATION_CONFLICT');
  await f.disk.write(installed);
  await f.open(combined,async host=>{
    await host.wake(f.principal);
    const result=host.observe(f.peer).peerState.history.at(-1);
    expect(result,JSON.stringify(result)).toMatchObject({minute:120,action:'use:'+firstId+':'+layout.designs[0].candidate.recipe.id+'@1.0.0',status:'verified'});
    expect(result.use.jobs).toHaveLength(layout.designs[0].candidate.recipe.steps.length);
    expect(host.observe(f.reader).peerState).toBeUndefined();
    expect(host.observe(f.player).peerState).toBeUndefined();
  },true);
  access[0]=false;access[1]=true;f.at(180);
  // Dropping the first approved adapter leaves the first saved device inert,
  // without losing it or the remaining device's actual recipe.
  await f.open(adapters[1],async host=>{
    await host.wake(f.principal);
    const result=host.observe(f.peer).peerState.history.at(-1);
    expect(result,JSON.stringify(result)).toMatchObject({minute:180,action:'use:'+secondId+':'+layout.designs[1].candidate.recipe.id+'@1.0.0',status:'verified'});
    expect(result.use.jobs).toHaveLength(1);
    expect(host.observe(f.peer).peerState.memory.useEpisodes.events.map(e=>e.action)).toEqual([
      'use:'+firstId+':'+layout.designs[0].candidate.recipe.id+'@1.0.0','use:'+secondId+':'+layout.designs[1].candidate.recipe.id+'@1.0.0']);
  },true);
  // A later process need only supply the ordinary trusted runtime catalogue
  // for existing devices, never an original in-memory installation grant.
  const saved=await f.disk.read(),scene=await openScenePackage(saved.bundle,{extensionCodecs:[lifeEconomyCodec]});
  try{
    const normal={recipes:combined.recipes,authorize:q=>q.actor===B};
    const guard=installedDeviceGuard(scene,saved.installations,saved,normal);
    expect(guard(firstId)).toBe(true);expect(guard(secondId)).toBe(true);
    if(!layout.legacy){
      const changed=structuredClone(normal.recipes);
      changed[0].recipe.description+=' Changed implementation same version.';
      const mismatched=installedDeviceGuard(scene,saved.installations,saved,{recipes:changed});
      expect(mismatched(firstId)).toBe(false);expect(mismatched(secondId)).toBe(true);
      // A valid differently compiled resource can still be relabeled under
      // the old logical asset ID in a rehashed private bundle. The package
      // itself is structurally valid, but the approved device must be inert.
      const other=structuredClone(adapters[0].objects[0].asset);other.name='Alternate wind stop';
      other.motions[0].open=.65;other.components[2].color='#ff3344';
      await scene.addModel({id:'alternate_dial',asset:other,position:[-4,0,4]});
      const exported=(await scene.save()).value,alternateId=exported.snapshot.objects.find(o=>o.id==='alternate_dial').assetId;
      const actual=exported.assets.find(a=>a.id===alternateId),fake=structuredClone(saved.bundle),row=saved.installations[0];
      fake.assets[fake.assets.findIndex(a=>a.id===row.assetId)]={...actual,id:row.assetId};
      const {schema,schemaVersion,lock,...payload}=fake;
      fake.lock.content=createHash('sha256').update(canonicalJson(payload)).digest('hex');
      const forged=await openScenePackage(fake,{extensionCodecs:[lifeEconomyCodec]});
      try{
        const forgedGuard=installedDeviceGuard(forged,saved.installations,{...saved,bundle:fake},normal);
        expect(managedHostWorld(forged).store.get(firstId).manifest.parts.guide.targets.open).toBeCloseTo(.65);
        expect(forgedGuard(firstId)).toBe(false);expect(forgedGuard(secondId)).toBe(true);
      }finally{forged.close();}
    }
    const old=managedHostWorld(scene).store.get(firstId),assetId=old.assetId;
    await scene.remove({id:firstId});
    expect(guard(firstId)).toBe(false);expect(guard(secondId)).toBe(true);
    await scene.addModel({id:firstId,asset:'asset://sha256/'+assetId.slice(6),position:layout.poses[0],purposes:adapters[0].objects[0].purposes});
    expect(managedHostWorld(scene).store.get(firstId)).not.toBe(old);
    expect(guard(firstId)).toBe(false);expect(guard(secondId)).toBe(true);
    await scene.remove({id:firstId});
    await scene.addModel({id:firstId,asset:'builtin://chair',position:layout.poses[0],purposes:adapters[0].objects[0].purposes});
    expect(guard(firstId)).toBe(false);expect(guard(secondId)).toBe(true);
  }finally{scene.close();}
  f.at(240);access[1]=false;
  await f.open({recipes:combined.recipes,authorize:()=>false},async host=>{
    await host.wake(f.principal);
    expect(host.observe(f.peer).peerState.history.at(-1).action).not.toMatch(/^use:/);
    expect(host.observe(f.peer).peerState.memory.useEpisodes.events).toHaveLength(2);
  },true);
  expect((await f.disk.read()).installations).toEqual(saved.installations);
  f.at(300);access[1]=true;
  await f.open({recipes:[],authorize:()=>true},async host=>{
    await host.wake(f.principal);
    expect(host.observe(f.peer).peerState.history.at(-1).action).not.toMatch(/^use:/);
    expect(host.observe(f.peer).peerState.memory.useEpisodes.events).toHaveLength(2);
  },true);
  // Trusted maintenance can remove one physical device. Reopening the exact
  // existing approval never reinstalls it (including a legacy tombstone).
  const last=await f.disk.read(),maintenance=await openScenePackage(last.bundle,{extensionCodecs:[lifeEconomyCodec]});
  let removed;
  try{await maintenance.remove({id:firstId});removed={...last,bundle:(await maintenance.save()).value};}
  finally{maintenance.close();}
  await f.disk.write(removed);await f.open(combined,async()=>{});
  expect(await f.disk.read()).toEqual(removed);
  expect(removed.bundle.snapshot.objects.filter(o=>layout.ids.includes(o.id)).map(o=>o.id)).toEqual([secondId]);
  console.log('creator-collection-proof',JSON.stringify({world:layout.world,visits:saved.installations.map(r=>r.visitMinute),ids:layout.ids,
    assets:saved.bundle.snapshot.objects.filter(o=>layout.ids.includes(o.id)).map(o=>o.assetId),
    trials:reports.map(r=>r.trials.length),uses:saved.peerState.memory.useEpisodes.events.map(e=>({minute:e.minute,action:e.action,jobs:e.use.jobs})),legacy:Boolean(layout.legacy)}));
}),60000);

it('rejects the original wide observatory overlapping real jamb and body without changing the saved world',async()=>fixture('wide-placement-negative',async f=>{
  let adapter;
  await f.open(null,async host=>{
    await host.wake(f.principal);
    const result=await proposer({candidate:observatoryCandidate,criteria:observatoryCriteria,cases:observatoryCases})({host,principal:f.principal,id:'wide',summary:'Wide azimuth bench'});
    expect(result.status,JSON.stringify(result.attempts)).toBe('awaiting-approval');
    adapter=await approve(result.report,'wide_dial',[12,0,2.63],()=>true);
  });
  await unchanged(f,adapter,'LIFE_INSTALLATION_PLACEMENT_BLOCKED');
  expect((await f.disk.read()).installations).toBeUndefined();
}),30000);
