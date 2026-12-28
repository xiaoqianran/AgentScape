// An optional trusted host for a two-input process; the model supplies data only.
// Actor choices are made from visible purposes; wiring, grants and the goal instrument stay here.
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {managedHostWorld} from '../../application/scene/ManagedHostBindings.js';
import {mountSceneHeater} from '../../application/scene/SceneHeater.js';
import {mountScenePlanters,planterStateCodec} from '../../application/scene/ScenePlanters.js';
import {beginSceneGoal} from '../../application/scene/SceneGoal.js';
import {createPowerBus,powerBusStateCodec} from '../../sdk/extras/power.js';
import {residentAffordances} from '../life/domain/residents/ResidentAffordances.mjs';
import {admitProcessWorld} from './ProcessBlueprint.mjs';

const actor='visitor',codecs=[powerBusStateCodec,planterStateCodec],watts=1000;
const fail=code=>{throw Error(code);};
const defaults=Object.freeze({bedC:22,soilL:.4});
const validNumber=x=>typeof x==='number'&&Number.isFinite(x);
async function waitJob({scene,job,beforeStep}){
  for(let t=0;t<2400;t++){
    if(scene.getJob(job.id).status!=='running')return;
    beforeStep?.();scene.step();if(t%12===0)await yieldTurn();else await Promise.resolve();
  }
  scene.cancelJob(job.id);await scene.waitJob(job.id);fail('PROCESS_JOB_TIMEOUT');
}

