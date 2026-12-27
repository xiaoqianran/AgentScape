import {mountScenePlanters,planterStateCodec,type SceneHandle,type PlanterSnapshot,type PlanterBedReading} from 'agentscape3d-engine';
declare const scene:SceneHandle;
const config={beds:[{id:'bed',areaM2:1,capacityL:2,exposure:{type:'vertical-probe' as const,localPosition:[0,.4,0] as [number,number,number]},
  irrigation:{valveId:'gate',partName:'tap',flowLps:.3}}],tank:{id:'tank',capacityL:4,initialWaterL:3}};
const mount=mountScenePlanters(scene,config);
const row:PlanterBedReading=mount.read().beds[0];
const water:number=row.waterL,gate:number|null=row.valveFraction;void water;void gate;
mount.setIrrigationEnabled('bed',true);mount.quiesce();
const snapshot:PlanterSnapshot=planterStateCodec.parse(mount.snapshot());
void scene.extensionState.set(planterStateCodec.id,snapshot,{required:true});
mount.dispose();
// @ts-expect-error The snapshot never retains an irrigation grant or callback.
void snapshot.armed;
const fresh=mountScenePlanters(scene,{...config,snapshot});fresh.dispose();