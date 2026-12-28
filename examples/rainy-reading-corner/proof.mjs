import assert from 'node:assert/strict';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {Mesh,PlaneGeometry,MeshBasicMaterial,DataTexture} from 'three';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {compileSkillRecipe,runSkillRecipe} from '../../application/skills/SkillRecipe.js';
import {managedHostWorld} from '../../application/scene/ManagedHostBindings.js';
import {mountSceneSurfaceAcoustics,surfaceAcousticsStateCodec,readSceneSurfaceWetness} from '../../application/scene/SceneSurfaceAcoustics.js';
import {residentAffordances,withResidentOffers} from '../../apps/life/domain/residents/ResidentAffordances.mjs';
import {initial,advance,choose,plan} from '../../apps/life/domain/residents/ResidentRuntime.mjs';
import {prepare,coordinate as coordinatePair} from '../../apps/life/domain/residents/ResidentPair.mjs';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {createDisplayDevice,textureSource} from '../../sdk/extras/display.js';
import {createPowerBus,powerBusStateCodec} from '../../sdk/extras/power.js';

const component=(id,size,position,color='#70858c',parent=null)=>({id,shape:'box',size,position,color,parent,collision:true});
const draft=(type,components,motions=[])=>({schema:'agentscape.mechanical-draft',schemaVersion:1,name:type.replaceAll('_',' '),type,components,motions});
const box=(type,size,position=[0,0,0])=>draft(type,[component('Body',size,position)]);
const stool=draft('reading_stool',[component('Seat',[.55,.08,.48],[0,.32,0],'#a88660'),
  ...[-.2,.2].map((x,i)=>component('Leg'+i,[.09,.28,.4],[x,.14,0],'#795637'))]);
const rotary=draft('rainfall_dial',[component('Column',[.42,1.4,.42],[0,.7,0]),
  {id:'Pivot',shape:'group',size:[1,1,1],position:[0,1.55,0],color:'#ab9660',collision:false},
  component('Needle',[.33,.12,.14],[.1,0,0],'#c79a42','Pivot')],
  [{id:'guide',node:'Pivot',type:'revolute',axis:[0,1,0],limits:[0,1.2],open:1,mass:1,stiffness:160,damping:20}]);
const slider=draft('reading_group_marker',[component('Column',[.38,1.35,.38],[0,.675,0]),
  {id:'Pivot',shape:'group',size:[1,1,1],position:[0,1.51,0],color:'#7b9462',collision:false},
  component('Marker',[.24,.14,.24],[0,0,0],'#84a480','Pivot')],
  [{id:'guide',node:'Pivot',type:'prismatic',axis:[0,1,0],limits:[0,.55],open:.4,mass:1,stiffness:600,damping:30}]);
const notice=draft('reading_notice',[component('Board',[.9,.62,.10],[0,1.45,0],'#344754'),
  component('Post',[.12,1.12,.12],[0,.56,0]),component('Base',[.62,.1,.43],[0,.05,0])]);
const canopy=box('reading_canopy',[2.65,.18,3]);
const recipe=(id,cycle)=>({recipe:{schema:'agentscape.skill-recipe',schemaVersion:1,id,version:'1.0.0',
  description:cycle?'Sweep the rain dial and return to its rest stop.':'Raise the reading-group marker.',
  slots:['device'],steps:(cycle?['open','close']:['open']).map(name=>({slot:'device',source:'asset',name,partName:'guide'}))},
  criteria:[{id:'verified-stop',kind:'interaction-verified',targetId:'device',capability:cycle?'CLOSE':'OPEN',source:'physical-articulation',partName:'guide'}]});
