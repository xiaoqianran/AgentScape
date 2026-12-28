import { rotateVector } from './ObjectTransform.js';
import { actorEyeHeight } from './interaction/ActorGeometry.js';
import { nativePhysicalTarget } from './interaction/NativePhysicalTarget.js';
import { residentArticulationHints } from './interaction/ResidentArticulationAccess.js';

import {carryBinding,residentCarryHints} from './interaction/ResidentCarryAccess.js';

const MEMORY_LIMIT=64;

const DEFAULTS=Object.freeze({radius:12,horizontalFov:120,verticalFov:90,maxResults:32,includeOccluded:false,view:"diagnostic"});
const RAYCAST_CANDIDATE_LIMIT=256;
export const MAX_PERCEPTION_BATCH_ACTORS=16;
export const MAX_PERCEPTION_BATCH_RESULTS=512;
const round=value=>Number(value.toFixed(3));
const roundVec=value=>value.map(round);
const fail=(code,message=code)=>Object.assign(new Error(message),{code});
const finite=v=>Number.isFinite(v);
const validRange=(v,min,max)=>finite(v)&&v>=min&&v<=max;
const finiteVec=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(finite);

function readOptions(options){
  const result={...DEFAULTS,...(options||{})};
  const {radius,horizontalFov,verticalFov,maxResults,includeOccluded}=result;
  if(!validRange(radius,.25,50)||!validRange(horizontalFov,1,360)||!validRange(verticalFov,1,180)||
    !Number.isSafeInteger(maxResults)||maxResults<1||maxResults>128||typeof includeOccluded!=='boolean')
    throw fail('PERCEPTION_OPTIONS_INVALID');
  if(!['diagnostic','actor'].includes(result.view)||
    (result.view==='actor'&&(includeOccluded||horizontalFov>120||verticalFov>90||radius>12)))
    throw fail('PERCEPTION_ACTOR_OPTIONS_INVALID');
  return result;
}



function normalizeForward(rotation,norm){
  const [x,,z]=rotateVector([0,0,-1],rotation.map(value=>value/norm));
  const length=Math.hypot(x,z);
  return length<1e-4?{x:0,y:0,z:-1}:{x:x/length,y:0,z:z/length};
}

export class WorldPerception {
  constructor(runtime){if(!runtime)throw new TypeError('WorldPerception requires a WorldRuntime');this.runtime=runtime;this.memory=new WeakMap();
    for(const event of ['simulation.reset','simulation.restored'])runtime.events?.on?.(event,()=>{this.memory=new WeakMap();});
  }

  captureQuery(settings){
    const spatial=this.runtime.spatial;
    if(settings.view!=='actor')return spatial?.captureCenterQuery?.();
    if(!spatial?.captureCenterQuery||!spatial.snapshot)return null;
    const snapshot=spatial.snapshot();
    for(const {id} of this.runtime.entities?.list?.({source:'native',capability:'physics'})||[]){
      const entity=nativePhysicalTarget(this.runtime.entities,this.runtime.physics,id);
      if(entity&&!['inactive','removing','removed'].includes(entity.phase))
        { const entry=spatial.snapshotNative?.(id,entity); if(entry)snapshot.set(id,entry); }
    }
    return spatial.captureCenterQuery({snapshot});
  }

  candidateRecord(id,settings){
    if(this.runtime.store.has(id))return this.runtime.store.get(id);
    if(settings.view!=='actor')return null;
    const entity=nativePhysicalTarget(this.runtime.entities,this.runtime.physics,id);
    if(!entity||['inactive','removing','removed'].includes(entity.phase))return null;
    return {...entity,manifest:{...entity.manifest,type:'native-component',label:entity.metadata.label},active:true};
  }

