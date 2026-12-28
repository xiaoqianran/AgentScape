// Trusted host for the optional experiment. No power or water grant enters project source.
import {openCodeProject} from '../../application/native-scene/CodeProject.js';
import {bindManagedHost} from '../../application/scene/ManagedHostBindings.js';
import {mountSceneHeater} from '../../application/scene/SceneHeater.js';
import {mountScenePlanters,planterStateCodec} from '../../application/scene/ScenePlanters.js';
import {createPowerBus,powerBusStateCodec} from '../../sdk/extras/power.js';

const watts=1000, bedId='heated_bed', codecs=[powerBusStateCodec,planterStateCodec];
const planting={tank:{id:'rain_tank',capacityL:4,initialWaterL:3},
  beds:[{id:bedId,areaM2:1,capacityL:1,initialWaterL:.5,exposure:{type:'vertical-probe',localPosition:[0,.6,0]},
    irrigation:{valveId:'irrigation_gate',partName:'tap',flowLps:.12}}],
  model:{rainMmPerHour:0,evaporationMmPerHour:30,transpirationMmPerHour:2}};

async function moveGate(scene,open){
  const job=scene.interact({action:'invoke',actor:'workshop_keeper',target:'irrigation_gate',source:'asset',
    name:open?'open':'close',partName:'tap',args:{}});
  let i=0;for(;i<2400&&scene.getJob(job.id).status==='running';i++){
    scene.step();if(i%24===0)await new Promise(resolve=>setTimeout(resolve,0));else await Promise.resolve();
  }
  if(scene.getJob(job.id).status==='running'){scene.cancelJob(job.id);throw Error('WORKSHOP_GATE_TIMEOUT');}
  const result=await scene.waitJob(job.id);
  if(result.status!=='succeeded'||result.result.verification.status!=='verified')throw Error('WORKSHOP_GATE_NOT_VERIFIED');
  return i;
}

export async function openWorkshopProcess(project,{container=null,prepareGateOpen}={}){
  // Only the bundled workshop or its own coherent save should reach this trusted entry.
  const host=await openCodeProject({project,container,autoStart:false,authorized:true,extensionCodecs:codecs});
  const {scene}=host;
  // NativeSceneHost intentionally exposes no managed-device grant by default.
  // Only this local owner enrolls its exact facade; world disposal revokes it.
  bindManagedHost(scene,host.world);
  let bus,heater,plants,stop;
  function close(){try{stop?.();bus?.dispose();}finally{try{heater?.dispose();plants?.dispose();}finally{host.close();}}}
  try{
    if(!project.runtime){
      await scene.keyframes({operation:'replace',tracks:[{id:'sky',kind:'environment',keyframes:[
        {tick:0,value:{weather:'clear',humidity:.3,daylight:1,precipitation:0,wind:[1,0,0]}}]}]});
    }
    // Matched runs prepare the mechanical treatment before installing either
    // ledger. Give open and closed rooms the same number of solver steps.
    if(prepareGateOpen!==undefined){
      if(project.runtime)throw Error('WORKSHOP_EXPECTED_FRESH_PROJECT');
      const moved=prepareGateOpen?await moveGate(scene,true):0;
      if(moved>600)throw Error('WORKSHOP_PREPARATION_BUDGET');
      for(let i=moved;i<600;i++)scene.step();
    }
    bus=createPowerBus({capacityW:watts,supplyOn:false,snapshot:scene.extensionState.get(powerBusStateCodec.id)??undefined});
    heater=mountSceneHeater(scene,{id:bedId,watts});
    const heat=bus.bindLoad({id:'bed_heater',ratedW:watts,identity:heater,
      setPowered:heater.setPowered,readPowered:heater.readPowered,isRetired:heater.isRetired});
    plants=mountScenePlanters(scene,{...planting,snapshot:scene.extensionState.get(planterStateCodec.id)??undefined});
    stop=scene.subscribeSimulationStep(dt=>bus.step(dt));
    function read(){
      const {tank,beds:[bed],fault}=plants.read(),power=bus.read();
      if(fault||!bed.sampleAvailable||!tank.available||typeof power.deliveredW!=='number')throw Error(fault||'WORKSHOP_EVIDENCE_UNAVAILABLE');
      return {ticks:bed.ageTicks,supplyOn:power.supplyOn,heatArmed:heat.read().armed,deliveredW:power.deliveredW,
        energyJ:power.energyJ,bedC:bed.temperatureC,exposed:bed.exposed,openFraction:bed.valveFraction,
        irrigationArmed:bed.irrigationEnabled,soilL:bed.waterL,tankL:tank.waterL,...bed.ledger};
    }
    return {read,close,step(ticks=60){
      if(!Number.isSafeInteger(ticks)||ticks<1||ticks>3600)throw RangeError('Invalid tick count');
      for(let i=0;i<ticks;i++)scene.step();
      if(container)host.renderCurrent();return read();
    },supply(on){bus.setSupply(on);},
    armHeat(on){heat.request(on);},armWater(on){plants.setIrrigationEnabled(bedId,on);},
    async gate(open){
      await moveGate(scene,open);
      if(container)host.renderCurrent();return read();
    },async save(){
      bus.quiesce();plants.quiesce();
      await scene.extensionState.set(powerBusStateCodec.id,bus.snapshot(),{required:true});
      await scene.extensionState.set(planterStateCodec.id,plants.snapshot(),{required:true});
      return (await scene.save()).value;
    },render(){host.renderCurrent();}};
  }catch(error){close();throw error;}
}
