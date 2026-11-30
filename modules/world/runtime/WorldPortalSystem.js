// Explicit, directed, same-world portal links. Walking never teleports.
const vec3=value=>Array.isArray(value)&&value.length===3&&value.every(Number.isFinite);
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const MAX_PORTALS=32;
const MAX_SNAP=.35;
const ARRIVAL_LIFT=.06;
const invalid=()=>Object.assign(new TypeError('Invalid environment portal definitions'),{code:'PORTAL_DEFINITION_INVALID'});

export function portalDefinitions(environment){
  const input=environment?.portals??[];
  if(!Array.isArray(input)||input.length>MAX_PORTALS)throw invalid();
  const seen=new Set();
  return input.map(portal=>{
    const {id,label=id,entry,exit,entryRadius=1.2}=portal||{};
    if(typeof id!=='string'||!id.trim()||id.length>128||seen.has(id)||
      typeof label!=='string'||label.length>128||!vec3(entry)||!vec3(exit)||
      !Number.isFinite(entryRadius)||entryRadius<.4||entryRadius>2||
      distance(entry,exit)<=entryRadius*2)throw invalid();
    seen.add(id);
    return {id,label,entry:[...entry],exit:[...exit],entryRadius};
  });
}

export class WorldPortalSystem {
  constructor(runtime){this.runtime=runtime;}

  list(){return portalDefinitions(this.runtime.environment);}

  async traverse(actorId,portalId,{signal,isCancelled=()=>false}={}){
    const runtime=this.runtime,environment=runtime.environment,navigation=runtime.navigation,physics=runtime.physics;
    const blocked=(reason,evidence={})=>({status:'portal-blocked',committed:false,actorId,portalId,reason,...evidence});
    const cancelled=()=>signal?.aborted||isCancelled();
    if(cancelled())return blocked('ACTION_CANCELLED');
    const portal=this.list().find(value=>value.id===portalId);
    if(!portal)return blocked('PORTAL_NOT_FOUND');
    const record=runtime.store.has(actorId)?runtime.store.get(actorId):null;
    if(!record||record.manifest?.type!=='agent')return blocked('ACTOR_NOT_AGENT');
    const current=()=>runtime.ready===true&&!runtime.disposed&&runtime.environment===environment&&runtime.navigation===navigation&&
      runtime.store.has(actorId)&&runtime.store.get(actorId)===record&&record.active!==false;
    if(!current())return blocked('ACTOR_OR_WORLD_UNAVAILABLE');
    if(record.manifest.physics?.body!=='kinematic'||!record.manifest.physics?.colliders?.length||
      !physics?.hasCapability?.('character-controller')||!physics.hasCapability('scene-query')||!physics.hasCapability('collision'))
      return blocked('PORTAL_PHYSICS_UNAVAILABLE');
    const access=()=>{
      if(!current())return blocked('WORLD_OR_ACTOR_CHANGED');
      try{runtime.agents?.assertAvailable(actorId);}catch(error){return blocked(error.code||'ACTOR_BUSY');}
      if(runtime.locomotion?.isBusy(actorId))return blocked('ACTOR_MOVING');
      if(runtime.interactions?.heldByAgent(actorId))return blocked('ACTOR_HANDS_FULL');
      const position=physics.getPosition(actorId),rotation=physics.getRotation(actorId);
      if(!vec3(position)||!Array.isArray(rotation)||rotation.length!==4||!rotation.every(Number.isFinite))
        return blocked('ACTOR_POSE_UNAVAILABLE');
      const reach=distance(position,portal.entry);
      if(reach>portal.entryRadius)return blocked('PORTAL_OUT_OF_REACH',{distance:reach,entryRadius:portal.entryRadius});
      const eyeHeight=Math.max(.5,Math.min(2,record.physicsScale??1));
      const origin=[position[0],position[1]+eyeHeight,position[2]],target=[portal.entry[0],portal.entry[1]+eyeHeight,portal.entry[2]];
      const hit=physics.raycast(origin,target,{excludeId:actorId});
      if(hit)return blocked('PORTAL_OCCLUDED',{occluder:hit.id||'$environment'});
      return {position,rotation};
    };
    const before=access();
    if(before.committed===false)return before;
    if(!navigation?.findPath)return blocked('PORTAL_NAVIGATION_UNAVAILABLE');
    // A zero-distance path on the exit island verifies projection without
    // requiring the islands to be connected by ordinary walkable geometry.
    const route=await navigation.findPath(portal.exit,portal.exit,{maxSnapDistance:MAX_SNAP,endTolerance:.2});
    if(cancelled())return blocked('ACTION_CANCELLED');
    if(!current())return blocked('WORLD_OR_ACTOR_CHANGED');
    if(!route.reachable||!vec3(route.end?.snapped)||!navigation.isRouteCurrent(route))
      return blocked('PORTAL_EXIT_OFF_NAVMESH',{navigationReason:route.reason||'NAVIGATION_ROUTE_STALE'});
    if(distance(route.end.snapped,portal.exit)>MAX_SNAP+.002)return blocked('PORTAL_EXIT_OFF_NAVMESH');
    const now=access();
    if(now.committed===false)return now;
    const destination=[route.end.snapped[0],route.end.snapped[1]+ARRIVAL_LIFT,route.end.snapped[2]];
    const ground=physics.raycast([destination[0],destination[1]+.1,destination[2]],
      [destination[0],destination[1]-.55,destination[2]],{excludeId:actorId});
    if(!ground)return blocked('PORTAL_EXIT_UNSUPPORTED');
    const clearance=physics.checkBodyPose(actorId,destination,now.rotation);
    if(!clearance?.clear)return blocked('PORTAL_EXIT_BLOCKED',{clearance});
    if(cancelled())return blocked('ACTION_CANCELLED');
    runtime.assertWritable();
    // Existing Runtime transform and history path owns publication. Reset the
    // kinematic next pose as well, so the following physics tick cannot snap back.
    runtime.applyObjectTransform(actorId,{position:destination,quaternion:now.rotation},{source:'portal'});
    if(!physics.cancelCharacterMovement(actorId))throw Object.assign(new Error('Portal kinematic pose reset failed'),{code:'PORTAL_COMMIT_FAILED'});
    const actual=physics.getPosition(actorId);
    if(!vec3(actual)||distance(actual,destination)>.001)
      throw Object.assign(new Error('Portal destination pose not committed'),{code:'PORTAL_COMMIT_FAILED'});
    record.state.navigation={status:'idle'};
    const result={status:'portal-traversed',committed:true,actorId,portalId,from:now.position,to:actual,
      movement:'portal',walked:false,physicsVerified:true,navigationBuildVersion:route.buildVersion};
    runtime.events.emit('portal.traversed',result);
    return result;
  }
}
