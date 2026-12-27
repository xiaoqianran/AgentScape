import {z} from 'zod';
import {managedHostWorld} from './ManagedHostBindings.js';
import {surfaceExposureSchema,readSurfaceExposure,supportsPhysicalExposure} from './SceneExposure.js';
import {advancePlanterWater,emptyPlantLedger,MAX_PLANTER_LEDGER_L} from '../../modules/world/runtime/systems/PlanterWater.js';

const fail=code=>{throw Object.assign(new Error(code),{code});};
const id=z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/);
const assetId=z.string().min(1).max(256);
const unit=z.number().min(0).max(1);
const volume=z.number().min(0).max(10000);
const positiveVolume=z.number().min(.001).max(10000);
const seconds=z.number().min(1).max(1e8);
const coordinate=z.number().min(-100).max(100);
const modelSchema=z.object({
  rainMmPerHour:z.number().min(0).max(500),
  evaporationMmPerHour:z.number().min(0).max(100),
  transpirationMmPerHour:z.number().min(0).max(100)
}).strict();
const modelDefaults={rainMmPerHour:50,evaporationMmPerHour:1,transpirationMmPerHour:2};
const irrigationSchema=z.object({valveId:id,partName:id,flowLps:z.number().min(.0001).max(10)}).strict();
const bedShape={id,exposure:surfaceExposureSchema,areaM2:z.number().min(.01).max(100),capacityL:positiveVolume,
  initialWaterL:volume,initialGrowth:unit,initialHealth:unit,growthSeconds:seconds,stressSeconds:seconds,
  lightTransmission:unit,optimumC:z.number().min(-20).max(60),toleranceC:z.number().min(1).max(60)};
const bedInput=z.object({...bedShape,initialWaterL:volume.default(0),initialGrowth:unit.default(0),initialHealth:unit.default(1),
  growthSeconds:seconds.default(3600),stressSeconds:seconds.default(300),lightTransmission:unit.default(1),
  optimumC:bedShape.optimumC.default(22),toleranceC:bedShape.toleranceC.default(20),
  irrigation:irrigationSchema.nullable().default(null)}).strict();
const tankInput=z.object({id,capacityL:positiveVolume,initialWaterL:volume}).strict();
const unique=list=>new Set(list.map(row=>row.id)).size===list.length;
const bedsOf=schema=>z.array(schema).min(1).max(32).refine(unique);
const configSchema=z.object({model:modelSchema.partial().default({}),tank:tankInput.nullable().default(null),beds:bedsOf(bedInput)}).strict();
const ledgerNumber=z.number().min(0).max(MAX_PLANTER_LEDGER_L);
const ledgerSchema=z.object({rainL:ledgerNumber,irrigationL:ledgerNumber,evaporationL:ledgerNumber,transpirationL:ledgerNumber,overflowL:ledgerNumber}).strict();
const boundValve=irrigationSchema.extend({valveAssetId:assetId,closedCoordinate:coordinate,openCoordinate:coordinate}).refine(v=>v.closedCoordinate!==v.openCoordinate);
const bedState=z.object({...bedShape,assetId,irrigation:boundValve.nullable(),waterL:volume,growth:unit,health:unit,
  ageTicks:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),ledger:ledgerSchema}).strict();
const stateSchema=z.object({schema:z.literal('agentscape.planters'),schemaVersion:z.literal(1),fixedDt:z.number().min(.001).max(1),
  model:modelSchema,tank:tankInput.extend({assetId,waterL:volume}).nullable(),beds:bedsOf(bedState)}).strict();