  actorObservation(observation,record,actorId){
    // Names of physically grounded affordances are hints, not proof of reach
    // or successful execution. Do not execute project readers or expose arbitrary
    // project state, parameter enums, linked entities, or hidden holder IDs.
    const {id,label,type,position,distance,bearingDegrees,elevationDegrees,visibility}=observation;
    const native=record.source==='native';
    const hints=[];
    if(native){
      if(record.metadata.carryable)hints.push({name:'pickup',source:'native-physics'});
      if(record.metadata.surfaces?.length)hints.push({name:'place',source:'native-physics',surfaceIds:record.metadata.surfaces.map(s=>s.id)});
      if(record.metadata.manipulable)for(const name of ['push','drag','rotate'])hints.push({name,source:'native-physics'});
    }else for(const action of record.manifest?.actions||[]){
      if(typeof action==='string')hints.push({name:action,source:'asset'});
    }
    if(!native)hints.push(...residentCarryHints(this.runtime,actorId,id,record));
    if(!native)hints.push(...residentArticulationHints(record).filter(h=>this.runtime.physics?.getArticulationState?.(id,h.partName)));
    hints.push(...(this.runtime.projectCapabilities?.actorActionHints?.(id,actorId)||[]));
    return {id,label,type,position,distance,bearingDegrees,elevationDegrees,visibility,actionHints:hints};
  }

  actorReport(base,pose,settings,observations){
    const actor=this.runtime.store.get(base.actorId);
    const tick=this.runtime.simulation?.tick??0;
    let memory=this.memory.get(actor);
    if(!memory){memory=new Map();this.memory.set(actor,memory);}
    const heldObject=this.runtime.interactions?.heldByAgent?.(base.actorId)??null;
    // Own inventory is direct evidence that its previous floor location is stale.
    // Do not infer the position of any other object from hidden simulation state.
    if(heldObject)memory.delete(heldObject);
    const current=new Set();
    for(const item of observations){
      current.add(item.id);
      memory.delete(item.id);
      if(item.id===heldObject)continue;
      memory.set(item.id,{id:item.id,label:item.label,type:item.type,lastSeenPosition:[...item.position],lastSeenTick:tick});
    }
    while(memory.size>MEMORY_LIMIT)memory.delete(memory.keys().next().value);
    const lastSeen=[...memory.values()].reverse().filter(item=>!current.has(item.id)).map(item=>({
      ...item,lastSeenPosition:[...item.lastSeenPosition],ageTicks:Math.max(0,tick-item.lastSeenTick),locationStatus:'unconfirmed'
    }));
    // Only expose public weather and the temperature of an object in hand.
    // No contact partner IDs, private state or environment generation seeds.
    const environment=this.runtime.timeline?.environment;
    const ambient=environment?{weather:environment.weather,daylight:environment.daylight,
      ...(Number.isFinite(environment.temperatureC)?{temperatureC:environment.temperatureC}:{})}:null;
    const kelvin=heldObject?this.runtime.thermal?.readState?.(heldObject)?.temperatureK:null;
    const touch=Number.isFinite(kelvin)?{heldTemperatureC:round(kelvin-273.15)}:null;
    const sounds=this.runtime.timeline?.observeActorSounds?.(base.actorId,pose)||[];
    if(sounds.length)this.runtime.events?.emit?.('perception.sound',{actorId:base.actorId,tick,sounds:structuredClone(sounds)},{isolateListeners:true});
    const selfActions=this.runtime.projectCapabilities?.actorSelfActions?.(base.actorId)||[];
    return {...base,view:'actor',tick,origin:roundVec(pose.position),eye:roundVec(pose.eye),forward:roundVec([pose.forward.x,pose.forward.y,pose.forward.z]),
      fieldOfView:{horizontalDegrees:settings.horizontalFov,verticalDegrees:settings.verticalFov},radius:settings.radius,
      heldObject,...(heldObject&&this.runtime.store.has(heldObject)?{heldCarryBinding:carryBinding(this.runtime.store.get(heldObject))}:{}),...(this.runtime.locomotion?.status?.(base.actorId)?.phase==='waiting-passage'?{motionPhase:'waiting-passage'}:{}),
      ...(ambient?{ambient}:{}),...(touch?{touch}:{}),observations,lastSeen,sounds,...(selfActions.length?{selfActions}:{})};
  }

