import {it,expect,vi} from 'vitest';
import {Mesh,PlaneGeometry,MeshBasicMaterial,Texture} from 'three';
import {createPowerBus,powerBusStateCodec} from '../../sdk/extras/power.js';
import {createDisplayDevice} from '../../sdk/extras/display.js';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {mountSceneHeater} from '../../application/scene/SceneHeater.js';
import {managedHostWorld} from '../../application/scene/ManagedHostBindings.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';

const dt=1/60;
const draft={
  schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Electric test block',type:'electric_test_block',body:'fixed',
  components:[{id:'Body',shape:'box',position:[0,.25,0],size:[.5,.5,.5],color:'#b2774a',collision:true}],motions:[],
  simulation:{schema:'agentscape.simulation-profile',schemaVersion:1,model:'lumped-thermal-v1',
    material:{name:'test block',densityKgM3:1000,specificHeatJkgK:1000,conductivityWmK:1,provenance:'authored'},
    thermal:{mass:{mode:'explicit',massKg:1},initialTemperatureK:293.15,heatPowerW:5,ambientTemperatureK:293.15,
      ambientConductanceWPerK:0,contactConductanceWPerK:0}}
};
const project={schema:'agentscape.scene-project',schemaVersion:1,name:'Power bench',
  environment:{type:'builtin',id:'monument-hall'},objects:[]};
function screen(){
  const mesh=new Mesh(new PlaneGeometry(),new MeshBasicMaterial()),original=mesh.material,leases=[];
  const open=vi.fn(()=>{const texture=new Texture(),dispose=vi.fn(()=>texture.dispose());leases.push({texture,dispose});return {texture,dispose};});
  const device=createDisplayDevice(mesh,{sources:new Map([['public',{open}]]),authorize:id=>id==='public'});
  return {mesh,device,open,leases,dispose(){device.dispose();expect(mesh.material).toBe(original);mesh.geometry.dispose();original.dispose();}};
}
const bindScreen=(bus,id,ratedW,f)=>bus.bindLoad({id,ratedW,identity:f.device,setPowered:f.device.setPower,readPowered:()=>f.device.read().visible});
const bindHeat=(bus,id,ratedW,heater)=>bus.bindLoad({id,ratedW,identity:heater,setPowered:heater.setPowered,readPowered:heater.readPowered,isRetired:heater.isRetired});
const thermal=async(scene,id)=>(await scene.thermalExperiment({operation:'inspect',targetId:id})).value.state;
const tick=(scene,n=60)=>{for(let i=0;i<n;i++)scene.step();};

