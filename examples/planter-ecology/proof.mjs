import assert from 'node:assert/strict';
import {setImmediate as yieldTurn} from 'node:timers/promises';

export const plant=(type='nursery_box',thermal=true)=>({
  schema:'agentscape.mechanical-draft',schemaVersion:1,name:type.replaceAll('_',' '),type,body:'fixed',
  components:[
    {id:'Bed',shape:'box',position:[0,.2,0],size:[.8,.4,.8],color:'#856b4e',collision:true},
    {id:'Sprout',shape:'cylinder',position:[0,.62,0],size:[.14,.44,.14],color:'#43794c',collision:false}
  ],motions:[],
  ...(thermal?{simulation:{schema:'agentscape.simulation-profile',schemaVersion:1,model:'lumped-thermal-v1',
    material:{name:'soil sample',densityKgM3:1000,specificHeatJkgK:1000,conductivityWmK:1,provenance:'authored'},
    thermal:{mass:{mode:'explicit',massKg:1},initialTemperatureK:293.15,heatPowerW:0,
      ambientTemperatureK:293.15,ambientConductanceWPerK:0,contactConductanceWPerK:0}}}:{})
});
const box=(type,size,center=[0,0,0])=>({schema:'agentscape.mechanical-draft',schemaVersion:1,name:type.replaceAll('_',' '),type,body:'fixed',
  components:[{id:'Body',shape:'box',position:center,size,color:'#56776d',collision:true}],motions:[]});
const component=(id,shape,position,size,color,parent=null,collision=true)=>({id,shape,position,size,color,parent,collision});
export const valve={
  schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Nursery irrigation gate',type:'irrigation_gate',body:'fixed',
  components:[component('Foot','box',[0,.1,0],[.9,.2,.8],'#5e7865'),
    component('Upright','box',[-.4,.85,0],[.12,1.3,.12],'#74563e'),
    component('Lift','group',[0,.9,0],[1,1,1],'#abc2a2',null,false),
    component('Gate','box',[0,0,0],[.58,.12,.60],'#a6c7a6','Lift'),
    component('Handle','box',[0,0,.34],[.14,.10,.08],'#edc18c','Lift')],
  motions:[{id:'tap',node:'Lift',type:'prismatic',axis:[0,1,0],limits:[0,.6],open:.5,mass:1,friction:.4,stiffness:600,damping:30}]
};
const project=name=>({schema:'agentscape.scene-project',schemaVersion:1,name,environment:{type:'builtin',id:'monument-hall'},objects:[]});
const step=(scene,n)=>{for(let i=0;i<n;i++)scene.step();};
const add=async(scene,id,asset,position,extra={})=>assert.equal((await scene.addModel({id,asset,position,...extra})).status,'succeeded');
const pose=position=>({position,quaternion:[0,0,0,1],scale:1});
const weather=(scene,value)=>scene.keyframes({operation:'replace',tracks:[
  {id:'sky',kind:'environment',keyframes:[{tick:0,value:{daylight:1,...value}}]}
]});
const thermal=(scene,id)=>scene.thermalExperiment({operation:'inspect',targetId:id}).then(r=>r.value.state);
const get=(mount,id)=>mount.read().beds.find(b=>b.id===id);
const near=(a,b,tolerance=1e-7)=>assert.ok(Math.abs(a-b)<=tolerance,JSON.stringify({a,b,tolerance}));
const balance=bed=>near(bed.initialWaterL+bed.ledger.rainL+bed.ledger.irrigationL-bed.ledger.evaporationL-bed.ledger.transpirationL-bed.ledger.overflowL,bed.waterL);
const bed=id=>({id,areaM2:1.2,capacityL:1,exposure:{type:'vertical-probe',localPosition:[0,.45,0]},
  growthSeconds:60,stressSeconds:60});