  actorPose(actorId,options,query=null){
    const runtime=this.runtime;
    if(!runtime.store?.has?.(actorId))return {status:'actor-not-found'};
    const actor=runtime.store.get(actorId);
    if(actor.manifest?.type!=='agent')return {status:'actor-not-agent'};
    if(actor.active===false)return {status:'actor-inactive'};
    const position=runtime.physics?.getPosition?.(actorId)||actor.transform?.position||actor.object?.getWorldPosition?.(actor.object.position.clone())?.toArray?.();
    const rotation=runtime.physics?.getRotation?.(actorId)||actor.transform?.quaternion||actor.object?.getWorldQuaternion?.(actor.object.quaternion.clone())?.toArray?.();
    if(!finiteVec(position,3)||!finiteVec(rotation,4))return {status:'actor-pose-unavailable'};
    const norm=Math.hypot(...rotation);
    if(!finite(norm)||norm<1e-8)return {status:'actor-pose-unavailable'};
    const actorBounds=query?.getBounds(actorId)||runtime.spatial?.getBounds?.(actorId);
    const height=actorEyeHeight(actor,actorBounds);
    const eye=[position[0],position[1]+height,position[2]];
    if(!finite(height)||height<=0||!finiteVec(eye,3))return {status:'actor-pose-unavailable'};
    const physics=runtime.physics;
    // PhysicsSystem returns null both for an empty ray and for an unavailable
    // scene-query backend. Only the former is evidence of clear line of sight.
    if(typeof physics?.raycast!=='function'||physics.world===null||
      (typeof physics.backend?.hasCapability==='function'&&!physics.backend.hasCapability('scene-query')))
      return {status:'physics-query-unavailable'};
    return {status:'observed',position,eye,forward:normalizeForward(rotation,norm),
      halfHorizontal:options.horizontalFov*Math.PI/360,
      halfVertical:options.verticalFov*Math.PI/360};
  }

  candidate(actorId,id,record,pose,options,capturedBounds=null){
    if(id===actorId)return {reason:'SELF'};
    if(!record)return {reason:'TARGET_NOT_FOUND'};
    if(record.active===false)return {reason:'TARGET_INACTIVE'};
    const runtime=this.runtime;
    const bounds=capturedBounds||runtime.spatial?.getBounds?.(id);
    const target=bounds?.center||runtime.physics?.getPosition?.(id)||record.transform?.position||record.object?.getWorldPosition?.(record.object.position.clone())?.toArray?.();
    if(!finiteVec(target,3))return {reason:'TARGET_POSE_UNAVAILABLE'};
    const {eye,forward,halfHorizontal,halfVertical}=pose;
    const dx=target[0]-eye[0],dy=target[1]-eye[1],dz=target[2]-eye[2];
    const distance=Math.hypot(dx,dy,dz);
    if(!finite(distance))return {reason:'TARGET_POSE_UNAVAILABLE'};
    if(distance>options.radius)return {reason:'OUT_OF_RANGE'};
    if(distance<1e-5)return {reason:'TARGET_POSE_UNAVAILABLE'};
    const bearing=Math.atan2(forward.x*dz-forward.z*dx,forward.x*dx+forward.z*dz);
    const elevation=Math.atan2(dy,Math.hypot(dx,dz));
    if(Math.abs(bearing)>halfHorizontal+1e-8||Math.abs(elevation)>halfVertical+1e-8)return {reason:'OUT_OF_FOV'};
    return {id,record,position:target,distance,bearing,elevation,bounds};
  }

  trace(actorId,pose,candidate){
    const {id,record,position:target,bounds,distance,bearing,elevation}=candidate;
    const center=[...target],height=Math.max(.05,(bounds?.size?.[1]||.5)*.28);
    const aims=[center,[center[0],center[1]+height,center[2]],[center[0],center[1]-height,center[2]]];
    let visible=false,occluder=null,raycastCount=0;
    for(const aim of aims){
      // Physics raycast returns null for both a clear segment and an invalid
      // segment. Never submit a degenerate or non-finite geometric sample.
      const length=Math.hypot(aim[0]-pose.eye[0],aim[1]-pose.eye[1],aim[2]-pose.eye[2]);
      if(!finite(length)||length<1e-8)continue;
      const hit=this.runtime.physics.raycast(pose.eye,aim,{excludeId:actorId});
      raycastCount++;
      if(!hit||hit.id===id){visible=true;occluder=null;break;}
      occluder={id:hit.id||null,environment:hit.environment===true,distance:finite(hit.distance)?round(hit.distance):null};
    }
    const capabilities=this.runtime.entities?.get?.(id)?.capabilities||[];
    return {raycastCount,observation:{id,assetId:record.assetId,type:record.manifest?.type||null,
      label:record.manifest?.label||record.object?.name||record.assetId||id,
      position:roundVec(center),distance:round(distance),bearingDegrees:round(bearing*180/Math.PI),
      elevationDegrees:round(elevation*180/Math.PI),visibility:visible?'visible':'occluded',
      ...(visible?{}:{occluder}),capabilities:[...capabilities],
      actions:[...(record.manifest?.actions||[])],heldBy:record.state?.heldBy?.id||null}};
  }

