const vec3=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
const walk=(to,path)=>({kind:'walk',to:[...to],path:path.path});

// One directed connection for this benchmark. Planning never moves the ladder
// or the actor, and a route is not proof that traversal will succeed.
export async function planLadderRoute(world,fixture,actorId,target,{allowClimb=false}={}) {
  const nav=world.navigation, environment=world.environment;
  const result=(legs,reason=null)=>({reachable:!reason,reason,legs,executionVerified:false});
  const record=world.store.has(actorId)?world.store.get(actorId):null;
  if(record?.manifest?.type!=='agent'||!vec3(target))return result([],'LADDER_ROUTE_INVALID');
  const build=await nav.ensureCurrent();
  if(!world.ready||world.disposed||world.environment!==environment||world.navigation!==nav||
      world.store.get(actorId)!==record||!build.success||!nav.isCurrentBuild(build.build))
    return result([],'LADDER_ROUTE_STALE');
  const start=world.physics.getPosition(actorId);
  if(!vec3(start))return result([],'LADDER_ROUTE_INVALID');
  const query=(a,b)=>nav.queryReadyPath(a,b,{maxSnapDistance:.35,endTolerance:.2,
    scope:'current',build:build.build,dynamicObstacles:build.obstacles});
  const direct=query(start,target);
  if(direct.reachable)return result([walk(target,direct)]);
  if(!allowClimb)return result([],direct.reason||'NO_PATH');
  const dock=fixture.readPlacement();
  if(!dock||fixture.read().occupied)return result([],'LADDER_NOT_AVAILABLE');
  const approach=query(start,dock.approach), onward=query(dock.exit,target);
  if(!approach.reachable||!onward.reachable)return result([],'LADDER_ROUTE_UNREACHABLE');
  return result([
    walk(dock.approach,approach),
    {kind:'climb',ladderId:fixture.ladder.id,dockRevision:dock.revision,to:[...dock.exit]},
    ...(target.every((v,i)=>v===dock.exit[i])?[]:[walk(target,onward)])
  ]);
}