const closeEnough=(a,b,scale)=>Math.abs(a-b)<=1e-7+1e-9*Math.max(1,scale);
const order=(a,b)=>a.id<b.id?-1:a.id>b.id?1:0;
function parseState(input){
  const s=stateSchema.parse(input);s.beds.sort(order);
  const assets=new Map();
  const remember=(key,asset)=>{
    if(assets.has(key)&&assets.get(key)!==asset)fail('PLANTER_CONFIG_MISMATCH');
    assets.set(key,asset);
  };
  let totalIrrigation=0;
  for(const bed of s.beds){
    remember(bed.id,bed.assetId);
    if(bed.initialWaterL>bed.capacityL||bed.waterL>bed.capacityL||bed.growth<bed.initialGrowth||
      bed.growth>bed.initialGrowth+bed.ageTicks*s.fixedDt/bed.growthSeconds+1e-8)fail('PLANTER_STATE_INVALID');
    if(bed.irrigation){
      if(!s.tank)fail('PLANTER_TANK_REQUIRED');
      remember(bed.irrigation.valveId,bed.irrigation.valveAssetId);
    }else if(bed.ledger.irrigationL!==0)fail('PLANTER_WATER_BALANCE');
    const {rainL,irrigationL,evaporationL,transpirationL,overflowL}=bed.ledger;
    const supplied=bed.initialWaterL+rainL+irrigationL;
    if(!closeEnough(bed.waterL,supplied-evaporationL-transpirationL-overflowL,supplied))fail('PLANTER_WATER_BALANCE');
    if(!bed.ageTicks&&(bed.waterL!==bed.initialWaterL||bed.growth!==bed.initialGrowth||bed.health!==bed.initialHealth||
      Object.values(bed.ledger).some(value=>value!==0)))fail('PLANTER_STATE_INVALID');
    totalIrrigation+=irrigationL;
  }
  if(s.tank){
    if(s.beds.some(b=>b.id===s.tank.id))fail('PLANTER_CONFIG_MISMATCH');
    remember(s.tank.id,s.tank.assetId);
    if(s.tank.initialWaterL>s.tank.capacityL||s.tank.waterL>s.tank.capacityL||
      !closeEnough(s.tank.waterL,s.tank.initialWaterL-totalIrrigation,s.tank.initialWaterL))fail('PLANTER_WATER_BALANCE');
  }else if(totalIrrigation!==0)fail('PLANTER_WATER_BALANCE');
  return s;
}
export const planterStateCodec=Object.freeze({id:'agentscape.planters',version:1,parse:parseState});
const descriptor=s=>JSON.stringify({fixedDt:s.fixedDt,model:s.model,
  tank:s.tank&&(({waterL,...row})=>row)(s.tank),
  beds:s.beds.map(({waterL,growth,health,ageTicks,ledger,...row})=>row)});
const mounted=new WeakSet();
const clamp=value=>Math.max(0,Math.min(1,value));