const recipes=[recipe('sweep_rain_dial',true),recipe('raise_reading_marker',false)];
const purpose=(index,need)=>[{need,recipe:recipes[index].recipe.id,version:'1.0.0'}];
const actors=['curious_reader','social_reader'];
const profiles=[{music:0,sociability:0,curiosity:100},{music:0,sociability:100,curiosity:0}];
const objects=['rain_dial','group_marker'];
const actions=objects.map((id,i)=>'use:'+id+':'+recipes[i].recipe.id+'@1.0.0');
const pose=position=>({position,quaternion:[0,0,0,1],scale:1});
const step=(scene,n)=>{for(let i=0;i<n;i++)scene.step();};
const rain={weather:'rain',humidity:1,precipitation:1},dry={weather:'clear',humidity:1,precipitation:0};
const weather=(scene,value)=>scene.keyframes({operation:'replace',tracks:[
  {id:'weather',kind:'environment',keyframes:[{tick:0,value:{daylight:1,...value}}]}
]});
const project=name=>({schema:'agentscape.scene-project',schemaVersion:1,name,environment:{type:'builtin',id:'monument-hall'},objects:[]});
const surfaceConfig={surfaces:objects.map(id=>({id,material:'metal',exposure:{type:'vertical-probe',localPosition:[0,1.55,0]}}))};
const rank=(scene,service,minute=0)=>actors.map((id,i)=>service.rank(scene,id,{...initial(),profile:profiles[i]},minute).map(row=>row.action));
const readings=handle=>handle.read().surfaces.map(({id,wetness,exposed,status})=>({id,wetness,exposed,status}));
const add=async(scene,id,asset,position,properties={})=>{
  const result=await scene.addModel({id,asset,position,...properties});
  assert.equal(result.status,'succeeded',JSON.stringify(result));
};
async function populate(scene){
  const approach=[{id:'reader',position:[0,0,1.2],forward:[0,0,-1]}];
  await add(scene,objects[0],rotary,[-1.7,0,4],{purposes:purpose(0,'curiosity'),interactionPoints:approach});
  await add(scene,objects[1],slider,[1.7,0,4],{purposes:purpose(1,'sociability'),interactionPoints:approach});
  await add(scene,'awning',canopy,[1.7,2.8,4.5]);
  await add(scene,'notice',notice,[0,0,2.1]);
  await add(scene,'left_seat',stool,[-2.9,0,6.5],{interactionPoints:[{id:'seat-approach',position:[0,0,.8],forward:[0,0,-1]}]});
  await add(scene,'right_seat',stool,[2.9,0,6.5],{interactionPoints:[{id:'seat-approach',position:[0,0,.8],forward:[0,0,-1]}]});
  await add(scene,actors[0],'builtin://agent',[-1.7,0,6.3]);
  await add(scene,actors[1],'builtin://agent',[1.7,0,6.3]);
  step(scene,30);
}
function policy(availability){
  const granted=new Set(actors.flatMap(actor=>objects.map(id=>actor+'|'+id)));
  const service=residentAffordances({recipes,authorize:({actor,target})=>granted.has(actor+'|'+target),...(availability?{availability}:{})});
  return {service,granted};
}
function bindBoard(scene,snapshot){
  // Local projection belongs to the exact physical notice object. A headless
  // test checks the real texture and delivered power, not displayed pixels.
  const world=managedHostWorld(scene),record=world.store.get('notice');
  const mesh=new Mesh(new PlaneGeometry(.9,.62),new MeshBasicMaterial()),original=mesh.material;
  mesh.position.fromArray(scene.inspectPhysics({id:'notice'}).position);mesh.position.y+=1.45;
  const texture=new DataTexture(new Uint8Array([37,92,112,255,211,188,141,255]),2,1);
  texture.needsUpdate=true;
  const current=()=>world.store.has('notice')&&world.store.get('notice')===record;
  const display=createDisplayDevice(mesh,{sources:new Map([['notice_local',textureSource(texture)]]),authorize:id=>id==='notice_local',isCurrent:current});
  const bus=createPowerBus({capacityW:100,...(snapshot?{snapshot}:{})});
  const load=bus.bindLoad({id:'notice',ratedW:35,identity:display,setPowered:display.setPower,readPowered:()=>display.read().visible,isRetired:()=>!current()});
  const stop=scene.subscribeSimulationStep(dt=>bus.step(dt));
  return {display,bus,load,texture,mesh,dispose(){stop();bus.dispose();display.dispose();assert.equal(mesh.material,original);mesh.geometry.dispose();original.dispose();texture.dispose();}};
}
async function waitJob({scene,job}){
  for(let i=0;i<2400&&scene.getJob(job.id).status==='running';i++){
    scene.step();if(i%12===0)await yieldTurn();else await Promise.resolve();
  }
  assert.notEqual(scene.getJob(job.id).status,'running');
}
async function seatPaths(scene){
  const positions=[];
  for(const [i,id] of ['left_seat','right_seat'].entries()){
    assert.equal(scene.inspectPhysics({id}).source,'solver');
    const point=scene.inspect(id).interactionPoints[0].world.position;
    const result=await scene.previewNavigation({actor:actors[i],position:point});
    assert.equal(result.reachable,true,JSON.stringify(result));
    positions.push(point);
  }
  assert.ok(Math.hypot(...positions[0].map((n,i)=>n-positions[1][i]))>1);
  return positions;
}
export async function proveRainyBaseline(){
  installHeadlessAssetIO();
  const scene=await openScene({project:project('Rainy reading corner baseline'),extensionCodecs:[surfaceAcousticsStateCodec,powerBusStateCodec]});
  let surface,board;
  try{
    await populate(scene);
    surface=mountSceneSurfaceAcoustics(scene,surfaceConfig);board=bindBoard(scene);
    const {service,granted}=policy(),seats=await seatPaths(scene);
    await weather(scene,dry);
    board.load.request(true);await board.display.switchSource('notice_local');
    assert.equal(board.mesh.material.map,board.texture);assert.equal(board.bus.read().deliveredW,35);
    const dryCandidates=rank(scene,service);assert.deepEqual(dryCandidates,actions.map(a=>[a]));
    await weather(scene,rain);step(scene,600);
    const wet=readings(surface),rainCandidates=rank(scene,service);
    assert.equal(wet.find(row=>row.id===objects[0]).exposed,true);
    assert.ok(wet.find(row=>row.id===objects[0]).wetness>.38);
    assert.equal(wet.find(row=>row.id===objects[1]).exposed,false);
    assert.equal(wet.find(row=>row.id===objects[1]).wetness,0);
    assert.deepEqual(rainCandidates,dryCandidates);
    board.load.request(false);assert.equal(board.mesh.material.map,null);assert.equal(board.bus.read().deliveredW,0);
    const noPowerCandidates=rank(scene,service);assert.deepEqual(noPowerCandidates,rainCandidates);
    granted.delete(actors[0]+'|'+objects[0]);const noGrant=rank(scene,service);
    assert.deepEqual(noGrant,[[],[actions[1]]]);granted.add(actors[0]+'|'+objects[0]);
    await scene.setTransform({id:objects[0],transform:pose([-1.7,0,12])});step(scene,1);
    const outOfView=rank(scene,service);assert.deepEqual(outOfView,[[],[actions[1]]]);
    await scene.setTransform({id:objects[0],transform:pose([-1.7,0,4])});step(scene,1);
    await scene.setTransform({id:'awning',transform:pose([8,2.8,4.5])});step(scene,600);
    const uncovered=readings(surface);assert.ok(uncovered.find(row=>row.id===objects[1]).wetness>.38);
    assert.deepEqual(rank(scene,service),dryCandidates);
    return {seats,dryCandidates,rainCandidates,noPowerCandidates,noGrant,outOfView,wet,uncovered,
      boardEnergyJ:board.bus.read().energyJ,physicalCandidatesUnaffectedByWetness:true};
  }finally{board?.dispose();surface?.dispose();scene.close();}
}
const conditions=objects.map((target,i)=>({target,recipe:recipes[i].recipe.id,version:'1.0.0',kind:'surface-wetness',maxWetness:.2}));
const coordinate=(scene,id)=>scene.inspect(id).actions.find(a=>a.action==='open').state.coordinate;
async function noJob(scene,service,actor,action,reason){
  const world=managedHostWorld(scene),before=world.simulation.snapshot(),revision=scene.getRevision();let jobs=0;
  const result=await service.execute(scene,actor,action,async()=>{jobs++;});
  assert.deepEqual(result,{verified:false,reason});assert.equal(jobs,0);
  assert.equal(scene.getRevision(),revision);assert.deepEqual(world.simulation.snapshot(),before);
  return result.reason;
}
export async function proveRainyAvailability(){
  installHeadlessAssetIO();
  const codecs=[surfaceAcousticsStateCodec,powerBusStateCodec];
  let scene=await openScene({project:project('Rainy reading corner'),extensionCodecs:codecs}),surface,board;
  try{
    await populate(scene);
    const {service,granted}=policy(conditions);
    assert.throws(()=>policy([{...conditions[0],sampleId:objects[1]}]),/INVALID_RESIDENT_AVAILABILITY/);
    assert.throws(()=>policy([{...conditions[0],maxWetness:NaN}]),/INVALID_RESIDENT_AVAILABILITY/);
    assert.throws(()=>policy([{...conditions[0],maxWetness:1.01}]),/INVALID_RESIDENT_AVAILABILITY/);
    assert.throws(()=>policy([{...conditions[0],version:'9.0.0'}]),/INVALID_RESIDENT_AVAILABILITY/);
    assert.throws(()=>policy(Array.from({length:129},(_,i)=>({...conditions[0],target:'sensor_'+i}))),/INVALID_RESIDENT_AVAILABILITY/);
    assert.throws(()=>policy([conditions[0],conditions[0]]),/INVALID_RESIDENT_AVAILABILITY/);
    assert.throws(()=>policy([{...conditions[0],read:()=>0}]),/INVALID_RESIDENT_AVAILABILITY/);
    assert.deepEqual(rank(scene,service),actions.map(a=>[a]));
    const missing=await noJob(scene,service,actors[0],actions[0],'OBJECT_PURPOSE_CONDITION_UNAVAILABLE');
    surface=mountSceneSurfaceAcoustics(scene,surfaceConfig);board=bindBoard(scene);
    await weather(scene,dry);
    board.load.request(true);await board.display.switchSource('notice_local');
    const beforeRain=rank(scene,service);assert.deepEqual(beforeRain,actions.map(a=>[a]));
    const chosenDry=beforeRain[0][0]; // A real rule decision, not model authorship.
    await weather(scene,rain);step(scene,600);
    const afterRain=rank(scene,service),wet=readings(surface);
    assert.deepEqual(afterRain,beforeRain);
    assert.deepEqual(rank(scene,policy().service),beforeRain,'Undeclared conditions leave ordinary discovery alone');
    const stale=await noJob(scene,service,actors[0],chosenDry,'OBJECT_PURPOSE_CONDITION_UNAVAILABLE');
    const decision=afterRain.map(c=>c[0]??'wait');
    assert.deepEqual(decision,actions);
    const wrongProfile={...initial(),profile:{music:0,sociability:0,curiosity:0}};
    assert.deepEqual(service.rank(scene,actors[1],wrongProfile,0),[]);
    board.load.request(false);
    assert.equal(board.mesh.material.map,null);assert.deepEqual(rank(scene,service),afterRain);
    granted.delete(actors[1]+'|'+objects[1]);
    assert.deepEqual(rank(scene,service),[[actions[0]],[]]);
    const revoked=await noJob(scene,service,actors[1],decision[1],'OBJECT_PURPOSE_UNAVAILABLE');
    granted.add(actors[1]+'|'+objects[1]);
    const outcome=await service.execute(scene,actors[1],decision[1],waitJob);
    assert.equal(outcome.verified,true,JSON.stringify(outcome));assert.equal(outcome.jobs.length,1);
    const receipt=await scene.waitJob(outcome.jobs[0]),raised=coordinate(scene,objects[1]);
    assert.equal(receipt.result.outcome.physicsVerified,true);assert.ok(raised>.35);
    assert.ok(Math.abs(coordinate(scene,objects[0]))<.04);
    const saved=surface.snapshot();board.bus.quiesce();const power=board.bus.snapshot();
    await scene.extensionState.set(surfaceAcousticsStateCodec.id,saved,{required:true});
    await scene.extensionState.set(powerBusStateCodec.id,power,{required:true});
    const bundle=(await scene.save()).value;
    surface.dispose();surface=null;board.dispose();board=null;scene.close();
    await assert.rejects(openScenePackage(bundle),/Unsupported scene extension/);
    scene=await openScenePackage(bundle,{extensionCodecs:codecs});
    assert.throws(()=>scene.getJob(outcome.jobs[0]));
    assert.deepEqual(scene.extensionState.get(surfaceAcousticsStateCodec.id),saved);
    assert.deepEqual(rank(scene,service),actions.map(a=>[a])); // Candidate is not authority.
    await noJob(scene,service,actors[1],actions[1],'OBJECT_PURPOSE_CONDITION_UNAVAILABLE');
    assert.equal(readSceneSurfaceWetness(scene,objects[0]),null);
    surface=mountSceneSurfaceAcoustics(scene,{...surfaceConfig,snapshot:saved});
    board=bindBoard(scene,power);assert.equal(board.bus.read().deliveredW,0);
    assert.equal(board.mesh.material.map,null);assert.equal(board.display.read().sourceId,null);
    assert.ok(Math.abs(coordinate(scene,objects[1])-raised)<.02);
    assert.equal(readSceneSurfaceWetness(scene,objects[0]),saved.surfaces.find(row=>row.id===objects[0]).wetness);
    assert.equal(readSceneSurfaceWetness(scene,objects[1]),0);
    // Permission is constructed independently on the new host.
    const fresh=policy(conditions);fresh.granted.clear();
    assert.deepEqual(rank(scene,fresh.service),[[],[]]);
    for(const actor of actors)for(const id of objects)fresh.granted.add(actor+'|'+id);
    await scene.setTransform({id:'awning',transform:pose([8,2.8,4.5])});
    await weather(scene,rain);step(scene,600);
    assert.ok(readSceneSurfaceWetness(scene,objects[1])>.38);
    assert.deepEqual(rank(scene,fresh.service),actions.map(a=>[a]));
    // Keep a non-condition control alive beside the conditioned wet target.
    assert.ok(rank(scene,policy([conditions[0]]).service)[1].includes(actions[1]));
    const old=managedHostWorld(scene).store.get(objects[0]);
    await scene.remove({id:objects[0]});
    await add(scene,objects[0],rotary,[-1.7,0,4],{purposes:purpose(0,'curiosity')});
    assert.notEqual(managedHostWorld(scene).store.get(objects[0]),old);
    assert.equal(readSceneSurfaceWetness(scene,objects[0]),null);
    assert.equal(surface.read().surfaces.find(row=>row.id===objects[0]).status,'retired');
    await noJob(scene,fresh.service,actors[0],actions[0],'OBJECT_PURPOSE_CONDITION_UNAVAILABLE');
    surface.dispose();surface=null;
    assert.equal(readSceneSurfaceWetness(scene,objects[1]),null);
    assert.deepEqual(rank(scene,fresh.service),actions.map(a=>[a]));
    return {beforeRain,afterRain,wet,decision,missing,stale,revoked,raised,jobId:outcome.jobs[0],
      restoredRaised:coordinate(scene,objects[1]),oldJobUnknown:true,retiredInert:true,boardUnarmed:true};
  }finally{board?.dispose();surface?.dispose();scene.close();}
}

