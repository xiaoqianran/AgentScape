import * as THREE from 'three';

const DEFAULTS=Object.freeze({radius:12,horizontalFov:120,verticalFov:90,maxResults:32,includeOccluded:false});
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
  return result;
}

function eyeHeight(record,bounds){
  const scale=record.physicsScale??record.object?.scale?.x??1;
  const configured=record.manifest?.embodiment?.perception?.eyeHeight;
  if(finite(configured)&&configured>=.5&&configured<=4)return configured*scale;
  const capsule=record.manifest?.physics?.colliders?.find(c=>c.shape==='capsule');
  if(capsule)return Math.max(.9,Math.min(3,(capsule.translation?.[1]||0)+capsule.halfHeight+capsule.radius*.8))*scale;
  return Math.max(.9*scale,Math.min(3*scale,(bounds?.size?.[1]||1.7*scale)*.82));
}

function normalizeForward(rotation,norm){
  const quaternion=new THREE.Quaternion(...rotation.map(value=>value/norm));
  const forward=new THREE.Vector3(0,0,-1).applyQuaternion(quaternion);
  forward.y=0;
  if(forward.lengthSq()<1e-8)return new THREE.Vector3(0,0,-1);
  return forward.normalize();
}

export class WorldPerception {
  constructor(runtime){if(!runtime)throw new TypeError('WorldPerception requires a WorldRuntime');this.runtime=runtime;}

  actorPose(actorId,options,query=null){
    const runtime=this.runtime;
    if(!runtime.store?.has?.(actorId))return {status:'actor-not-found'};
    const actor=runtime.store.get(actorId);
    if(actor.manifest?.type!=='agent')return {status:'actor-not-agent'};
    if(actor.active===false)return {status:'actor-inactive'};
    const position=runtime.physics?.getPosition?.(actorId)||actor.object?.getWorldPosition?.(new THREE.Vector3())?.toArray?.();
    const rotation=runtime.physics?.getRotation?.(actorId)||actor.object?.getWorldQuaternion?.(new THREE.Quaternion())?.toArray?.();
    if(!finiteVec(position,3)||!finiteVec(rotation,4))return {status:'actor-pose-unavailable'};
    const norm=Math.hypot(...rotation);
    if(!finite(norm)||norm<1e-8)return {status:'actor-pose-unavailable'};
    const actorBounds=query?.getBounds(actorId)||runtime.spatial?.getBounds?.(actorId);
    const height=eyeHeight(actor,actorBounds);
    const eye=[position[0],position[1]+height,position[2]];
    if(!finite(height)||height<=0||!finiteVec(eye,3))return {status:'actor-pose-unavailable'};
    const physics=runtime.physics;
    // PhysicsSystem returns null both for an empty ray and for an unavailable
    // scene-query backend. Only the former is evidence of clear line of sight.
    if(typeof physics?.raycast!=='function'||physics.world===null||
      (typeof physics.backend?.hasCapability==='function'&&!physics.backend.hasCapability('scene-query')))
      return {status:'physics-query-unavailable'};
    return {status:'observed',position,eye,forward:normalizeForward(rotation,norm),
      halfHorizontal:THREE.MathUtils.degToRad(options.horizontalFov*.5),
      halfVertical:THREE.MathUtils.degToRad(options.verticalFov*.5)};
  }

  candidate(actorId,id,record,pose,options,capturedBounds=null){
    if(id===actorId)return {reason:'SELF'};
    if(!record)return {reason:'TARGET_NOT_FOUND'};
    if(record.active===false)return {reason:'TARGET_INACTIVE'};
    const runtime=this.runtime;
    const bounds=capturedBounds||runtime.spatial?.getBounds?.(id);
    const target=bounds?.center||runtime.physics?.getPosition?.(id)||record.object?.getWorldPosition?.(new THREE.Vector3())?.toArray?.();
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
      position:roundVec(center),distance:round(distance),bearingDegrees:round(THREE.MathUtils.radToDeg(bearing)),
      elevationDegrees:round(THREE.MathUtils.radToDeg(elevation)),visibility:visible?'visible':'occluded',
      ...(visible?{}:{occluder}),capabilities:[...capabilities],
      actions:[...(record.manifest?.actions||[])],heldBy:record.state?.heldBy?.id||null}};
  }

  observe(actorId,options={}){
    return this.observePrepared(actorId,readOptions(options));
  }

  observeMany(actorIds,options={}){
    const settings=readOptions(options);
    if(!Array.isArray(actorIds)||actorIds.length<1||actorIds.length>MAX_PERCEPTION_BATCH_ACTORS||
      actorIds.some(id=>typeof id!=='string'||!id.trim())||new Set(actorIds).size!==actorIds.length||
      actorIds.length*settings.maxResults>MAX_PERCEPTION_BATCH_RESULTS)
      throw fail('PERCEPTION_BATCH_INVALID');
    const query=this.runtime.spatial?.captureCenterQuery?.();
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
        const candidate=this.candidate(actorId,id,store.has(id)?store.get(id):null,pose,settings,bounds);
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
      if(trace.observation.visibility==='visible'||settings.includeOccluded)observations.push(trace.observation);
      if(observations.length>=settings.maxResults)break;
    }
    return {...base,origin:roundVec(pose.position),eye:roundVec(pose.eye),forward:roundVec(pose.forward.toArray()),
      fieldOfView:{horizontalDegrees:settings.horizontalFov,verticalDegrees:settings.verticalFov},radius:settings.radius,
      candidateCount:candidates.length,checkedCount,raycastCount,visibleCount,occludedCount,
      truncated:checkedCount<candidates.length,observations};
  }

  canSee(actorId,targetId,options={}){
    const settings=readOptions(options),pose=this.actorPose(actorId,settings);
    const base={actorId,targetId};
    if(pose.status!=='observed')return {...base,visible:false,visibility:'unknown',reason:pose.status};
    const record=this.runtime.store.has(targetId)?this.runtime.store.get(targetId):null;
    const candidate=this.candidate(actorId,targetId,record,pose,settings);
    if(candidate.reason)return {...base,visible:false,
      visibility:['OUT_OF_RANGE','OUT_OF_FOV','SELF','TARGET_INACTIVE'].includes(candidate.reason)?'not-visible':'unknown',
      reason:candidate.reason};
    const {observation}=this.trace(actorId,pose,candidate);
    const visible=observation.visibility==='visible';
    return {...base,...observation,visible,reason:visible?'VISIBLE':'OCCLUDED'};
  }
}