/** Trusted local optional composition. No new actor grant, world clock or physics solver. */
export function mountScenePlanters(scene,{beds,tank,model,snapshot}={}){
  const world=managedHostWorld(scene);world.assertWritable();
  if(mounted.has(world))fail('PLANTER_ALREADY_MOUNTED');
  const config=configSchema.parse({beds,tank,model});
  const physics=world.physics,records=new Map(),retired=new Set(),armed=new Set();
  if(config.beds.some(b=>b.exposure.type==='vertical-probe')&&!supportsPhysicalExposure(physics))fail('PLANTER_QUERY_UNAVAILABLE');
  function capture(key){
    const record=world.store.has(key)?world.store.get(key):null;
    if(!record||record.active===false||!physics.getPosition(key))fail('PLANTER_TARGET_UNAVAILABLE');
    records.set(key,record);return record;
  }
  const actualTank=config.tank?{...config.tank,assetId:capture(config.tank.id).assetId,waterL:config.tank.initialWaterL}:null;
  const actualBeds=config.beds.map(bed=>{
    const record=capture(bed.id);let irrigation=null;
    if(bed.irrigation){
      if(!actualTank)fail('PLANTER_TANK_REQUIRED');
      const valve=capture(bed.irrigation.valveId),part=valve.manifest?.parts?.[bed.irrigation.partName];
      const joint=physics.getArticulationState(bed.irrigation.valveId,bed.irrigation.partName);
      const closed=part?.targets?.close,opened=part?.targets?.open;
      if(!joint||!['revolute','prismatic'].includes(joint.jointType)||!Array.isArray(joint.limits)||
        ![closed,opened,joint.coordinate,...joint.limits].every(Number.isFinite)||Math.abs(opened-closed)<1e-6||
        [closed,opened].some(n=>n<joint.limits[0]||n>joint.limits[1])||
        (joint.jointType==='revolute'&&(Math.max(Math.abs(closed),Math.abs(opened))>=Math.PI||Math.abs(opened-closed)>=Math.PI)))
        fail('PLANTER_VALVE_UNAVAILABLE');
      irrigation={...bed.irrigation,valveAssetId:valve.assetId,closedCoordinate:closed,openCoordinate:opened};
    }
    return {...bed,assetId:record.assetId,irrigation,waterL:bed.initialWaterL,growth:bed.initialGrowth,
      health:bed.initialHealth,ageTicks:0,ledger:emptyPlantLedger()};
  });
  let state=parseState({schema:'agentscape.planters',schemaVersion:1,fixedDt:world.simulation.fixedDt,
    model:{...modelDefaults,...config.model},tank:actualTank,beds:actualBeds});
  if(snapshot!==undefined){
    const saved=parseState(snapshot);
    if(descriptor(saved)!==descriptor(state))fail('PLANTER_CONFIG_MISMATCH');
    state=saved;
  }
  let closed=false,fault=null;
  const stops=[];
  const exact=key=>!closed&&!retired.has(key)&&world.store.has(key)&&world.store.get(key)===records.get(key);
  const active=key=>exact(key)&&records.get(key).active!==false&&Boolean(physics.getPosition(key));
  const status=key=>!exact(key)?'retired':active(key)?'active':'inactive';
  function valveFraction(bed){
    const valve=bed.irrigation;if(!valve||!active(valve.valveId))return null;
    const joint=physics.getArticulationState(valve.valveId,valve.partName);
    if(!joint||!Number.isFinite(joint.coordinate)||!Number.isFinite(joint.tolerance))return null;
    const span=valve.openCoordinate-valve.closedCoordinate;
    if(Math.abs(joint.coordinate-valve.closedCoordinate)<=Math.min(Math.abs(span)*.1,joint.tolerance))return 0;
    return clamp((joint.coordinate-valve.closedCoordinate)/span);
  }
  function sample(bed,env){
    if(!active(bed.id))return null;
    const record=records.get(bed.id);
    const exposed=readSurfaceExposure(record,physics,bed.id,bed.exposure);
    if(exposed===null)return null;
    const needsThermal=Boolean(record.manifest?.simulation||world.thermal?.has(bed.id));
    const temperatureC=needsThermal?world.thermal?.readState(bed.id)?.temperatureK-273.15:env.temperatureC??20;
    if(!Number.isFinite(temperatureC))return null;
    const measuredValve=valveFraction(bed);
    return {exposed,temperatureC,measuredValve,daylight:env.daylight,humidity:env.humidity??.5,
      wind:Math.hypot(...(env.wind??[0,0,0])),
      rain:['rain','storm'].includes(env.weather)?env.precipitation??1:0,
      irrigationFraction:armed.has(bed.id)&&state.tank&&active(state.tank.id)?measuredValve??0:0};
  }
  // Unavailable live samples freeze that bed, never pretend a ray or valve is clear.
  function sampleSafe(bed,env){
    try{return sample(bed,env);}catch{return null;}
  }
  function check(){if(closed||world.disposed||scene.getLifecycleState()==='closed')fail('PLANTER_CLOSED');}
  function disarmAffected(key){
    if(state.tank?.id===key)armed.clear();
    for(const bed of state.beds)if(bed.id===key||bed.irrigation?.valveId===key)armed.delete(bed.id);
  }
  function dispose(){
    if(closed)return;
    closed=true;armed.clear();for(const stop of stops)stop();mounted.delete(world);
  }
  mounted.add(world);
  try{
    stops.push(world.simulation.subscribeStep(dt=>{
      if(fault||closed)return;
      try{
        if(dt!==state.fixedDt)fail('PLANTER_CLOCK_MISMATCH');
        const env=world.timeline.environmentState(),samples=new Map();
        for(const bed of state.beds){const value=sampleSafe(bed,env);if(value)samples.set(bed.id,value);}
        state=advancePlanterWater(state,samples);
      }catch(error){fault=error.code||'PLANTER_SIMULATION_LIMIT';armed.clear();}
    }));
    stops.push(world.store.observe((key,next)=>{
      if(records.has(key)&&next!==records.get(key)){retired.add(key);disarmAffected(key);}
    }));
    stops.push(world.events.on('object.activation',({id:key,active:enabled})=>{if(!enabled)disarmAffected(key);}));
    for(const event of ['scene.restored','simulation.reset','simulation.restored','environment.replaced','world.disposing'])
      stops.push(world.events.on(event,dispose));
  }catch(error){dispose();throw error;}
  return Object.freeze({
    read(){
      check();const env=world.timeline.environmentState();
      return structuredClone({fault,tank:state.tank&&{...state.tank,status:status(state.tank.id)},
        beds:state.beds.map(bed=>{
          const s=sampleSafe(bed,env);
          return {...bed,status:status(bed.id),sampleAvailable:Boolean(s),exposed:s?.exposed??null,
            temperatureC:s?.temperatureC??null,valveFraction:s?.measuredValve??null,irrigationEnabled:armed.has(bed.id)};
        })});
    },
    setIrrigationEnabled(key,enabled){
      check();world.assertWritable();
      const bed=state.beds.find(row=>row.id===key);
      if(!bed?.irrigation||typeof enabled!=='boolean')fail('PLANTER_IRRIGATION_INVALID');
      if(!enabled){armed.delete(key);return;}
      if(fault||!state.tank||!active(state.tank.id)||sampleSafe(bed,world.timeline.environmentState())?.measuredValve==null)
        fail('PLANTER_IRRIGATION_UNAVAILABLE');
      armed.add(key);
    },
    quiesce(){check();armed.clear();},
    snapshot(){
      check();
      if(fault)fail('PLANTER_SIMULATION_FAULT');
      if(armed.size)fail('PLANTER_QUIESCE_REQUIRED');
      // Do not apply historical water to a same-name new planter, tank or valve.
      if([...records.keys()].some(key=>!exact(key)))fail('PLANTER_CONFIG_STALE');
      return parseState(state);
    },
    dispose
  });
}