// Different device, different world position and 90-degree yaw. A condition
// changing after the first actual job cannot authorize the second.
export async function proveInterruptedWetRecipe(){
  installHeadlessAssetIO();
  const scene=await openScene({project:project('Covered archive reading station')});
  let surface;
  try{
    const actor='archive_reader',target='archive_lift',entry=recipe('cycle_archive_lift',true),
      local={...slider,type:'archive_letter_lift',name:'Archive letter lift'};
    await add(scene,target,local,[4,0,-2],{purposes:[{need:'curiosity',recipe:entry.recipe.id,version:'1.0.0'}],
      interactionPoints:[{id:'reader',position:[0,0,1.2],forward:[0,0,-1]}]});
    const yaw=[0,Math.SQRT1_2,0,Math.SQRT1_2];
    await scene.setTransform({id:target,transform:{...pose([4,0,-2]),quaternion:yaw}});
    await add(scene,'awning',canopy,[4,2.8,-2]);
    await add(scene,actor,'builtin://agent',[4,0,.3]);
    step(scene,30);
    const config={surfaces:[{id:target,material:'metal',exposure:{type:'vertical-probe',localPosition:[0,1.55,0]}}]};
    surface=mountSceneSurfaceAcoustics(scene,config);
    await weather(scene,dry);
    const condition={target,recipe:entry.recipe.id,version:'1.0.0',kind:'surface-wetness',maxWetness:.2};
    const authorize=({actor:a,target:t})=>a===actor&&t===target;
    const service=residentAffordances({recipes:[entry],authorize,availability:[condition]});
    const action='use:'+target+':'+entry.recipe.id+'@1.0.0',state={...initial(),profile:profiles[0]};
    const offered=service.rank(scene,actor,state,0).map(r=>r.action);
    assert.deepEqual(offered,[action]);
    assert.equal(readSceneSurfaceWetness(scene,target),0);
    const compiled=compileSkillRecipe(entry.recipe,entry.criteria),base={actor,bindings:{device:target},requirePhysics:true};
    let sampled=0;
    const forbidden=await runSkillRecipe(scene,compiled,{...base,authorize:()=>false,checkAvailability:()=>{sampled++;return true;}});
    assert.equal(forbidden.value.reason,'SKILL_RECIPE_FORBIDDEN');assert.equal(sampled,0);
    const before=managedHostWorld(scene).simulation.snapshot(),revision=scene.getRevision();
    for(const checkAvailability of [()=>false,()=>{throw Error('Unavailable sensor');},async()=>{throw Error('Async condition');}]){
      const result=await runSkillRecipe(scene,compiled,{...base,authorize,checkAvailability});
      assert.equal(result.value.reason,'SKILL_RECIPE_CONDITION_UNAVAILABLE');assert.equal(result.mutation,'none');
      assert.deepEqual(result.value.steps,[]);
    }
    assert.deepEqual(managedHostWorld(scene).simulation.snapshot(),before);assert.equal(scene.getRevision(),revision);
    const jobs=[];
    const interrupt=async context=>{
      await waitJob(context);const done=await scene.waitJob(context.job.id);
      jobs.push(done);assert.equal(done.result.outcome.physicsVerified,true);
      if(jobs.length===1){
        await scene.setTransform({id:'awning',transform:pose([9,2.8,-2])});
        await weather(scene,rain);step(scene,600);
        assert.ok(readSceneSurfaceWetness(scene,target)>.38);
        assert.ok(scene.observeAgents({actorIds:[actor],view:'actor'}).observations[0].observations.some(item=>item.id===target));
      }
    };
    const result=await service.execute(scene,actor,action,interrupt);
    assert.equal(result.verified,false);assert.equal(result.reason,'SKILL_RECIPE_CONDITION_UNAVAILABLE');
    assert.equal(jobs.length,1);const after=coordinate(scene,target);assert.ok(after>.35);
    assert.equal(scene.getJob(jobs[0].id).status,'succeeded');
    // Explicit fresh host condition and real reset: the low-level recipe result
    // must retain its own first-step receipt as partial evidence, never mark
    // an incomplete sequence verified.
    surface.dispose();surface=mountSceneSurfaceAcoustics(scene,config);
    await weather(scene,dry);
    const close=scene.interact({action:'invoke',source:'asset',actor,target,name:'close',partName:'guide',args:{}});
    await waitJob({scene,job:close});assert.equal((await scene.waitJob(close.id)).result.outcome.physicsVerified,true);
    await scene.setTransform({id:'awning',transform:pose([4,2.8,-2])});
    assert.equal(readSceneSurfaceWetness(scene,target),0);
    const anchor=scene.inspect(target).interactionPoints[0].world.position;assert.ok(Math.abs(anchor[0]-5.2)<1e-5);
    jobs.length=0;
    const partial=await runSkillRecipe(scene,compiled,{...base,authorize,
      waitJob:interrupt,checkAvailability:({target:id})=>{const wetness=readSceneSurfaceWetness(scene,id);return wetness!==null&&wetness<=.2;}});
    assert.equal(partial.status,'failed');assert.equal(partial.value.reason,'SKILL_RECIPE_CONDITION_UNAVAILABLE');
    assert.equal(partial.verification.status,'unverified');assert.equal(partial.value.steps.length,1);
    assert.equal(partial.value.steps[0].verification,'verified');assert.equal(partial.value.steps[0].jobId,jobs[0].id);
    assert.equal(jobs.length,1);assert.ok(coordinate(scene,target)>.35);
    return {offered,anchor,after,wetness:readSceneSurfaceWetness(scene,target),firstJob:partial.value.steps[0].jobId,
      reason:partial.value.reason,partialEvidence:partial.value.steps.length,secondJobCreated:false};
  }finally{surface?.dispose();scene.close();}
}
// Independent denied-state pairs use real solver jobs and count only the
// mounted sensor's distinctive vertical 20 m query after the first receipt.
// The instrumentation delegates every query to the actual backend.
export async function proveConditionObservationBoundary(){
  installHeadlessAssetIO();
  const results=[];
  for(const reason of ['hidden','revoked'])for(const wet of [false,true]){
    const scene=await openScene({project:project('Reader condition boundary '+reason+' '+wet)});
    let surface,restoreRaycast;
    try{
      const actor='boundary_reader',target='boundary_dial',entry=recipe('cycle_boundary_dial',true);
      await add(scene,target,rotary,[0,0,4],{purposes:[{need:'curiosity',recipe:entry.recipe.id,version:'1.0.0'}]});
      await add(scene,actor,'builtin://agent',[0,0,6.3]);step(scene,30);
      surface=mountSceneSurfaceAcoustics(scene,{surfaces:[{id:target,material:'metal',exposure:{type:'vertical-probe',localPosition:[0,1.55,0]}}]});
      await weather(scene,dry);
      let broad=true,counting=false,queries=0,observedAfter,wetness;
      const authorize=({actor:a,target:t,request})=>a===actor&&t===target&&(request!==null||broad);
      const service=residentAffordances({recipes:[entry],authorize,availability:[{target,recipe:entry.recipe.id,
        version:'1.0.0',kind:'surface-wetness',maxWetness:.2}]});
      const action='use:'+target+':'+entry.recipe.id+'@1.0.0';
      assert.deepEqual(service.rank(scene,actor,{...initial(),profile:profiles[0]},0).map(r=>r.action),[action]);
      const physics=managedHostWorld(scene).physics,raycast=physics.raycast;
      physics.raycast=function(from,to,options){
        if(counting&&options?.excludeId===target&&Math.abs(from[0]-to[0])<1e-8&&Math.abs(from[2]-to[2])<1e-8&&Math.abs(to[1]-from[1]-20)<1e-6)queries++;
        return raycast.call(this,from,to,options);
      };
      restoreRaycast=()=>{physics.raycast=raycast;};
      const jobs=[];
      const outcome=await service.execute(scene,actor,action,async context=>{
        await waitJob(context);const done=await scene.waitJob(context.job.id);jobs.push(done);
        assert.equal(done.result.outcome.physicsVerified,true);
        if(jobs.length!==1)return;
        if(reason==='hidden')await scene.setTransform({id:actor,transform:pose([18,0,18])});
        else broad=false; // Concrete request grant remains true.
        await weather(scene,wet?rain:dry);step(scene,600);
        wetness=readSceneSurfaceWetness(scene,target); // explicit trusted diagnostic, before counting
        observedAfter=scene.observeAgents({actorIds:[actor],view:'actor'}).observations[0].observations.some(item=>item.id===target);
        assert.equal(observedAfter,reason==='revoked');
        assert.ok(wet?wetness>.38:wetness===0);
        if(reason==='hidden')assert.ok(scene.inspect(target,{actor}).capabilities.some(c=>c.name==='close'&&c.canApproach===true));
        counting=true;
      });
      const expected=reason==='hidden'?'SKILL_RECIPE_CONDITION_UNAVAILABLE':'SKILL_RECIPE_FORBIDDEN';
      assert.equal(outcome.verified,false);assert.equal(outcome.reason,expected);
      assert.equal(jobs.length,1);assert.equal(queries,0);
      const coordinateAfter=coordinate(scene,target);assert.ok(coordinateAfter>.9);
      assert.equal(scene.getJob(jobs[0].id).status,'succeeded');
      results.push({reason,wet,wetness,observedAfter,queries,coordinateAfter,jobs:jobs.length,denial:outcome.reason,firstJob:jobs[0].id});
    }finally{restoreRaycast?.();surface?.dispose();scene.close();}
  }
  return results;
}

