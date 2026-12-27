import {mountSceneHeater,type SceneHandle} from 'agentscape3d-engine';
import {createPowerBus,powerBusStateCodec,type PowerBusSnapshot} from 'agentscape3d-extras/power';
declare const scene:SceneHandle;
const bus=createPowerBus({capacityW:500});
const heater=mountSceneHeater(scene,{id:'panel',watts:200});
const load=bus.bindLoad({id:'heat',ratedW:200,identity:heater,setPowered:heater.setPowered,readPowered:heater.readPowered,isRetired:heater.isRetired});
const delivered:number|null=load.read().deliveredW;void delivered;
const step=scene.subscribeSimulationStep(dt=>{bus.step(dt);});
const snapshot:PowerBusSnapshot=bus.snapshot();
void scene.extensionState.set(powerBusStateCodec.id,snapshot,{required:true});
step();load.dispose();heater.dispose();bus.dispose();
// @ts-expect-error Grants and callback state are not part of a persisted power snapshot.
void snapshot.authorize;
