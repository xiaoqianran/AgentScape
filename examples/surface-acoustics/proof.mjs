import assert from 'node:assert/strict';

const plate=(type='drying_plate')=>({
  schema:'agentscape.mechanical-draft',schemaVersion:1,name:type.replaceAll('_',' '),type,body:'fixed',
  components:[{id:'Plate',shape:'box',position:[0,.05,0],size:[.8,.1,.8],color:'#927652',collision:true}],motions:[],
  simulation:{schema:'agentscape.simulation-profile',schemaVersion:1,model:'lumped-thermal-v1',
    material:{name:'metal',densityKgM3:1000,specificHeatJkgK:1000,conductivityWmK:1,provenance:'authored'},
    thermal:{mass:{mode:'explicit',massKg:1},initialTemperatureK:293.15,heatPowerW:0,ambientTemperatureK:293.15,
      ambientConductanceWPerK:0,contactConductanceWPerK:0}}
});
const box=(type,size,center=[0,0,0],body='fixed')=>({
  schema:'agentscape.mechanical-draft',schemaVersion:1,name:type.replaceAll('_',' '),type,body,
  components:[{id:'Body',shape:'box',position:center,size,color:'#666666',collision:true}],motions:[]
});
const slug=box('brass_weight',[.24,.24,.24],[0,0,0],'dynamic');
const step=(scene,n)=>{for(let i=0;i<n;i++)scene.step();};
const add=async(scene,id,asset,position)=>assert.equal((await scene.addModel({id,asset,position})).status,'succeeded');
const pose=position=>({position,quaternion:[0,0,0,1],scale:1});
const weather=(scene,value)=>scene.keyframes({operation:'replace',tracks:[
  {id:'weather',kind:'environment',keyframes:[{tick:0,value:{daylight:1,...value}}]}
]});
const rain={weather:'rain',humidity:1,precipitation:1};
const dry={weather:'clear',humidity:0,wind:[5,0,0]};
const surface=id=>({id,material:'metal',exposure:{type:'vertical-probe',localPosition:[0,.1,0]}});
const wetness=(mount,id)=>mount.read().surfaces.find(row=>row.id===id).wetness;
const exposure=(mount,id)=>mount.read().surfaces.find(row=>row.id===id).exposed;
const thermal=async(scene,id)=>(await scene.thermalExperiment({operation:'inspect',targetId:id})).value.state;
const hear=(scene,ids=['near','behind'])=>scene.observeAgents({actorIds:ids,view:'actor'}).observations;
const hasHeard=scene=>hear(scene).some(row=>row.sounds.some(sound=>sound.source==='weight'));
const obsConfig={sources:[{id:'weight',material:'metal'}]};
const project=name=>({schema:'agentscape.scene-project',schemaVersion:1,name,environment:{type:'builtin',id:'monument-hall'},objects:[]});

async function fixtures(scene,x,z,plateId,plateType){
  await add(scene,plateId,plate(plateType),[x,0,z]);
  await add(scene,'wall',box('acoustic_partition',[.18,2,2],[0,1,0]),[x+1,0,z]);
  await add(scene,'near','builtin://agent',[x-2,0,z]);
  await add(scene,'behind','builtin://agent',[x+2,0,z]);
  await add(scene,'weight',slug,[x,.12,z+3]);
  step(scene,30);
}
async function impact(scene,events,x,z){
  const before=events.length;
  await scene.setTransform({id:'weight',transform:pose([x,2,z])});
  for(let i=0;i<180;i++){
    scene.step();
    const event=events.slice(before).find(e=>e.category==='contact.impact'&&e.materials.every(m=>m==='metal')&&e.impulse>3);
    if(event){
      assert.equal(event.evidenceKind,'solver-contact');
      assert.equal(event.source,'weight');
      assert.ok(Math.abs(event.radius-12*(1-event.wetness*.4))<1e-8);
      return event;
    }
  }
  assert.fail('No actual high-impulse metal contact');
}
function hearImpact(scene,event){
  assert.equal(hasHeard(scene),false,'Contact hearing is delivered on the next fixed tick');
  scene.step();
  const [near,behind]=hear(scene).map(row=>row.sounds.find(sound=>sound.source===event.source&&sound.category===event.category));
  assert.ok(near&&behind,JSON.stringify({near,behind}));
  assert.equal(near.occluded,false);assert.equal(behind.occluded,true);
  assert.ok(near.audibility>behind.audibility);
  return {near:near.audibility,behind:behind.audibility};
}