async function waitJob({scene,job,signal}){
  for(let i=0;i<3600&&scene.getJob(job.id).status==='running';i++){
    signal?.throwIfAborted();scene.step();if(i%12===0)await yieldTurn();else await Promise.resolve();
  }
}
const recipe=name=>({schema:'agentscape.skill-recipe',schemaVersion:1,id:name+'_irrigation_gate',version:'1.0.0',
  description:'Move the actual irrigation gate',slots:['gate'],steps:[{slot:'gate',source:'asset',name,partName:'tap'}]});
const criterion=name=>[{id:'actual-gate',kind:'interaction-verified',targetId:'gate',capability:name.toUpperCase(),
  source:'physical-articulation',partName:'tap'}];
export async function provePlanterEcology({open,mount,codec,mountHeater,compileSkillRecipe,runSkillRecipe}){
 const options={extensionCodecs:[codec]};
 let a,b,reopened,first,second,restored,heater;
 try{
  a=await open({project:project('Seedling rain nursery'),...options});
  for(const [id,x] of [['cold',0],['hot',-4],['sheltered',4]])await add(a,id,plant(),[x,0,4]);
  await add(a,'canopy',box('nursery_canopy',[2,.2,2]),[4,2,4]);
  const nurseryConfig={beds:['hot','cold','sheltered'].map(bed),model:{rainMmPerHour:360,evaporationMmPerHour:30,transpirationMmPerHour:2}};
  first=mount(a,nurseryConfig);
  assert.equal(get(first,'cold').exposed,true);assert.equal(get(first,'sheltered').exposed,false);
  await weather(a,{weather:'rain',humidity:1,precipitation:1});step(a,600);
  const wet=get(first,'cold'),covered=get(first,'sheltered');
  near(wet.ledger.rainL,1.2);assert.ok(wet.ledger.overflowL>.19);
  assert.equal(covered.ledger.rainL,0);assert.equal(covered.waterL,0);assert.equal(covered.growth,0);
  near(get(first,'hot').waterL,wet.waterL);
  heater=mountHeater(a,{id:'hot',watts:5000});heater.setPowered(true);
  await weather(a,{weather:'clear',humidity:0,wind:[5,0,0]});step(a,600);heater.setPowered(false);
  const hot=get(first,'hot'),cold=get(first,'cold'),dryControl=get(first,'sheltered'),temperatureK=(await thermal(a,'hot')).temperatureK;
  assert.ok(temperatureK>340&&hot.waterL<cold.waterL&&hot.ledger.evaporationL>cold.ledger.evaporationL);
  assert.equal(dryControl.growth,0);assert.ok(dryControl.health<cold.health);
  for(const row of first.read().beds)balance(row);
  // One explicitly accelerated authored day/night cycle on the existing timeline.
  const day={weather:'clear',daylight:1,humidity:.5};
  await a.keyframes({operation:'replace',tracks:[{id:'sky',kind:'environment',interpolation:'step',keyframes:[
    {tick:0,value:day},{tick:60,value:{...day,daylight:0}},{tick:120,value:day}
  ]}]});
  await a.keyframes({operation:'play'});step(a,60);
  assert.equal((await a.keyframes({operation:'status'})).value.environment.daylight,0);
  step(a,60);assert.equal((await a.keyframes({operation:'status'})).value.environment.daylight,1);
  const nurserySaved=first.snapshot();assert.equal(nurserySaved.beds[0].ageTicks,1320);
  await a.extensionState.set(codec.id,nurserySaved,{required:true});
  const nurseryBundle=(await a.save()).value;
  await assert.rejects(open({bundle:nurseryBundle}),/Unsupported scene extension/);
  const nurseryReopen=await open({bundle:nurseryBundle,...options});
  try{
    const m=mount(nurseryReopen,{...nurseryConfig,snapshot:nurseryReopen.extensionState.get(codec.id)});
    try{assert.deepEqual(m.snapshot(),nurserySaved);step(nurseryReopen,60);
      assert.equal(m.snapshot().beds[0].ageTicks,1380);for(const row of m.read().beds)balance(row);
    }finally{m.dispose();}
  }finally{nurseryReopen.close();}

  // A different community roof layout, actual compiled valve and a finite
  // shared reservoir. Two different flows must split scarcity proportionally.
  const opening=compileSkillRecipe(recipe('open'),criterion('open'));
  const closing=compileSkillRecipe(recipe('close'),criterion('close'));
  const purpose={need:'curiosity',recipe:opening.recipe.id,version:opening.recipe.version};
  const hasPurposeRecipe=ref=>ref.recipe===purpose.recipe&&ref.version===purpose.version;
  const host={...options,hasPurposeRecipe};
  b=await open({project:project('Drought roof irrigation cooperative'),...host});
  await add(b,'keeper','builtin://agent',[-3,0,1]);
  await add(b,'gate',valve,[-3,0,-4],{level:'interactive',purposes:[purpose],interactionPoints:[
    {id:'operator',position:[-1.25,0,0],forward:[1,0,0]}
  ]});
  await add(b,'tank',box('roof_tank',[.8,1.4,.8],[0,.7,0]),[7,0,4]);
  await add(b,'herbs',plant('roof_herb_box',false),[3,0,4]);await add(b,'flowers',plant('roof_flower_box',false),[-5,0,4]);
  step(b,30);
  const roofBed=(id,flowLps,capacityL)=>({...bed(id),capacityL,exposure:{type:'authored',exposed:true},
    irrigation:{valveId:'gate',partName:'tap',flowLps}});
  const roofConfig={beds:[roofBed('herbs',.6,.6),roofBed('flowers',.3,.4)],tank:{id:'tank',capacityL:2,initialWaterL:1.1},
    model:{rainMmPerHour:0,evaporationMmPerHour:2,transpirationMmPerHour:2}};
  await weather(b,{weather:'clear',humidity:0,wind:[2,0,0]});
  second=mount(b,roofConfig);assert.deepEqual(second.read().beds.map(row=>row.id),['flowers','herbs']);
  second.setIrrigationEnabled('herbs',true);second.setIrrigationEnabled('flowers',true);step(b,60);
  assert.equal(second.read().tank.waterL,1.1);assert.equal(get(second,'herbs').valveFraction,0);
  const run=(scene,compiled,allowed)=>runSkillRecipe(scene,compiled,{actor:'keeper',bindings:{gate:'gate'},
    authorize:({actor,target,request})=>allowed&&actor==='keeper'&&target==='gate'&&(!request||request.source==='asset'&&request.partName==='tap'&&['open','close'].includes(request.name)),
    requirePhysics:true,waitJob});
  const denied=await run(b,opening,false);assert.equal(denied.value.reason,'SKILL_RECIPE_FORBIDDEN');assert.equal(denied.value.steps.length,0);
  assert.equal(second.read().tank.waterL,1.1);
  second.quiesce();
  const opened=await run(b,opening,true);assert.equal(opened.outcome.physicsVerified,true,JSON.stringify(opened));
  const actualOpen=b.inspect('gate',{actor:'keeper'}).actions.find(x=>x.action==='open'&&x.partName==='tap').state.coordinate;
  assert.ok(actualOpen>.4);assert.ok(get(second,'herbs').valveFraction>.8);
  second.setIrrigationEnabled('herbs',true);second.setIrrigationEnabled('flowers',true);step(b,60);
  assert.throws(()=>second.snapshot(),{code:'PLANTER_QUIESCE_REQUIRED'});
  second.quiesce();
  const saved=second.snapshot(),f=get(second,'flowers'),h=get(second,'herbs');
  assert.ok(saved.tank.waterL>0&&saved.tank.waterL<.4);
  near(h.ledger.irrigationL,2*f.ledger.irrigationL);
  near(saved.tank.waterL+h.ledger.irrigationL+f.ledger.irrigationL,1.1);
  assert.ok(f.growth>0&&h.growth>0);balance(f);balance(h);
  assert.throws(()=>codec.parse({...saved,tank:{...saved.tank,waterL:saved.tank.waterL+.1}}),{code:'PLANTER_WATER_BALANCE'});
  await b.extensionState.set(codec.id,saved,{required:true});
  const bundle=(await b.save()).value;
  reopened=await open({bundle,...host});assert.deepEqual(reopened.extensionState.get(codec.id),saved);
  // Reordered author input matches the same canonical descriptor. The open
  // joint is restored but never revives the old irrigation authorization.
  const reordered={...roofConfig,beds:[...roofConfig.beds].reverse()};
  assert.throws(()=>mount(reopened,{...reordered,beds:reordered.beds.map((row,i)=>i?row:{...row,capacityL:row.capacityL+.1}),snapshot:saved}),
    {code:'PLANTER_CONFIG_MISMATCH'});
  restored=mount(reopened,{...reordered,snapshot:saved});
  assert.deepEqual(restored.snapshot(),saved);step(reopened,120);
  assert.equal(restored.read().tank.waterL,saved.tank.waterL);
  assert.ok(get(restored,'herbs').valveFraction>.8);assert.equal(get(restored,'herbs').irrigationEnabled,false);
  restored.setIrrigationEnabled('flowers',true);restored.setIrrigationEnabled('herbs',true);step(reopened,120);
  const freshF=get(restored,'flowers'),freshH=get(restored,'herbs');
  near(restored.read().tank.waterL,0);near(freshH.ledger.irrigationL,2*freshF.ledger.irrigationL);
  near(freshF.ledger.irrigationL+freshH.ledger.irrigationL,1.1);balance(freshF);balance(freshH);
  const closed=await run(reopened,closing,true);assert.equal(closed.outcome.physicsVerified,true,JSON.stringify(closed));
  step(reopened,30);assert.equal(get(restored,'herbs').valveFraction,0);
  restored.quiesce();
  const retainedGrowth=get(restored,'flowers').growth,retiredBefore=get(restored,'herbs');
  await reopened.remove({id:'herbs'});await add(reopened,'herbs',plant('roof_herb_box',false),[3,0,4]);step(reopened,60);
  assert.equal(get(restored,'herbs').status,'retired');assert.equal(get(restored,'herbs').growth,retiredBefore.growth);
  assert.equal(get(restored,'herbs').waterL,retiredBefore.waterL);assert.equal(get(restored,'herbs').ageTicks,retiredBefore.ageTicks);
  assert.ok(get(restored,'flowers').growth>=retainedGrowth);
  assert.throws(()=>restored.setIrrigationEnabled('herbs',true),{code:'PLANTER_IRRIGATION_UNAVAILABLE'});
  assert.throws(()=>restored.snapshot(),{code:'PLANTER_CONFIG_STALE'});
  return {rainL:wet.ledger.rainL,overflowL:wet.ledger.overflowL,coveredRainL:covered.ledger.rainL,hotWaterL:hot.waterL,coldWaterL:cold.waterL,
    temperatureK,dryHealth:dryControl.health,dryGrowth:dryControl.growth,nurseryAgeTicks:nurserySaved.beds[0].ageTicks,
    openCoordinate:actualOpen,openJob:opened.value.steps[0].jobId,closeJob:closed.value.steps[0].jobId,
    savedTankL:saved.tank.waterL,restoredTankL:restored.read().tank.waterL,flowerIrrigationL:freshF.ledger.irrigationL,
    herbIrrigationL:freshH.ledger.irrigationL,flowerGrowth:freshF.growth,herbGrowth:freshH.growth,staleBindingBlocked:true};
 }finally{restored?.dispose();second?.dispose();first?.dispose();heater?.dispose();reopened?.close();b?.close();a?.close();}
}
