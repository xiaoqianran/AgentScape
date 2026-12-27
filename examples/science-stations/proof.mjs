import assert from 'node:assert/strict';

const room=name=>({schema:'agentscape.scene-project',schemaVersion:1,name,
  environment:{type:'builtin',id:'monument-hall'},objects:[]});
const component=(id,size,position,color='#777e80',parent=null)=>({id,shape:'box',size,position,color,parent,collision:true});
const draft=(type,components,body='fixed',simulation)=>({schema:'agentscape.mechanical-draft',schemaVersion:1,
  name:type.replaceAll('_',' '),type,body,components,motions:[],...(simulation?{simulation}:{})});
const box=(type,size,position=[0,0,0],body='fixed',simulation)=>draft(type,[component('Body',size,position)],body,simulation);
const ambientK=293.15;
const material=(name,specificHeatJkgK=1000)=>({name,densityKgM3:1000,specificHeatJkgK,provenance:'authored'});
const thermal=(massKg,contactConductanceWPerK=0)=>({mass:{mode:'explicit',massKg},
  initialTemperatureK:ambientK,heatPowerW:0,ambientTemperatureK:ambientK,ambientConductanceWPerK:0,contactConductanceWPerK});
const sampleProfile={schema:'agentscape.simulation-profile',schemaVersion:1,model:'lumped-thermal-v1',
  material:material('authored sample'),thermal:thermal(.5,120)};
const sample=box('sealed_sample',[.22,.2,.22],[0,0,0],'dynamic',sampleProfile);
const caseProfile={schema:'agentscape.simulation-profile',schemaVersion:2,model:'thermal-network-v1',
  nodes:[{id:'root',partName:'$root',material:material('insulated case model'),thermal:thermal(1)},
    {id:'tray',partName:'tray_slide',material:material('conductive tray model',500),thermal:thermal(1,120)}],
  links:[{from:'root',to:'tray',conductanceWPerK:5}]};
const chamber={...draft('cold_chain_chamber',[
  component('Base',[.95,.2,.9],[0,.1,0],'#316c76'),
  component('Mast',[.1,1.12,.12],[-.4,.76,0],'#316c76'),
  component('Back',[.9,1.1,.1],[0,.75,-.4],'#316c76'),
  component('Lid',[.95,.12,.9],[0,1.36,0],'#316c76'),
  {id:'Slider',shape:'group',size:[1,1,1],position:[0,.55,0],color:'#ae935d',collision:false},
  component('Tray',[.58,.1,.6],[0,0,0],'#a88c56','Slider')
],'fixed',caseProfile),motions:[{id:'tray_slide',node:'Slider',type:'prismatic',axis:[0,1,0],
  limits:[0,.32],open:.25,mass:2,stiffness:800,damping:40}]};
const add=async(scene,id,asset,position)=>assert.equal((await scene.addModel({id,asset,position})).status,'succeeded');
const step=(scene,n)=>{for(let i=0;i<n;i++)scene.step();};
const closeEnough=(a,b,tolerance=1e-6)=>assert.ok(Math.abs(a-b)<=tolerance,JSON.stringify({a,b,tolerance}));
const inspect=async(scene,id)=>{
  const result=await scene.thermalExperiment({operation:'inspect',targetId:id});
  assert.equal(result.status,'succeeded');assert.equal(result.value.evidenceKind,'simulated-lumped-thermal');
  return result.value;
};
const readThermal=async scene=>{
  const device=await inspect(scene,'chamber'),inside=(await inspect(scene,'sample')).state,control=(await inspect(scene,'control')).state;
  const root=device.nodes.find(n=>n.id==='root').state, tray=device.nodes.find(n=>n.id==='tray').state;
  assert.equal(device.model,'thermal-network-v1');
  assert.equal(device.nodes.find(n=>n.id==='tray').partName,'tray_slide');
  const states={root,tray,inside,control};
  return {...states,energyJ:Object.values(states).reduce((sum,n)=>sum+n.internalEnergyJ,0)};
};
function bindHeaters(api,scene,bus){
  const tray=api.mountHeater(scene,{id:'chamber',nodeId:'tray',watts:400});
  const reserve=api.mountHeater(scene,{id:'chamber',nodeId:'root',watts:250});
  const bind=(id,watts,heater)=>bus.bindLoad({id,ratedW:watts,identity:heater,setPowered:heater.setPowered,
    readPowered:heater.readPowered,isRetired:heater.isRetired});
  try{return {main:bind('tray',400,tray),reserve:bind('reserve',250,reserve),dispose(){tray.dispose();reserve.dispose();}};}
  catch(error){tray.dispose();reserve.dispose();throw error;}
}
const scopeTemperature=result=>Object.fromEntries(['root','tray','inside','control'].map(k=>[k,result[k].temperatureK]));