// Same world tick, observations, permissions, and resident history. Vary only
// mounted moisture values, then explicitly acquire a proximal sensor reading.
export async function proveLimitedKnowledge(){
  installHeadlessAssetIO();
  const scene=await openScene({project:project('Limited knowledge reading corner')});
  let surface;
  try{
    await populate(scene);
    const {service,granted}=policy(conditions);
    const actor=actors[0],action=actions[0];
    const context={worldKey:crypto.randomUUID(),actorId:actor,gameMinute:0};
    const state={...initial(),profile:profiles[0]},peerState={...initial(),profile:profiles[1]};
    const config=value=>({...surfaceConfig,surfaces:surfaceConfig.surfaces.map(row=>({...row,wetness:row.id===objects[0]?value:0}))});
    const capture=()=>scene.observeAgents({actorIds:actors,view:'actor'});
    async function decisionPackage(){
      const offers=service.rank(scene,actor,state,0,context);
      const intent=withResidentOffers(plan(state,0,'street',undefined,profiles[0]),offers);
      const pair=[prepare(state,profiles[0],0,'street'),prepare(peerState,profiles[1],0,'street')];
      pair[0].intent=withResidentOffers(pair[0].intent,offers);
      pair[1].intent=withResidentOffers(pair[1].intent,service.rank(scene,actors[1],peerState,0,{...context,actorId:actors[1]}));
      let modelView;
      const model=await choose(intent,view=>{modelView=view;return {actionId:intent.choice};});
      return {observations:capture(),intent,pair,rule:await choose(intent),utility:await choose(intent,'utility'),model,modelView,duo:coordinatePair(pair,0)};
    }
    surface=mountSceneSurfaceAcoustics(scene,config(0));
    const dryPackage=await decisionPackage();
    assert.equal(service.observeCondition(scene,actor,action).status,'unknown'); // too far
    surface.dispose();
    surface=mountSceneSurfaceAcoustics(scene,config(.4));
    assert.equal(readSceneSurfaceWetness(scene,objects[0]),.4);
    const wetPackage=await decisionPackage();
    assert.deepEqual(wetPackage,dryPackage);
    assert.equal(service.observeCondition(scene,actor,action).status,'unknown');
    await noJob(scene,service,actor,action,'OBJECT_PURPOSE_CONDITION_UNAVAILABLE');
    await scene.setTransform({id:actor,transform:pose([-1.7,0,5.05])});
    const observation=service.observeCondition(scene,actor,action);
    assert.equal(observation.status,'observed',JSON.stringify({observation,report:capture().observations[0]}));
    assert.equal(observation.value,'wet');
    const before=managedHostWorld(scene).simulation.snapshot();
    const result=await service.execute(scene,actor,action,async()=>{throw Error('must not dispatch');});
    assert.deepEqual(result,{verified:false,reason:'OBJECT_PURPOSE_OBSERVED_WET'});
    assert.deepEqual(managedHostWorld(scene).simulation.snapshot(),before);
    const learned=advance(state,0,{action,source:'rule',use:result},false,[],0,context);
    const next={...context,gameMinute:61};
    const known=service.rank(scene,actor,learned,61,next).find(o=>o.action===action);
    assert.deepEqual(known.knowledge,{status:'historical',value:'wet',minute:0});
    assert.deepEqual(service.rank(scene,actor,learned,61,{...next,worldKey:crypto.randomUUID()}).find(o=>o.action===action).knowledge,{status:'unknown'});
    granted.delete(actor+'|'+objects[0]);
    assert.deepEqual(service.observeCondition(scene,actor,action),{status:'unknown'});
    assert.ok(!service.rank(scene,actor,learned,61,next).some(o=>o.action===action));
    return {samePolicyPackage:true,observation,history:known.knowledge,revoked:true};
  }finally{surface?.dispose();scene.close();}
}