// Dependency injection here lets the repository exercise exactly the same authored
// acceptance against source and an independent installed public Engine package.
export async function proveSurfaceAcoustics({open,mount,codec,mountHeater}){
  const options={extensionCodecs:[codec]};
  let a,b,reopened,first,second,restored,heater;
  try{
    a=await open({project:project('Rain garden drying bench'),...options});
    const events=[];
    await fixtures(a,0,4,'cold','garden_sample_plate');
    await add(a,'hot',plate('garden_sample_plate'),[-4,0,4]);
    await add(a,'covered',plate('garden_sample_plate'),[4,0,4]);
    await add(a,'roof',box('rain_canopy',[2,.2,2]),[4,2,4]);
    const config={...obsConfig,surfaces:['cold','hot','covered'].map(surface)};
    first=mount(a,{...config,onSound:event=>events.push(event)});
    assert.equal(exposure(first,'cold'),true);assert.equal(exposure(first,'covered'),false);
    assert.throws(()=>mount(a,config),{code:'SURFACE_ACOUSTICS_ALREADY_MOUNTED'});
    await weather(a,rain);step(a,600);
    const rainWet=wetness(first,'cold');
    assert.ok(Math.abs(rainWet-(1-Math.exp(-.5)))<1e-8);
    assert.equal(wetness(first,'hot'),rainWet);assert.equal(wetness(first,'covered'),0);
    heater=mountHeater(a,{id:'hot',watts:5000});heater.setPowered(true);
    await weather(a,dry);step(a,600);heater.setPowered(false);
    const hot=wetness(first,'hot'),cold=wetness(first,'cold'),temperatureK=(await thermal(a,'hot')).temperatureK;
    assert.ok(hot<cold&&cold<rainWet&&temperatureK>340);
    const wetEvent=await impact(a,events,0,4);
    const wetHearing=hearImpact(a,wetEvent);assert.ok(wetEvent.wetness>.3&&wetEvent.radius<12);

    // A second authored layout has a physical roof whose removal is actually
    // detected by the same vertical probe. Keep the plate dry for a control impact.
    b=await open({project:project('Sheltered brass listening workshop'),...options});
    await fixtures(b,-4,-2,'tray','workshop_receiver');
    await add(b,'awning',box('workshop_awning',[2,.2,2]),[-4,3,-2]);
    const dryEvents=[],dryConfig={...obsConfig,surfaces:[surface('tray')]};
    second=mount(b,{...dryConfig,onSound:event=>dryEvents.push(event)});
    await weather(b,rain);step(b,600);
    assert.equal(exposure(second,'tray'),false);assert.equal(wetness(second,'tray'),0);
    await weather(b,{weather:'clear',humidity:1});
    await b.setTransform({id:'awning',transform:pose([-8,3,-2])});step(b,1);
    assert.equal(exposure(second,'tray'),true);assert.equal(wetness(second,'tray'),0);
    const dryEvent=await impact(b,dryEvents,-4,-2);
    const dryHearing=hearImpact(b,dryEvent);
    assert.equal(dryEvent.wetness,0);assert.equal(dryEvent.radius,12);
    assert.ok(dryEvent.radius>wetEvent.radius&&dryHearing.near>wetHearing.near);

    // Actual contact cues and currently audible observations are not portable
    // behavior, and saved wetness does not automatically mount any system.
    const activeTimeline=a.snapshot().configuration.timeline;
    assert.ok(!activeTimeline.sounds.some(row=>row.cue.source==='weight'));
    const saved=first.snapshot();
    assert.throws(()=>codec.parse({...saved,callback:'forged'}));
    assert.throws(()=>codec.parse({...saved,surfaces:[saved.surfaces[0],saved.surfaces[0]]}));
    assert.throws(()=>codec.parse({...saved,schemaVersion:99}));
    await a.extensionState.set(codec.id,saved,{required:true});
    const bundle=(await a.save()).value;
    await assert.rejects(open({bundle}),/Unsupported scene extension/);
    reopened=await open({bundle,...options});
    assert.deepEqual(reopened.extensionState.get(codec.id),saved);
    assert.equal(hasHeard(reopened),false);
    step(reopened,30);assert.deepEqual(reopened.extensionState.get(codec.id),saved);
    assert.throws(()=>mount(reopened,{...config,snapshot:{...saved,sources:saved.sources.map(row=>({...row,assetId:'incorrect'}))}}),
      {code:'SURFACE_ACOUSTICS_CONFIG_MISMATCH'});
    restored=mount(reopened,{...config,snapshot:saved});
    assert.deepEqual(restored.snapshot(),saved);
    step(reopened,60);
    assert.ok(wetness(restored,'cold')<saved.surfaces.find(row=>row.id==='cold').wetness);
    const restoredWetness=wetness(restored,'cold');

    // Actual pending solver cue cannot be delivered to same-ID replacement
    // even when the new entity has the identical compiled asset.
    step(a,30);
    const pending=await impact(a,events,0,4);
    assert.ok(!a.snapshot().configuration.timeline.cues.some(row=>row.cue.source===pending.source));
    await a.remove({id:'weight'});await add(a,'weight',slug,[0,0,7]);step(a,2);
    assert.equal(hasHeard(a),false);
    assert.deepEqual(first.read().sources,[{id:'weight',status:'retired'}]);
    assert.deepEqual(first.snapshot().sources,[]);
    first.dispose();assert.throws(()=>first.snapshot(),{code:'SURFACE_ACOUSTICS_CLOSED'});
    return {rainWet,coveredWet:0,hot,cold,temperatureK,wetRadius:wetEvent.radius,dryRadius:dryEvent.radius,
      wetImpulse:wetEvent.impulse,dryImpulse:dryEvent.impulse,wetHearing,dryHearing,restoredWetness,retiredCueBlocked:true};
  }finally{restored?.dispose();second?.dispose();first?.dispose();heater?.dispose();reopened?.close();b?.close();a?.close();}
}
