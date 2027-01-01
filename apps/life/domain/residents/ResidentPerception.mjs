import {managedHostWorld} from '../../../../application/scene/ManagedHostBindings.js';
import {compileInteractionContract} from '../../../../modules/world/runtime/interaction/InteractionContract.js';
import {residentArticulationHints} from '../../../../modules/world/runtime/interaction/ResidentArticulationAccess.js';
import {rigidBodyActions} from '../../../../modules/world/runtime/interaction/ManipulationActions.js';

function actorView(scene,actor){
  const report=scene.observeAgents({actorIds:[actor],view:'actor'}).observations?.[0];
  if(report?.actorId===actor&&report.view==='actor'&&report.status==='observed')return report;
}

export const residentSight=(scene,actor)=>actorView(scene,actor)?.observations??[];

// Capture in the world queue. Recheck the grant at delivery, after any
// async screen read. Never pass diagnostics, hidden objects or action grants.
export function captureVisibleObjects(scene,actor,canSee,procedures){
  const {observations=[],forward,ambient,fieldOfView,radius}=actorView(scene,actor)??{};
  const surroundings={};
  if(Number.isFinite(forward?.[0])&&Number.isFinite(forward?.[2]))surroundings.forward=[forward[0],forward[2]];
  if(Number.isFinite(radius)&&Number.isFinite(fieldOfView?.horizontalDegrees))
    surroundings.sight={radius,horizontalDegrees:fieldOfView.horizontalDegrees};
  if(ambient)surroundings.ambient={weather:ambient.weather,daylight:ambient.daylight,
    ...(Number.isFinite(ambient.temperatureC)?{temperatureC:ambient.temperatureC}:{})};
  const rows=observations
    .filter(o=>o.visibility==='visible'&&Number.isFinite(o.distance)&&o.distance>=0&&
      Number.isFinite(o.position?.[0])&&Number.isFinite(o.position?.[2])&&canSee(o.id))
    .slice(0,16)
    .map(item=>({id:item.id,label:String(item.label??item.id).slice(0,96),
      position:[item.position[0],item.position[2]],distance:item.distance,parts:procedures?.capture(item)}));
  return ()=>({...surroundings,visible:rows.filter(o=>canSee(o.id)).map(({parts,...object})=>{
    const operations=parts?.();
    return operations?.length?{...object,operations}:object;
  })});
}

// Static, already-seen descriptions only. Do not call scene.inspect, provider
// readers or live availability predicates, or infer permission.
export function describePerceivedPurpose(scene,item,includeUnlabelled=false){
  const world=managedHostWorld(scene),record=world.store.has(item.id)?world.store.get(item.id):null;
  if(!record||record.active===false||(!includeUnlabelled&&!record.purposes?.length))return null;
  const manifest=record.manifest;
  const caps=compileInteractionContract(manifest).contracts.map(c=>({source:'asset',name:c.action,partName:c.target.partName}));
  if(manifest.actions?.includes('pickup')||manifest.physics?.body==='dynamic')caps.push({source:'asset',name:'pickup'},{source:'asset',name:'drop'});
  if(manifest.surfaces?.length)caps.push({source:'asset',name:'place'});
  if(manifest.physics?.colliders?.length)for(const name of rigidBodyActions)caps.push({source:'asset',name});
  for(const [partName,part] of Object.entries(manifest.parts??{})){
    if(part.joint?.type==='prismatic')caps.push({source:'asset',name:'slide',partName});
    if(part.joint?.type==='revolute')caps.push({source:'asset',name:'rotateJoint',partName});
  }
  for(const hint of item.actionHints??[])if(hint.source==='native-physics')caps.push({source:hint.source,name:hint.name,...(hint.partName?{partName:hint.partName}:{})});
  // Internal identity and grant-bindable hints; rank exposes neither record
  // handles nor asset identities to the resident/model.
  return {purposes:record.purposes??[],capabilities:caps,incarnation:record,
    roleHints:includeUnlabelled||record.purposes?.some(p=>p.slot)?residentArticulationHints(record):[]};
}

// Host-only incarnation check, after caller's object grant. It returns no state
// and does not invoke owner/provider visibility callbacks.
export function currentPurposeIncarnation(scene,id,record){
  const world=managedHostWorld(scene);
  return world.store.has(id)&&world.store.get(id)===record&&record.active!==false;
}

// Model policies receive only own outcomes and explicit proximal observations,
// not the owner's solver diagnostics.
export function residentPolicyHistory(history,{exploration=false}={}){
  const lastTrial=exploration&&history.findLast(event=>event.procedure);
  return history.map(event=>{
    if(event.procedure){
      const {procedure,...entry}=event;
      return event===lastTrial?{...entry,procedure:{steps:procedure.steps}}:entry;
    }
    if(event.journey){
      const {journey,...entry}=event;
      const {jobId,...outcome}=journey;
      return exploration?{...entry,journey:outcome}:entry;
    }
    if(!event.use||event.use.verified)return event;
    return {...event,use:{verified:false,reason:event.use.reason==='OBJECT_PURPOSE_OBSERVED_WET'
      ?event.use.reason:'OBJECT_PURPOSE_ATTEMPT_BLOCKED'}};
  });
}

export function residentPolicyMemory(memory){
  if(!memory?.useEpisodes)return memory;
  return {...memory,useEpisodes:{...memory.useEpisodes,events:residentPolicyHistory(memory.useEpisodes.events)}};
}