export async function openProcessWorld(report,{expectedDigest,authorize,allowUse,initialWaterL=2,supplyOn=true,thresholds=defaults}={}){
  if(typeof allowUse!=='function'||!validNumber(initialWaterL)||initialWaterL<0||initialWaterL>4||typeof supplyOn!=='boolean')fail('PROCESS_HOST_CONFIG');
  if(!thresholds||!validNumber(thresholds.bedC)||thresholds.bedC<0||thresholds.bedC>60||!validNumber(thresholds.soilL)||thresholds.soilL<0||thresholds.soilL>1)fail('PROCESS_GOAL_INVALID');
  const {bedC,soilL}=thresholds,checks=[{id:'warm',metric:'bedC',min:bedC},{id:'wet',metric:'soilL',min:soilL}];
  const {world,spec,recipes}=await admitProcessWorld(report,{expectedDigest,authorize});
  // Binding IDs differ from authored symbols and isolated trial identities.
  const live=new Map(world.models.map((m,i)=>[m.id,'part_'+(i+1)]));
  const locks=new Set(),options={extensionCodecs:codecs};
  const host=await openScene({...options,project:{schema:'agentscape.scene-project',schemaVersion:1,name:world.name,
    environment:world.environment,objects:[{id:actor,asset:'builtin://agent',level:'physical',transform:{position:[0,0,0],quaternion:[0,1,0,0]}}]}});
  const mounted=(scene,policy)=>{
    let bus,heater,plants,stop,goal;
    const close=()=>{try{goal?.dispose();stop?.();bus?.dispose();}finally{try{heater?.dispose();plants?.dispose();}finally{scene.close();}}};
    try{
      const runtime=managedHostWorld(scene);
      const water=spec.links.find(l=>l.kind==='irrigate'),heat=spec.links.find(l=>l.kind==='heat');
      const bedId=live.get(heat.bed),tankId=live.get(water.reservoir),heatId=live.get(heat.control),valveId=live.get(water.control);
      const targets=[bedId,tankId,heatId,valveId],records=new Map(targets.map(k=>[k,runtime.store.get(k)]));
      const current=id=>runtime.store.has(id)&&runtime.store.get(id)===records.get(id)&&records.get(id)?.active!==false;
      const allowed=r=>{try{return r.actor===actor&&(r.target===heatId||r.target===valveId)&&targets.every(current)&&policy(r)===true;}catch{return false;}};
      const catalog=residentAffordances({recipes,authorize:allowed,needLevel:(s,need)=>s.pressure[need]??0});
      bus=createPowerBus({capacityW:watts,supplyOn,snapshot:scene.extensionState.get(powerBusStateCodec.id)??undefined});
      heater=mountSceneHeater(scene,{id:bedId,watts});
      const load=bus.bindLoad({id:heatId,ratedW:watts,identity:heater,setPowered:heater.setPowered,readPowered:heater.readPowered,isRetired:heater.isRetired});
      plants=mountScenePlanters(scene,{tank:{id:tankId,capacityL:4,initialWaterL},
        beds:[{id:bedId,areaM2:1,capacityL:1,initialWaterL:.1,exposure:{type:'vertical-probe',localPosition:[0,2,0]},
          irrigation:{valveId,partName:'stroke',flowLps:.12}}],
        model:{rainMmPerHour:0,evaporationMmPerHour:2,transpirationMmPerHour:1},snapshot:scene.extensionState.get(planterStateCodec.id)??undefined});
      // Never infer a physical transition from a displayed object property or from a proposed effect.
      const latched=new Map();
      const leases=new Map([heatId,valveId].map(id=>[id,runtime.physics.entries.get(id)?.parts.get('stroke')]));
      const controls=new Map([[heatId,on=>load.request(on)],[valveId,on=>plants.setIrrigationEnabled(bedId,on)]]);
      const permitted=id=>allowed({actor,target:id,request:null})&&allowed({actor,target:id,request:{action:'invoke',actor,target:id,source:'asset',name:'open',partName:'stroke',args:{}}});
      const open=id=>{
        if(runtime.physics.entries.get(id)?.parts.get('stroke')!==leases.get(id)||!leases.get(id))return false;
        const joint=runtime.physics.getArticulationState(id,'stroke'),target=records.get(id).manifest.parts.stroke.targets.open;
        return Number.isFinite(joint?.coordinate)&&Math.abs(joint.coordinate-target)<=joint.tolerance;
      };
      function sweep(){
        for(const [id] of latched)if(!permitted(id)||!open(id)){latched.delete(id);controls.get(id)(false);}
      }
      stop=scene.subscribeSimulationStep(dt=>{sweep();bus.step(dt);});
      function read(){
        const {tank,beds:[bed],fault}=plants.read(),p=bus.read();
        if(fault||!bed.sampleAvailable||!tank.available||!validNumber(p.deliveredW))fail('PROCESS_SENSOR_UNAVAILABLE');
        return {bedC:bed.temperatureC,soilL:bed.waterL,tankL:tank.waterL,energyJ:p.energyJ,irrigationL:bed.ledger.irrigationL,
          deliveredW:p.deliveredW,irrigationEnabled:bed.irrigationEnabled};
      }
      goal=beginSceneGoal({scene,targets,checks,sample:read});
      const pressure=()=>{const s=read();return {warmth:s.bedC>=bedC?0:90,moisture:s.soilL>=soilL?0:90};};
      const see=()=>catalog.rank(scene,actor,{energy:85,enjoyment:30,history:[],pressure:pressure()},0);
      const select=()=>see().filter(o=>!latched.has(o.resource.slice(7)));
      async function operate(action){
        const offer=select().find(o=>o.action===action);
        if(!offer)return {verified:false,reason:'NO_VISIBLE_OFFER'};
        const use=await catalog.execute(scene,actor,action,args=>waitJob({...args,beforeStep:sweep}));
        if(!use.verified)return use;
        const id=offer.resource.slice(7);
        if(!permitted(id)||!open(id))return {verified:false,reason:'PROCESS_CONTROL_UNVERIFIED'};
        controls.get(id)(true);latched.set(id,true);
        return use;
      }
      function step(n){if(!Number.isSafeInteger(n)||n<1||n>2400)fail('PROCESS_STEP_LIMIT');for(let i=0;i<n;i++){sweep();scene.step();}return read();}
      async function save(){
        latched.clear();bus.quiesce();plants.quiesce();
        await scene.extensionState.set(powerBusStateCodec.id,bus.snapshot(),{required:true});
        await scene.extensionState.set(planterStateCodec.id,plants.snapshot(),{required:true});
        const bundle=(await scene.save()).value;locks.add(bundle.lock.content);if(locks.size>8)locks.delete(locks.values().next().value);return bundle;
      }
      // Remember only the resident's own previously visible offers. Never ask the owner
      // where an unseen actuator is. Re-observe once within a safe standoff before use.
      async function solve(){
        const trace=[],seen=new Map(),tried=new Set(),visited=new Set();
        for(let round=0;round<6;round++){
          const perception=scene.observeAgents({actorIds:[actor],view:'actor'}).observations[0];
          const offers=select().filter(o=>!tried.has(o.action));
          for(const o of offers){
            const pos=perception.observations?.find(v=>'object:'+v.id===o.resource)?.position;
            if(pos)seen.set(o.action,{need:o.need,pos:[...pos]});
          }
          if(offers.length){
            const first=offers[0];tried.add(first.action);
            const result=await operate(first.action);
            trace.push({kind:'use',options:offers.map(o=>o.action),action:first.action,need:first.need,...result});
          }else{
            const unsatisfied=pressure(),memory=[...seen].find(([a,m])=>!tried.has(a)&&!visited.has(a)&&unsatisfied[m.need]>0);
            if(!memory)break;
            const [action,{pos}]=memory;visited.add(action);
            const [x,y,z]=perception.origin??[];const d=Math.hypot(pos[0]-x,pos[2]-z);
            if(!validNumber(d)||d<=1.5)break;
            const f=(d-1.45)/d,position=[x+(pos[0]-x)*f,y,z+(pos[2]-z)*f];
            const job=scene.interact({action:'navigate',actor,position});await waitJob({scene,job,beforeStep:sweep});await scene.waitJob(job.id);
            trace.push({kind:'reobserve',from:'actor-memory',status:scene.getJob(job.id).status});
          }
        }
        step(240);return {goal:goal.verify(),read:read(),trace};
      }
      return {scene,select,operate,solve,step,read,verify:goal.verify,save,close,
        async reopen(bundle,newPolicy){
          if(typeof newPolicy!=='function'||!locks.has(bundle?.lock?.content))fail('PROCESS_REBIND_REQUIRED');
          return mounted(await openScenePackage(bundle,options),newPolicy);
        }};
    }catch(error){close();throw error;}
  };
  try{
    for(const m of world.models){
      const result=await host.addModel({...m,id:live.get(m.id)});
      if(result.status!=='succeeded'||result.admission?.status!=='ready')fail('PROCESS_PLACEMENT_FAILED');
    }
    return mounted(host,allowUse);
  }catch(error){if(host.getLifecycleState()!=='closed')host.close();throw error;}
}