it('powers real display and simulated heater from one bus, trips on overload, isolates a second circuit and restores quiescent state',async()=>{
  installHeadlessAssetIO();
  const options={extensionCodecs:[powerBusStateCodec]};
  let scene=await openScene({project,...options});
  const a=createPowerBus({capacityW:1000,fixedDt:dt}),b=createPowerBus({capacityW:200,fixedDt:dt});
  const tv=screen(),board=screen();let restored,reopened,heater,extra,newHeater,unsub;
  try{
    await scene.addModel({id:'warm_plate',asset:draft,position:[-2,0,0]});
    await scene.addModel({id:'reserve_plate',asset:draft,position:[2,0,0]});
    heater=mountSceneHeater(scene,{id:'warm_plate',watts:750});
    extra=mountSceneHeater(scene,{id:'reserve_plate',watts:200});
    expect(()=>mountSceneHeater(scene,{id:'warm_plate',watts:10})).toThrow('already has a heater');
    const h=bindHeat(a,'heat',750,heater),t=bindScreen(a,'tv',200,tv),r=bindHeat(a,'reserve',200,extra),notice=bindScreen(b,'board',100,board);
    expect(()=>bindScreen(b,'wrong',50,tv)).toThrow('POWER_BUS_CONSUMER_IN_USE');
    h.request(true);t.request(true);notice.request(true);
    await tv.device.switchSource('public');await board.device.switchSource('public');const boardTexture=board.mesh.material.map;
    expect(tv.mesh.material.map).toBe(tv.leases[0].texture);
    expect(a.read()).toMatchObject({capacityW:1000,requestedW:950,armedW:950,deliveredW:950,tripped:false});
    unsub=scene.subscribeSimulationStep(delta=>{a.step(delta);b.step(delta);});
    tick(scene);
    expect(a.read().energyJ).toBe(950);expect(b.read().energyJ).toBe(100);
    expect(await thermal(scene,'warm_plate')).toMatchObject({heatPowerW:755,heatCapacityJPerK:1000});
    expect((await thermal(scene,'warm_plate')).temperatureK).toBeCloseTo(293.905,7);
    expect(()=>a.snapshot()).toThrow('POWER_BUS_QUIESCE_REQUIRED');
    r.request(true);
    expect(a.read()).toMatchObject({tripped:true,reason:'OVERLOAD',requestedW:1150,deliveredW:0});
    expect(tv.mesh.material.visible).toBe(false);expect(tv.mesh.material.map).toBeNull();expect(tv.leases[0].dispose).toHaveBeenCalledOnce();
    expect((await thermal(scene,'warm_plate')).heatPowerW).toBe(5);
    expect((await thermal(scene,'reserve_plate')).heatPowerW).toBe(5);
    expect(board.mesh.material.visible).toBe(true);expect(board.mesh.material.map).toBe(boardTexture);
    expect(()=>a.resetBreaker()).toThrow('POWER_BUS_OVERLOAD');
    a.setSupply(false);expect(()=>a.resetBreaker()).toThrow('POWER_BUS_SUPPLY_OFF');a.setSupply(true);
    expect(a.read().tripped).toBe(true);tick(scene);
    expect(a.read().energyJ).toBe(950);expect(b.read().energyJ).toBe(200);
    expect((await thermal(scene,'warm_plate')).temperatureK).toBeCloseTo(293.910,7);
    r.request(false);a.resetBreaker();
    expect(a.read()).toMatchObject({tripped:false,deliveredW:950});
    expect(tv.mesh.material.visible).toBe(true);expect(tv.mesh.material.map).toBeNull();expect(tv.open).toHaveBeenCalledOnce();
    tick(scene);expect(a.read().energyJ).toBe(1900);
    expect((await thermal(scene,'warm_plate')).temperatureK).toBeCloseTo(294.665,7);
    expect(a.quiesce()).toMatchObject({requestedW:950,armedW:0,deliveredW:0});
    const snapshot=a.snapshot();expect(snapshot.energyMilliWattTicks*dt/1000).toBe(1900);
    expect(snapshot.loads.map(row=>[row.id,row.requested])).toEqual([['heat',true],['reserve',false],['tv',true]]);
    expect((await thermal(scene,'warm_plate')).heatPowerW).toBe(5);
    await scene.extensionState.set(powerBusStateCodec.id,snapshot,{required:true});
    const bundle=(await scene.save()).value;
    unsub();unsub=null;a.dispose();b.dispose();heater.dispose();extra.dispose();scene.close();
    await expect(openScenePackage(bundle)).rejects.toThrow('Unsupported scene extension');
    reopened=await openScenePackage(bundle,options);
    expect((await thermal(reopened,'warm_plate')).temperatureK).toBeCloseTo(294.665,7);
    expect((await thermal(reopened,'warm_plate')).heatPowerW).toBe(5);
    const data=reopened.extensionState.get(powerBusStateCodec.id);
    expect(data).toEqual(snapshot);
    expect(()=>createPowerBus({capacityW:999,snapshot:data})).toThrow('POWER_BUS_CONFIG_MISMATCH');
    restored=createPowerBus({capacityW:1000,snapshot:data});
    expect(restored.read()).toMatchObject({requestedW:950,armedW:0,deliveredW:0,energyJ:1900});
    newHeater=mountSceneHeater(reopened,{id:'warm_plate',watts:750});
    expect(()=>bindHeat(restored,'heat',749,newHeater)).toThrow('POWER_BUS_LOAD_MISMATCH');
    const fresh=bindHeat(restored,'heat',750,newHeater);
    expect(fresh.read()).toMatchObject({requested:true,bound:true,armed:false,powered:false,deliveredW:0});
    const stop=reopened.subscribeSimulationStep(delta=>restored.step(delta));
    try{
      tick(reopened);expect(restored.read().energyJ).toBe(1900);
      expect((await thermal(reopened,'warm_plate')).heatPowerW).toBe(5);
      fresh.request(true);tick(reopened);expect(restored.read().energyJ).toBe(2650);
      expect((await thermal(reopened,'warm_plate')).temperatureK).toBeCloseTo(295.425,7);
    }finally{stop();}
    console.log('power-bus-proof',JSON.stringify({firstCircuitJ:1900,secondCircuitJ:300,restoredJ:2650,
      coldRestoreW:5,measuredTemperatureK:(await thermal(reopened,'warm_plate')).temperatureK,displayOpens:tv.open.mock.calls.length}));
    expect(fresh.dispose()).toBe(true);expect(()=>fresh.request(true)).toThrow('POWER_BUS_LOAD_STALE');
    const replacement=bindHeat(restored,'heat',750,newHeater);expect(replacement.read().requested).toBe(false);
    replacement.dispose();expect((await thermal(reopened,'warm_plate')).heatPowerW).toBe(5);
  }finally{
    unsub?.();restored?.dispose();a.dispose();b.dispose();heater?.dispose();extra?.dispose();newHeater?.dispose();
    tv.dispose();board.dispose();reopened?.close();scene.close();
  }
},60000);