  observe(actorId,options={}){
    const settings=readOptions(options);
    return this.observePrepared(actorId,settings,settings.view==='actor'?this.captureQuery(settings):null);
  }

  observeMany(actorIds,options={}){
    const settings=readOptions(options);
    if(!Array.isArray(actorIds)||actorIds.length<1||actorIds.length>MAX_PERCEPTION_BATCH_ACTORS||
      actorIds.some(id=>typeof id!=='string'||!id.trim())||new Set(actorIds).size!==actorIds.length||
      actorIds.length*settings.maxResults>MAX_PERCEPTION_BATCH_RESULTS)
      throw fail('PERCEPTION_BATCH_INVALID');
    const query=this.captureQuery(settings);
    return {schema:'agentscape.perception-batch.v1',
      observations:actorIds.map(id=>this.observePrepared(id,settings,query))};
  }

  observePrepared(actorId,settings,query=null){
    const pose=this.actorPose(actorId,settings,query);
    const base={schema:'agentscape.perception.v1',status:pose.status,actorId};
    if(pose.status!=='observed')return base;
    const candidates=[];
    const store=this.runtime.store;
    if(query){
      for(const {id,bounds} of query.within(pose.eye,settings.radius,{rounded:true,excludeId:actorId})){
        const candidate=this.candidate(actorId,id,this.candidateRecord(id,settings),pose,settings,bounds);
        if(!candidate.reason)candidates.push(candidate);
      }
    }else{
      for(const [id,record] of store.entries()){
        const candidate=this.candidate(actorId,id,record,pose,settings);
        if(!candidate.reason)candidates.push(candidate);
      }
    }
    candidates.sort((a,b)=>a.distance-b.distance||a.id.localeCompare(b.id));
    const observations=[];
    let visibleCount=0,occludedCount=0,raycastCount=0,checkedCount=0;
    for(const candidate of candidates.slice(0,RAYCAST_CANDIDATE_LIMIT)){
      const trace=this.trace(actorId,pose,candidate);
      raycastCount+=trace.raycastCount;checkedCount++;
      if(trace.observation.visibility==='visible')visibleCount++;else occludedCount++;
      if(trace.observation.visibility==='visible'||settings.includeOccluded)
        observations.push(settings.view==='actor'?this.actorObservation(trace.observation,candidate.record,base.actorId):trace.observation);
      if(observations.length>=settings.maxResults)break;
    }
    if(settings.view==='actor')return this.actorReport(base,pose,settings,observations);
    return {...base,origin:roundVec(pose.position),eye:roundVec(pose.eye),forward:roundVec([pose.forward.x,pose.forward.y,pose.forward.z]),
      fieldOfView:{horizontalDegrees:settings.horizontalFov,verticalDegrees:settings.verticalFov},radius:settings.radius,
      candidateCount:candidates.length,checkedCount,raycastCount,visibleCount,occludedCount,
      truncated:checkedCount<candidates.length,observations};
  }

  canSee(actorId,targetId,options={}){
    const settings=readOptions(options),pose=this.actorPose(actorId,settings);
    const base={actorId,targetId};
    if(pose.status!=='observed')return {...base,visible:false,visibility:'unknown',reason:pose.status};
    const record=this.candidateRecord(targetId,settings);
    // Only discovery needs a scene-wide snapshot. An explicit native target still
    // uses its live visual bounds after candidateRecord validates its physical binding.
    const bounds=record?.source==='native'?this.runtime.spatial?.snapshotNative?.(targetId,record)?.bounds:null;
    const candidate=this.candidate(actorId,targetId,record,pose,settings,bounds);
    if(candidate.reason)return {...base,visible:false,
      visibility:['OUT_OF_RANGE','OUT_OF_FOV','SELF','TARGET_INACTIVE'].includes(candidate.reason)?'not-visible':'unknown',
      reason:candidate.reason};
    const {observation}=this.trace(actorId,pose,candidate);
    const visible=observation.visibility==='visible';
    return {...base,...observation,visible,reason:visible?'VISIBLE':'OCCLUDED'};
  }
}