// A controlled *authored* model: no ambient loss (ideal insulation), one
// actual contact path and one declared internal conductive link. All energy
// deltas use the existing SI node readback. No real lab-material calibration.
export async function proveOutageChamber(api,{readContacts}={}){
  const options={extensionCodecs:[api.powerCodec]};
  let scene,reopened,bus,restored,binding,fresh,stop,stopFresh;
  try{
    scene=await api.open({project:room('Cold-chain power outage chamber'),...options});
    await add(scene,'chamber',chamber,[0,0,4]);
    await add(scene,'sample',sample,[0,.72,4]);
    await add(scene,'control',sample,[3,.12,4]);
    step(scene,60);
    assert.equal(scene.inspectPhysics({id:'sample'}).source,'solver');
    assert.ok(Math.abs(scene.inspectPhysics({id:'sample'}).position[1]-.70)<.05,'Actual sample rests at tray height');
    const initial=await readThermal(scene);
    const contacts=readContacts?.(scene);
    if(contacts){
      assert.ok(contacts.some(c=>c.sourceId==='chamber'&&c.sourcePartName==='tray_slide'&&c.targetId==='sample'&&c.targetPartName==='$root'),JSON.stringify(contacts));
      assert.ok(!contacts.some(c=>c.sourceId==='control'||c.targetId==='control'),JSON.stringify(contacts));
    }
    bus=api.createBus({capacityW:500});binding=bindHeaters(api,scene,bus);
    binding.main.request(true);
    stop=scene.subscribeSimulationStep(dt=>bus.step(dt));
    const startTick=scene.inspectPhysics({id:'sample'}).tick;
    step(scene,360);
    assert.equal(scene.inspectPhysics({id:'sample'}).tick-startTick,360);
    const warm=await readThermal(scene),energyAtTrip=bus.read().energyJ;
    assert.equal(energyAtTrip,2400);
    closeEnough(warm.energyJ-initial.energyJ,energyAtTrip);
    assert.ok(warm.tray.temperatureK>warm.inside.temperatureK&&warm.inside.temperatureK>ambientK+.5);
    assert.equal(warm.control.temperatureK,ambientK);
    assert.equal(warm.tray.heatPowerW,400);assert.equal(warm.root.heatPowerW,0);
    const series=(await scene.thermalExperiment({operation:'series',targetId:'chamber',nodeId:'tray',limit:64})).value;
    assert.deepEqual(series.units,{timeSec:'s',temperatureK:'K',internalEnergyJ:'J',heatPowerW:'W'});
    assert.ok(series.samples.length<=64);closeEnough(series.samples.at(-1).nodes.tray.temperatureK,warm.tray.temperatureK);
    binding.reserve.request(true);
    const trip=bus.read();assert.equal(trip.reason,'OVERLOAD');assert.equal(trip.tripped,true);
    assert.equal(trip.requestedW,650);assert.equal(trip.deliveredW,0);
    assert.throws(()=>bus.resetBreaker(),{code:'POWER_BUS_OVERLOAD'});
    const off=await readThermal(scene);assert.equal(off.tray.heatPowerW,0);assert.equal(off.root.heatPowerW,0);
    step(scene,240);
    const outage=await readThermal(scene);
    // Power input halted, but heat continued to redistribute in the chamber.
    const outageEnergy=bus.read().energyJ;assert.equal(outageEnergy,energyAtTrip);closeEnough(outage.energyJ-initial.energyJ,energyAtTrip);
    assert.ok(outage.inside.temperatureK>warm.inside.temperatureK&&outage.tray.temperatureK<warm.tray.temperatureK);
    assert.equal(outage.control.temperatureK,ambientK);
    bus.quiesce();const saved=bus.snapshot();
    await scene.extensionState.set(api.powerCodec.id,saved,{required:true});
    const bundle=(await scene.save()).value;
    stop();stop=null;bus.dispose();binding.dispose();scene.close();scene=null;
    await assert.rejects(api.open({bundle}),/Unsupported scene extension/);
    reopened=await api.open({bundle,...options});
    const savedTemperature=await readThermal(reopened);
    assert.deepEqual(scopeTemperature(savedTemperature),scopeTemperature(outage));
    assert.equal(savedTemperature.tray.heatPowerW,0);
    assert.equal(savedTemperature.root.heatPowerW,0);
    assert.deepEqual(reopened.extensionState.get(api.powerCodec.id),saved);
    restored=api.createBus({capacityW:500,snapshot:saved});
    fresh=bindHeaters(api,reopened,restored);
    assert.equal(restored.read().tripped,true);assert.equal(restored.read().armedW,0);
    assert.equal(restored.read().deliveredW,0);assert.equal(restored.read().energyJ,2400);
    stopFresh=reopened.subscribeSimulationStep(dt=>restored.step(dt));
    step(reopened,60);
    closeEnough((await readThermal(reopened)).energyJ-initial.energyJ,2400);
    fresh.reserve.request(false);restored.resetBreaker();
    assert.equal(restored.read().deliveredW,0,'Reset does not revive old grant');
    fresh.main.request(true);step(reopened,60);
    const resumed=await readThermal(reopened);
    assert.equal(restored.read().energyJ,2800);closeEnough(resumed.energyJ-initial.energyJ,2800);
    assert.equal(resumed.tray.heatPowerW,400);assert.equal(resumed.control.temperatureK,ambientK);
    return {energyBeforeOutageJ:energyAtTrip,energyAfterOutageJ:outageEnergy,restoredEnergyJ:restored.read().energyJ,
      warm:scopeTemperature(warm),outage:scopeTemperature(outage),reopened:scopeTemperature(savedTemperature),
      resumed:scopeTemperature(resumed),energyBalanceErrorJ:resumed.energyJ-initial.energyJ-restored.read().energyJ,
      optionalCodecRequired:true,restoredUnarmed:true,...(contacts?{contacts}:{})};
  }finally{stop?.();stopFresh?.();restored?.dispose();fresh?.dispose();bus?.dispose();binding?.dispose();reopened?.close();scene?.close();}
}