it('does not transfer a heater binding to a same-named replacement thermal object',async()=>{
  installHeadlessAssetIO();const scene=await openScene({project});
  let old,next;
  try{
    await scene.addModel({id:'plate',asset:draft,position:[0,0,0]});
    old=mountSceneHeater(scene,{id:'plate',watts:300});old.setPowered(true);
    expect((await thermal(scene,'plate')).heatPowerW).toBe(305);
    await scene.remove({id:'plate'});await scene.addModel({id:'plate',asset:draft,position:[0,0,0]});
    expect(()=>old.setPowered(true)).toThrow('HEATER_BINDING_STALE');
    expect((await thermal(scene,'plate')).heatPowerW).toBe(5);
    next=mountSceneHeater(scene,{id:'plate',watts:300});next.setPowered(true);
    old.dispose();expect((await thermal(scene,'plate')).heatPowerW).toBe(305);
    next.dispose();expect((await thermal(scene,'plate')).heatPowerW).toBe(5);
  }finally{old?.dispose();next?.dispose();scene.close();}
},30000);

function load(bus,id,ratedW){
  let on=false,fails=false;
  const identity={},setPowered=vi.fn(value=>{if(fails&&!value)throw Error('cannot switch off');on=value;});
  const bound=bus.bindLoad({id,ratedW,identity,setPowered,readPowered:()=>on});
  return {bound,identity,setPowered,actual:()=>on,tamper:value=>{on=value;},failOff:value=>{fails=value;}};
}
it('is fail-closed on tamper/uncertain cleanup, never records uncertain energy, and attempts all stop operations',()=>{
  const bus=createPowerBus({capacityW:50,fixedDt:.1}),a=load(bus,'a',20),b=load(bus,'b',20);
  a.bound.request(true);b.bound.request(true);bus.step(.1);expect(bus.read().energyJ).toBe(4);
  a.failOff(true);b.tamper(false);
  expect(bus.read()).toMatchObject({tripped:true,faulted:true,reason:'OUTPUT_FAULT',deliveredW:null,energyJ:4});
  expect(b.actual()).toBe(false);expect(()=>bus.step(.1)).toThrow('POWER_BUS_OUTPUT_UNVERIFIED');
  expect(()=>bus.snapshot()).toThrow('POWER_BUS_QUIESCE_REQUIRED');
  expect(()=>bus.resetBreaker()).toThrow('POWER_BUS_CLEANUP_UNVERIFIED');
  a.failOff(false);bus.read();bus.resetBreaker();expect(bus.read().deliveredW).toBe(40);
  a.failOff(true);expect(()=>bus.dispose()).toThrow('POWER_BUS_CLEANUP_UNVERIFIED');expect(b.actual()).toBe(false);
  a.failOff(false);bus.dispose();expect(a.actual()).toBe(false);
});
it('validates bounded fixed-step data and never re-arms a saved load or grants stale/duplicate identities',()=>{
  const bus=createPowerBus({capacityW:.3,fixedDt:.1}),a=load(bus,'a',.1),b=load(bus,'b',.2);
  a.bound.request(true);b.bound.request(true);expect(bus.read().tripped).toBe(false);
  expect(()=>bus.step(.2)).toThrow('POWER_BUS_INVALID_DT');for(let i=0;i<10;i++)bus.step(.1);
  expect(bus.read().energyJ).toBe(.3);
  bus.quiesce();const saved=bus.snapshot();
  expect(()=>powerBusStateCodec.parse({...saved,callback:'forged'})).toThrow();
  expect(()=>powerBusStateCodec.parse({...saved,energyMilliWattTicks:Infinity})).toThrow();
  expect(()=>powerBusStateCodec.parse({...saved,loads:[saved.loads[0],saved.loads[0]]})).toThrow();
  expect(()=>powerBusStateCodec.parse({...saved,loads:Array(2)})).toThrow();
  expect(()=>createPowerBus({capacityW:.3,fixedDt:1/60,snapshot:saved})).toThrow('POWER_BUS_CONFIG_MISMATCH');
  const restored=createPowerBus({capacityW:.3,fixedDt:.1,snapshot:saved});
  expect(restored.read()).toMatchObject({requestedW:.3,armedW:0,deliveredW:0,energyJ:.3});
  expect(restored.read().loads.every(row=>!row.bound&&!row.armed&&row.powered===null)).toBe(true);
  expect(()=>restored.bindLoad({id:'a',ratedW:.1,identity:a.identity,setPowered:a.setPowered,readPowered:a.actual})).toThrow('POWER_BUS_CONSUMER_IN_USE');
  a.bound.dispose();
  const fresh=restored.bindLoad({id:'a',ratedW:.1,identity:a.identity,setPowered:a.setPowered,readPowered:a.actual});
  expect(fresh.read()).toMatchObject({requested:true,armed:false,powered:false});
  expect(()=>a.bound.request(true)).toThrow('POWER_BUS_LOAD_STALE');
  fresh.request(true);expect(restored.read().deliveredW).toBe(.1);
  restored.dispose();bus.dispose();
});

