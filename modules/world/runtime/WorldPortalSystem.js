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

  /** Read-only, bounded routing on one current navigation snapshot.
   * Portal legs are explicit future actions, never verified traversal.
   */
  async planRoute(actorId,target,{maxQueries=128,signal}={}){
    const runtime=this.runtime,navigation=runtime.navigation,environment=runtime.environment;
    const base={schema:'agentscape.portal-route.v1',actorId,executionVerified:false};
    let queryCount=0;
    const fail=reason=>({...base,status:'unresolved',reachable:false,reason,legs:[],queryCount,optimalWithinSnapshot:false});
    if(!vec3(target)||target.some(v=>Math.abs(v)>10000)||!Number.isInteger(maxQueries)||maxQueries<1||maxQueries>128)return fail('INVALID_INPUT');
    target=[...target];
    if(signal?.aborted)return fail('ACTION_CANCELLED');
    const record=runtime.store.has(actorId)?runtime.store.get(actorId):null;
    if(record?.manifest?.type!=='agent'||record.active===false)return fail('ACTOR_NOT_AGENT');
    const current=()=>runtime.ready&&!runtime.disposed&&!runtime.restoring&&!runtime.mutationOwner&&!runtime.history?.pending&&record.active!==false&&runtime.environment===environment&&runtime.navigation===navigation&&runtime.store.has(actorId)&&runtime.store.get(actorId)===record;
    if(!current()||!navigation?.ensureCurrent||!navigation.queryReadyPath)return fail('PORTAL_NAVIGATION_UNAVAILABLE');
    const build=await navigation.ensureCurrent();
    if(signal?.aborted)return fail('ACTION_CANCELLED');
    if(!current())return fail('WORLD_OR_ACTOR_CHANGED');
    if(!build.success||!navigation.isCurrentBuild(build.build))return fail(build.code||'NAVIGATION_ROUTE_STALE');
    const physics=runtime.physics,start=physics.getPosition(actorId),rotation=physics.getRotation(actorId);
    if(!vec3(start))return fail('ACTOR_POSE_UNAVAILABLE');
    const portals=this.list().sort((a,b)=>a.id.localeCompare(b.id,'en'));
    const canUsePortal=!runtime.interactions?.heldByAgent(actorId)&&record.manifest.physics?.body==='kinematic'&&
      record.manifest.physics?.colliders?.length&&physics.hasCapability?.('character-controller')&&
      physics.hasCapability?.('scene-query')&&physics.hasCapability?.('collision')&&Array.isArray(rotation)&&rotation.length===4&&rotation.every(Number.isFinite);
    const query=(from,to,strict=false)=>{
      if(queryCount>=maxQueries)return null;
      queryCount++;
      return navigation.queryReadyPath(from,to,{maxSnapDistance:strict?MAX_SNAP:navigation.config.maxSnapDistance,
        endTolerance:strict?.2:navigation.config.endTolerance,scope:physics.getNavigationObstacles?'current':'static',build:build.build,dynamicObstacles:build.obstacles});
    };
    const walk=(from,to,route)=>({kind:'walk',from:[...from],to:[...to],path:route.path,cost:route.cost});
    const arrivals=new Map(),settled=new Set();
    // Dijkstra over directed portal exits, with a positive unit cost for
    // each traversal. Score is a planning preference, not elapsed time.
    const frontier=[{key:null,position:start,score:0,walkDistance:0,legs:[]}];
    const bestScores=new Map([[null,0]]);
    let best=null,exhausted=false;
    const offer=(candidate)=>{if(candidate.score<(bestScores.get(candidate.key)??Infinity)){bestScores.set(candidate.key,candidate.score);frontier.push(candidate);}};
    while(frontier.length&&!signal?.aborted){
      frontier.sort((a,b)=>a.score-b.score);
      const node=frontier.shift();
      if(settled.has(node.key)||node.score!==bestScores.get(node.key))continue;
      if(best&&node.score>=best.score)break;
      settled.add(node.key);
      const direct=query(node.position,target);
      if(!direct){exhausted=true;break;}
      if(direct.reachable&&Number.isFinite(direct.cost)){
        const score=node.score+direct.cost;
        if(!best||score<best.score)best={score,walkDistance:node.walkDistance+direct.cost,
          legs:[...node.legs,walk(node.position,target,direct)]};
      }
      if(!canUsePortal)continue;
      for(const portal of portals){
        if(settled.has(portal.id)||node.score+1>=(best?.score??Infinity))continue;
        const approach=query(node.position,portal.entry,true);
        if(!approach){exhausted=true;break;}
        if(!approach.reachable||!Number.isFinite(approach.cost)||!vec3(approach.path.at(-1))||
          distance(approach.path.at(-1),portal.entry)>portal.entryRadius)continue;
        if(!arrivals.has(portal.id)){
          const exit=query(portal.exit,portal.exit,true);
          if(!exit){exhausted=true;break;}
          let arrival=null;
          if(exit.reachable&&vec3(exit.end?.snapped)&&distance(exit.end.snapped,portal.exit)<=MAX_SNAP+.002){
            const p=[exit.end.snapped[0],exit.end.snapped[1]+ARRIVAL_LIFT,exit.end.snapped[2]];
            const ground=physics.raycast([p[0],p[1]+.1,p[2]],[p[0],p[1]-.55,p[2]],{excludeId:actorId});
            if(ground&&physics.checkBodyPose(actorId,p,rotation)?.clear)arrival=p;
          }
          arrivals.set(portal.id,arrival);
        }
        const arrival=arrivals.get(portal.id);
        if(!arrival)continue;
        offer({key:portal.id,position:arrival,score:node.score+approach.cost+1,walkDistance:node.walkDistance+approach.cost,
          legs:[...node.legs,walk(node.position,portal.entry,approach),{kind:'portal',portalId:portal.id,entry:[...portal.entry],exit:[...arrival],cost:1,requiresLiveVerification:true}]});
      }
      if(exhausted)break;
    }
    if(signal?.aborted)return fail('ACTION_CANCELLED');
    if(!current()||!navigation.isCurrentBuild(build.build))return fail('NAVIGATION_ROUTE_STALE');
    if(!best)return fail(exhausted?'PORTAL_PLAN_BUDGET_EXHAUSTED':'PORTAL_PLAN_NO_ROUTE');
    return {...base,status:'planned',reachable:true,reason:null,legs:best.legs,walkDistance:best.walkDistance,score:best.score,
      portalCount:best.legs.filter(leg=>leg.kind==='portal').length,queryCount,optimalWithinSnapshot:!exhausted,
      navigationBuildVersion:navigation.buildVersion,obstacleSyncVersion:build.obstacles?.syncVersion??null};
  }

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
