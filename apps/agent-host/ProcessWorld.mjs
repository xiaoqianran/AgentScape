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
async function waitJob({scene,job,beforeStep,maxSteps=2400,budgeted=false,signal}){
  for(let t=0;t<maxSteps;t++){
    if(scene.getJob(job.id).status!=='running')return;
    if(signal?.aborted)break;
    beforeStep?.();scene.step();if(t%12===0)await yieldTurn();else await Promise.resolve();
  }
  if(scene.getJob(job.id).status==='running')scene.cancelJob(job.id);
  await scene.waitJob(job.id);signal?.throwIfAborted();if(!budgeted)fail('PROCESS_JOB_TIMEOUT');
}

export async function openProcessWorld(report,{expectedDigest,authorize,allowUse,initialWaterL=2,supplyOn=true,thresholds=defaults,signal}={}){
  signal?.throwIfAborted();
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
      let maintenance=null;
      const portNeeds=new Map([[heatId,'warmth'],[valveId,'moisture']]);
      const fields={warmth:'bedC',moisture:'soilL'};
      const leases=new Map([heatId,valveId].map(id=>[id,runtime.physics.entries.get(id)?.parts.get('stroke')]));
      const controls=new Map([[heatId,on=>load.request(on)],[valveId,on=>plants.setIrrigationEnabled(bedId,on)]]);
      const permitted=id=>allowed({actor,target:id,request:null})&&allowed({actor,target:id,request:{action:'invoke',actor,target:id,source:'asset',name:'open',partName:'stroke',args:{}}});
      const open=id=>{
        if(runtime.physics.entries.get(id)?.parts.get('stroke')!==leases.get(id)||!leases.get(id))return false;
        const joint=runtime.physics.getArticulationState(id,'stroke'),target=records.get(id).manifest.parts.stroke.targets.open;
        return Number.isFinite(joint?.coordinate)&&Math.abs(joint.coordinate-target)<=joint.tolerance;
      };
      function release(id,reason){
        latched.delete(id);controls.get(id)(false);
        if(maintenance)maintenance.events.push({kind:'release',need:portNeeds.get(id),reason,
          controlReleased:true,physicalOpen:open(id)});
      }
      function sweep(applyBand=true){
        for(const [id] of latched)if(!permitted(id)||!open(id))release(id,'CONTROL_REVOKED_OR_CHANGED');
        if(!maintenance||!applyBand)return;
        let value;
        try{value=read();}catch{
          maintenance.unavailable=true;
          for(const [id] of latched)release(id,'SENSOR_UNAVAILABLE');
          return;
        }
        for(const [need,field] of Object.entries(fields)){
          const [min,max]=maintenance.band[field],v=value[field];
          if(v<min||v>max)maintenance.allWithin=false;
        }
        for(const [id] of latched){
          const need=portNeeds.get(id),field=fields[need],[min,max]=maintenance.band[field];
          // Revoke consumption at the middle of the desired band (hysteresis).
          // The mechanical switch/valve may remain open; no close receipt is claimed.
          if(value[field]>=(min+max)/2)release(id,'BAND_REACHED');
          else if(need==='warmth'&&!value.supplyAvailable)release(id,'SUPPLY_UNAVAILABLE');
          else if(need==='moisture'&&value.tankL<=1e-9)release(id,'RESERVOIR_EMPTY');
        }
      }
      // Count delivered power for the completed step before applying a new
      // band cutoff at the next boundary; otherwise that last tick is lost.
      stop=scene.subscribeSimulationStep(dt=>{if(maintenance){bus.step(dt);sweep(false);}else{sweep();bus.step(dt);}});
      function read(){
        const {tank,beds:[bed],fault}=plants.read(),p=bus.read();
        if(fault||!bed.sampleAvailable||!tank.available||!validNumber(p.deliveredW))fail('PROCESS_SENSOR_UNAVAILABLE');
        return {bedC:bed.temperatureC,soilL:bed.waterL,tankL:tank.waterL,energyJ:p.energyJ,irrigationL:bed.ledger.irrigationL,
          deliveredW:p.deliveredW,irrigationEnabled:bed.irrigationEnabled,
          supplyAvailable:p.supplyOn&&!p.tripped&&!p.faulted};
      }
      goal=beginSceneGoal({scene,targets,checks,sample:read});
      const pressure=()=>{const s=read(),b=maintenance?.band;return {
        warmth:s.bedC>=(b?.bedC[0]??bedC)||(b&&!s.supplyAvailable)?0:90,
        moisture:s.soilL>=(b?.soilL[0]??soilL)||(b&&s.tankL<=1e-9)?0:90};};
      const remaining=()=>maintenance?maintenance.budget:2400;
      const beforeMaintenanceStep=()=>{
        if(maintenance)maintenance.budget--;
        sweep();
      };
      const pump=args=>waitJob({...args,beforeStep:beforeMaintenanceStep,maxSteps:remaining(),budgeted:!!maintenance,signal:signal??args.signal});
      const see=()=>catalog.rank(scene,actor,{energy:85,enjoyment:30,history:[],pressure:pressure()},0);
      const select=()=>see().filter(o=>!latched.has(o.resource.slice(7)));
      async function operate(action){
        const offer=select().find(o=>o.action===action);
        if(!offer)return {verified:false,reason:'NO_VISIBLE_OFFER'};
        const id=offer.resource.slice(7);
        // A fresh local authorization against a retained OPEN pose is a rebind,
        // not a new physical action. Require fresh actor-visible discovery as well.
        if(maintenance&&open(id)){
          if(!permitted(id))return {verified:false,reason:'PROCESS_CONTROL_UNVERIFIED'};
          controls.get(id)(true);latched.set(id,true);
          return {verified:false,rebound:true};
        }
        const use=await catalog.execute(scene,actor,action,pump);
        if(!use.verified)return use;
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
      async function act(seen=new Map()){
        const trace=[],tried=new Set(),visited=new Set();let scanned=false;
        for(let round=0;round<6&&remaining()>0;round++){
          signal?.throwIfAborted();
          if(maintenance?.unavailable)break;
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
            if(!memory){
              const pending=Object.entries(unsatisfied).some(([need,v])=>v>0&&![...latched.keys()].some(id=>portNeeds.get(id)===need));
              if(maintenance&&!scanned&&pending){
                scanned=true;
                // Bounded local exploration from the actor's own current heading.
                // No owner map, remembered object ID, or invisible target is used.
                const [x,y,z]=perception.origin??[],[fx,,fz]=perception.forward??[];
                const length=Math.hypot(fx,fz);
                if(!validNumber(length)||length<.1)break;
                const job=scene.interact({action:'navigate',actor,position:[x-.8*fx/length,y,z-.8*fz/length]});
                await pump({scene,job});await scene.waitJob(job.id);
                trace.push({kind:'scan',status:scene.getJob(job.id).status});
                continue;
              }
              break;
            }
            const [action,{pos}]=memory;visited.add(action);
            if(!await approach(pos,perception,trace))break;
          }
        }
        return trace;
      }
      async function approach(pos,perception,trace){
        if(!pos||remaining()<=0)return false;
        const [x,y,z]=perception.origin??[];const d=Math.hypot(pos[0]-x,pos[2]-z);
        if(!validNumber(d)||d<=1.5)return false;
        const f=(d-1.45)/d,position=[x+(pos[0]-x)*f,y,z+(pos[2]-z)*f];
        const job=scene.interact({action:'navigate',actor,position});
        await pump({scene,job});await scene.waitJob(job.id);
        trace.push({kind:'reobserve',from:'actor-memory',status:scene.getJob(job.id).status});
        return true;
      }
      async function solve(){
        const trace=await act();
        signal?.throwIfAborted();
        step(240);return {goal:goal.verify(),read:read(),trace};
      }
      async function maintain({windows=3,ticks=900,band={bedC:[bedC,Math.min(60,bedC+2)],soilL:[soilL,Math.min(1,soilL+.2)]}}={}){
        const range=(value,max)=>Array.isArray(value)&&value.length===2&&value.every(validNumber)&&
          value[0]>=0&&value[0]<value[1]&&value[1]<=max;
        if(maintenance||!Number.isSafeInteger(windows)||windows<1||windows>6||!Number.isSafeInteger(ticks)||ticks<60||ticks>2400||
            !range(band?.bedC,60)||!range(band?.soilL,1))fail('PROCESS_MAINTENANCE_CONFIG');
        const targetBand={bedC:[...band.bedC],soilL:[...band.soilL]};
        const checks=Object.entries(targetBand).map(([metric,[min,max]])=>({id:metric,metric,min,max}));
        const reports=[],seen=new Map();
        const started=runtime.simulation.tick;
        maintenance={band:targetBand,budget:0,events:[],allWithin:true,unavailable:false};
        try{
          for(let window=0;window<windows;window++){
            const start=runtime.simulation.tick;
            Object.assign(maintenance,{budget:ticks,events:[],allWithin:true,unavailable:false});
            const monitor=beginSceneGoal({scene,targets,checks,sample:read});
            try{
              sweep();
              if(monitor.verify().status==='unavailable')maintenance.unavailable=true;
              const trace=maintenance.unavailable?[]:await act(seen);
              while(remaining()>0&&!maintenance.unavailable){
                beforeMaintenanceStep();
                if(!maintenance.unavailable&&scene.step().skipped)maintenance.unavailable=true;
              }
              if(runtime.simulation.tick-start!==ticks)maintenance.unavailable=true;
              sweep();
              const observed=monitor.verify();
              const result=maintenance.unavailable?{...observed,status:'unavailable',verified:false,satisfied:null,checks:[],reason:'PROCESS_WINDOW_NOT_VERIFIED'}:observed;
              let value=null;try{value=read();}catch{}
              const reasons=[];
              if(maintenance.unavailable||!value||result.status==='unavailable')reasons.push('SENSOR_OR_BINDING_UNAVAILABLE');
              else for(const [need,field] of Object.entries(fields)){
                const [min,max]=targetBand[field],v=value[field];
                if(v>max)reasons.push({need,reason:'ABOVE_BAND_NO_ACTIVE_REMOVAL'});
                else if(v<min){
                  const id=need==='warmth'?heatId:valveId;
                  reasons.push({need,reason:need==='warmth'&&!value.supplyAvailable?'SUPPLY_UNAVAILABLE':
                    need==='moisture'&&value.tankL<=1e-9?'RESERVOIR_EMPTY':
                    !permitted(id)?'CONTROL_FORBIDDEN':
                    trace.some(t=>t.need===need&&t.stepReason==='STALL')?'CONTROL_BLOCKED':
                    !latched.has(id)?'CONTROL_NOT_ENABLED':'WINDOW_INCOMPLETE'});
                }
              }
              reports.push({window:window+1,ticks:runtime.simulation.tick-start,
                status:result.status==='unavailable'||maintenance.unavailable?'unavailable':
                  result.satisfied?result.initiallySatisfied&&maintenance.allWithin?'maintained':'recovered':'incomplete',
                goal:result,read:value,trace,events:maintenance.events,reasons});
              if(maintenance.unavailable||result.status==='unavailable')break;
            }finally{monitor.dispose();}
          }
        }finally{
          // Never leave a grant armed beyond the caller's explicit bounded run.
          try{for(const [id] of latched)release(id,'WINDOWS_ENDED');}
          finally{maintenance=null;}
        }
        let final=null;try{final=read();}catch{}
        return {windows:reports,ticks:runtime.simulation.tick-started,read:final};
      }
      return {scene,select,operate,solve,maintain,step,read,verify:goal.verify,save,close,
        async reopen(bundle,newPolicy){
          if(typeof newPolicy!=='function'||!locks.has(bundle?.lock?.content))fail('PROCESS_REBIND_REQUIRED');
          return mounted(await openScenePackage(bundle,options),newPolicy);
        }};
    }catch(error){close();throw error;}
  };
  try{
    for(const m of world.models){
      signal?.throwIfAborted();
      const result=await host.addModel({...m,id:live.get(m.id)});
      if(result.status!=='succeeded'||result.admission?.status!=='ready')fail('PROCESS_PLACEMENT_FAILED');
    }
    signal?.throwIfAborted();
    return mounted(host,allowUse);
  }catch(error){if(host.getLifecycleState()!=='closed')host.close();throw error;}
}