it('trips before the next tick would overflow integer energy accounting',()=>{
  const empty=createPowerBus({capacityW:1,fixedDt:.1}),snapshot=empty.snapshot();empty.dispose();
  const bus=createPowerBus({capacityW:1,fixedDt:.1,snapshot:{...snapshot,energyMilliWattTicks:Number.MAX_SAFE_INTEGER-1}});
  const a=load(bus,'a',.002);
  a.bound.request(true);expect(bus.read()).toMatchObject({tripped:true,reason:'ENERGY_LIMIT',deliveredW:0});
  expect(a.actual()).toBe(false);expect(()=>bus.resetBreaker()).toThrow('POWER_BUS_ENERGY_LIMIT');
  expect(bus.quiesce().deliveredW).toBe(0);expect(bus.snapshot().energyMilliWattTicks).toBe(Number.MAX_SAFE_INTEGER-1);bus.dispose();
});

it('retires only the exact energized thermal node and keeps surviving load and meter independent',async()=>{
  installHeadlessAssetIO();const options={extensionCodecs:[powerBusStateCodec]};
  let scene=await openScene({project,...options}),restored,reopened,old,next,other,fresh;
  const bus=createPowerBus({capacityW:800});
  let stop;
  try{
    await scene.addModel({id:'a',asset:draft,position:[-2,0,0]});
    await scene.addModel({id:'b',asset:draft,position:[2,0,0]});
    old=mountSceneHeater(scene,{id:'a',watts:300});
    other=mountSceneHeater(scene,{id:'b',watts:300});
    const a=bindHeat(bus,'a',300,old),b=bindHeat(bus,'b',300,other);
    a.request(true);b.request(true);
    stop=scene.subscribeSimulationStep(delta=>bus.step(delta));tick(scene,1);
    expect(bus.read()).toMatchObject({deliveredW:600,energyJ:10});
    await scene.remove({id:'a'});
    expect(old.isRetired()).toBe(true);
    expect(()=>old.readPowered()).toThrow('HEATER_BINDING_STALE');
    expect(()=>old.setPowered(false)).toThrow('HEATER_BINDING_STALE');
    expect(()=>a.request(true)).toThrow('POWER_BUS_LOAD_STALE');
    expect(()=>a.read()).toThrow('POWER_BUS_LOAD_STALE');expect(a.dispose()).toBe(false);
    expect(bus.read()).toMatchObject({tripped:false,deliveredW:300,energyJ:10});
    expect((await thermal(scene,'b')).heatPowerW).toBe(305);
    tick(scene,1);expect(bus.read().energyJ).toBe(15);
    await scene.addModel({id:'a',asset:draft,position:[-2,0,0]});
    next=mountSceneHeater(scene,{id:'a',watts:300});
    const replacement=bindHeat(bus,'a',300,next);
    expect(replacement.read()).toMatchObject({requested:false,armed:false,powered:false});
    expect((await thermal(scene,'a')).heatPowerW).toBe(5);
    old.dispose();expect((await thermal(scene,'a')).heatPowerW).toBe(5);
    replacement.request(true);tick(scene,1);expect(bus.read().energyJ).toBe(25);
    // Deactivation is not retirement: the same thermal node is retained.
    const world=managedHostWorld(scene);
    await world.setObjectActive('a',false);
    expect(next.isRetired()).toBe(false);expect(next.readPowered()).toBe(false);
    expect(()=>next.setPowered(true)).toThrow('HEATER_BINDING_INACTIVE');
    expect(bus.read()).toMatchObject({tripped:true,deliveredW:0,energyJ:25});
    expect((await thermal(scene,'b')).heatPowerW).toBe(5);
    await world.setObjectActive('a',true);
    expect(next.readPowered()).toBe(false);expect(bus.read().deliveredW).toBe(0);
    bus.quiesce();bus.resetBreaker();
    expect(bus.read()).toMatchObject({tripped:false,deliveredW:0,energyJ:25});
    const snapshot=bus.snapshot();
    expect(snapshot.loads.map(x=>[x.id,x.requested])).toEqual([['a',true],['b',true]]);
    await scene.extensionState.set(powerBusStateCodec.id,snapshot,{required:true});
    const bundle=(await scene.save()).value;
    stop();stop=null;bus.dispose();old.dispose();next.dispose();other.dispose();scene.close();
    reopened=await openScenePackage(bundle,options);
    restored=createPowerBus({capacityW:800,snapshot:reopened.extensionState.get(powerBusStateCodec.id)});
    fresh=mountSceneHeater(reopened,{id:'a',watts:300});
    const revived=bindHeat(restored,'a',300,fresh);
    expect(revived.read()).toMatchObject({requested:true,armed:false,powered:false});
    expect((await thermal(reopened,'a')).heatPowerW).toBe(5);
    expect(restored.read()).toMatchObject({energyJ:25,deliveredW:0});
    revived.request(true);const end=reopened.subscribeSimulationStep(delta=>restored.step(delta));
    try{tick(reopened,1);}finally{end();}
    expect(restored.read().energyJ).toBe(30);
    // Explicit verified off also closes the old lease, without touching a new one.
    fresh.dispose();expect(fresh.isRetired()).toBe(true);
    expect(restored.read()).toMatchObject({tripped:false,energyJ:30,deliveredW:0});
    console.log('power-retirement-proof: 10J → 15J → 25J, surviving 305W, dormant retained, restored fresh 30J');
  }finally{stop?.();restored?.dispose();bus.dispose();old?.dispose();next?.dispose();other?.dispose();fresh?.dispose();reopened?.close();scene.close();}
},60000);