const stationCoupon=box('metal_coupon',[.8,.1,.8],[0,.05,0]);
const impactor=box('standard_impactor',[.24,.24,.24],[0,0,0],'dynamic');
const canopy=box('physical_weather_canopy',[1.8,.2,1.8]);
const weather=(scene,value)=>scene.keyframes({operation:'replace',tracks:[
  {id:'weather',kind:'environment',keyframes:[{tick:0,value:{daylight:1,...value}}]}
]});
const transform=position=>({position,quaternion:[0,0,0,1],scale:1});
const surface=id=>({id,material:'metal',exposure:{type:'vertical-probe',localPosition:[0,.10,0]}});
const get=(mount,id)=>mount.read().surfaces.find(row=>row.id===id);
const hear=(scene,id,source)=>scene.observeAgents({actorIds:[id],view:'actor'}).observations[0].sounds.find(sound=>sound.source===source&&sound.category==='contact.impact');

// Matched geometry and authored weather, not a calibrated acoustic lab. Equal
// real impulses control the strength term; only the moisture parameter differs.
export async function proveWeatherStation(api){
  const options={extensionCodecs:[api.acousticsCodec]};
  const config={surfaces:['rain_coupon','covered_coupon'].map(surface),
    sources:['rain_impact','covered_impact'].map(id=>({id,material:'metal'}))};
  let scene,reopened,mount,restored;
  try{
    scene=await api.open({project:room('Outdoor weather material calibration station'),...options});
    for(const [id,x] of [['rain',-4],['covered',4]]){
      await add(scene,id+'_coupon',stationCoupon,[x,0,4]);
      await add(scene,id+'_impact',impactor,[x,.12,7]);
      await add(scene,id+'_listener','builtin://agent',[x,0,2]);
    }
    await add(scene,'canopy',canopy,[4,3,4]);
    step(scene,60);
    const events=[];
    mount=api.mountAcoustics(scene,{...config,onSound:event=>events.push(event)});
    assert.equal(get(mount,'rain_coupon').exposed,true);assert.equal(get(mount,'covered_coupon').exposed,false);
    await weather(scene,{weather:'rain',humidity:1,precipitation:1});
    step(scene,600);
    const wet=get(mount,'rain_coupon').wetness,dry=get(mount,'covered_coupon').wetness;
    closeEnough(wet,1-Math.exp(-.5),1e-8);assert.equal(dry,0);
    await weather(scene,{weather:'clear',humidity:1,precipitation:0});
    const before=events.length;
    await scene.setTransform({id:'rain_impact',transform:transform([-4,2,4])});
    await scene.setTransform({id:'covered_impact',transform:transform([4,2,4])});
    const hits={};let heard;
    for(let i=0;i<180;i++){
      scene.step();
      for(const e of events.slice(before)){
        if(e.category==='contact.impact'&&e.evidenceKind==='solver-contact'&&e.impulse>3&&e.materials.every(m=>m==='metal'))
          hits[e.source]??=e;
      }
      if(hits.rain_impact&&hits.covered_impact){
        assert.equal(hear(scene,'rain_listener','rain_impact'),undefined);
        assert.equal(hear(scene,'covered_listener','covered_impact'),undefined);
        scene.step();
        heard={wet:hear(scene,'rain_listener','rain_impact'),dry:hear(scene,'covered_listener','covered_impact')};
        break;
      }
    }
    const rain=hits.rain_impact,covered=hits.covered_impact;
    assert.ok(rain&&covered&&heard?.wet&&heard?.dry,JSON.stringify({hits,heard}));
    assert.equal(rain.tick,covered.tick);closeEnough(rain.impulse,covered.impulse,1e-3);
    closeEnough(rain.wetness,wet,1e-8);assert.equal(covered.wetness,0);
    closeEnough(rain.radius,12*(1-wet*.4),1e-8);assert.equal(covered.radius,12);
    assert.equal(heard.wet.occluded,false);assert.equal(heard.dry.occluded,false);
    assert.ok(heard.dry.audibility>heard.wet.audibility);
    assert.ok(scene.inspectPhysics({id:'rain_impact'}).position[1]<.30);
    // Remove the test weights from the exposure probes before measuring the
    // canopy alone; a weight resting on a coupon is also real occlusion.
    await scene.setTransform({id:'rain_impact',transform:transform([-4,.12,7])});
    await scene.setTransform({id:'covered_impact',transform:transform([4,.12,7])});
    step(scene,1);assert.equal(get(mount,'covered_coupon').exposed,false);
    await scene.setTransform({id:'canopy',transform:transform([7,3,4])});step(scene,1);
    assert.equal(get(mount,'covered_coupon').exposed,true);
    assert.equal(get(mount,'covered_coupon').wetness,0);
    const saved=mount.snapshot();
    assert.throws(()=>api.acousticsCodec.parse({...saved,callback:true}));
    await scene.extensionState.set(api.acousticsCodec.id,saved,{required:true});
    const bundle=(await scene.save()).value;
    await assert.rejects(api.open({bundle}),/Unsupported scene extension/);
    reopened=await api.open({bundle,...options});
    assert.equal(hear(reopened,'rain_listener','rain_impact'),undefined);
    assert.equal(hear(reopened,'covered_listener','covered_impact'),undefined);
    assert.deepEqual(reopened.extensionState.get(api.acousticsCodec.id),saved);
    step(reopened,30);assert.deepEqual(reopened.extensionState.get(api.acousticsCodec.id),saved);
    restored=api.mountAcoustics(reopened,{...config,snapshot:saved});
    assert.equal(get(restored,'covered_coupon').exposed,true);
    closeEnough(get(restored,'rain_coupon').wetness,wet,1e-8);
    await weather(reopened,{weather:'rain',humidity:1,precipitation:1});step(reopened,120);
    const exposedControl=get(restored,'covered_coupon').wetness;
    closeEnough(exposedControl,1-Math.exp(-.1),1e-8);
    return {wetness:wet,coveredWetness:dry,dropTick:rain.tick,wetImpulse:rain.impulse,dryImpulse:covered.impulse,
      wetRadius:rain.radius,dryRadius:covered.radius,wetAudibility:heard.wet.audibility,dryAudibility:heard.dry.audibility,
      previouslyCoveredWetnessAfter2sRain:exposedControl,optionalCodecRequired:true,noReplayedSound:true};
  }finally{restored?.dispose();mount?.dispose();reopened?.close();scene?.close();}
}