it('quarantines rejected live outputs until actual off is verified, not merely until bind throws',()=>{
  const bus=createPowerBus({capacityW:100,fixedDt:.1}),other=createPowerBus({capacityW:100,fixedDt:.1});
  const working=load(bus,'working',30);working.bound.request(true);bus.step(.1);
  const identity={};let on=true,offFails=true,readAsync=false;
  const config={id:'rejected',ratedW:30,identity,setPowered(value){if(offFails&&!value)throw Error('live');on=value;},
    readPowered:()=>readAsync?Promise.resolve(on):on};
  expect(()=>bus.bindLoad(config)).toThrow('POWER_BUS_BINDING_UNVERIFIED');
  expect(bus.read()).toMatchObject({tripped:true,faulted:true,deliveredW:null,energyJ:3});
  expect(bus.read().loads.find(x=>x.id==='rejected')).toMatchObject({quarantined:true,requested:false,armed:false,powered:true,deliveredW:null});
  expect(working.actual()).toBe(false);
  expect(()=>other.bindLoad(config)).toThrow('POWER_BUS_CONSUMER_IN_USE');
  expect(()=>bus.step(.1)).toThrow('POWER_BUS_OUTPUT_UNVERIFIED');
  expect(()=>bus.dispose()).toThrow('POWER_BUS_CLEANUP_UNVERIFIED');
  offFails=false;readAsync=true;
  expect(()=>bus.dispose()).toThrow('POWER_BUS_CLEANUP_UNVERIFIED');
  readAsync=false;expect(bus.read().loads.find(x=>x.id==='rejected').powered).toBe(false);
  expect(()=>bus.snapshot()).toThrow('POWER_BUS_QUIESCE_REQUIRED');
  bus.setSupply(true);bus.quiesce();bus.resetBreaker();
  expect(bus.read()).toMatchObject({tripped:false,faulted:false,deliveredW:0,energyJ:3});
  expect(bus.snapshot().loads.map(x=>x.id)).toEqual(['working']);
  const bound=other.bindLoad(config);expect(bound.read().powered).toBe(false);
  bound.dispose();other.dispose();bus.dispose();
});

it('keeps a live heater read fault distinct from retirement and never writes a replacement',async()=>{
  installHeadlessAssetIO();const scene=await openScene({project});
  const bus=createPowerBus({capacityW:600});let heater;
  try{
    await scene.addModel({id:'plate',asset:draft,position:[0,0,0]});
    heater=mountSceneHeater(scene,{id:'plate',watts:300});
    bindHeat(bus,'plate',300,heater).request(true);
    const world=managedHostWorld(scene);world.thermal.setHeatPower('plate',321);
    expect(heater.isRetired()).toBe(false);expect(()=>heater.dispose()).toThrow('Thermal power changed externally');
    expect(bus.read()).toMatchObject({tripped:true,faulted:true,deliveredW:null});
    expect(()=>bus.dispose()).toThrow('POWER_BUS_CLEANUP_UNVERIFIED');
    expect((await thermal(scene,'plate')).heatPowerW).toBe(321);
    world.thermal.setHeatPower('plate',305);
    bus.dispose();expect((await thermal(scene,'plate')).heatPowerW).toBe(5);heater.dispose();
    expect(heater.isRetired()).toBe(true);
  }finally{scene.close();}
},30000);

it('does not confuse an invalid, throwing or reentrant retirement proof with verified absence',()=>{
  const bus=createPowerBus({capacityW:100,fixedDt:.1});
  let on=false,proof='normal';
  const config={id:'load',ratedW:30,identity:{},setPowered:value=>{on=value;},readPowered:()=>on,
    isRetired(){if(proof==='reenter')return bus.read();if(proof==='async')return Promise.resolve(true);
      if(proof==='throw')throw Error('unknown device');return proof==='retired';}};
  const load=bus.bindLoad(config);
  load.request(true);bus.step(.1);
  for(const mode of ['reenter','async','throw']){
    proof=mode;
    expect(bus.read()).toMatchObject({tripped:true,faulted:true,deliveredW:0,energyJ:3});
    expect(on).toBe(false);expect(bus.read().loads[0].bound).toBe(true);
    expect(()=>bus.resetBreaker()).toThrow('POWER_BUS_CLEANUP_UNVERIFIED');
  }
  proof='normal';bus.quiesce();bus.resetBreaker();
  expect(bus.read().loads[0].bound).toBe(true);
  // Model the host's actual retirement, not a read failure or stale callback.
  proof='retired';expect(bus.read().loads).toEqual([]);
  expect(()=>load.read()).toThrow('POWER_BUS_LOAD_STALE');bus.dispose();
});
