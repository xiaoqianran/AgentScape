// Read-only Dijkstra on directed, declared project-action links and current Recast walk paths.
// No simulated world or automatic side effects: every returned leg requires live execution.
const vec3=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const MAX_QUERIES=128;
const close=(a,b)=>distance(a,b)<=.25;

export async function planProjectActionRoute(world,actor,target,{maxQueries=MAX_QUERIES}={}) {
  const base={schema:'agentscape.project-action-route',schemaVersion:1,actor,executionVerified:false};
  let queryCount=0;
  const fail=reason=>({...base,reachable:false,reason,legs:[],queryCount,optimalWithinSnapshot:false});
  if(!vec3(target)||target.some(v=>Math.abs(v)>10000)||!Number.isInteger(maxQueries)||maxQueries<1||maxQueries>MAX_QUERIES)return fail('INVALID_INPUT');
  target=[...target];
  const {navigation:nav,environment,physics,store}=world;
  const record=store.has(actor)?store.get(actor):null;
  const current=()=>world.ready&&!world.disposed&&!world.restoring&&!world.faultCode&&!world.mutationOwner&&!world.history?.pending&&
    world.environment===environment&&world.navigation===nav&&record?.active!==false&&store.has(actor)&&store.get(actor)===record;
  if(record?.manifest?.type!=='agent'||!current())return fail('ACTOR_OR_WORLD_UNAVAILABLE');
  if(!nav?.ensureCurrent||!nav.queryReadyPath)return fail('ACTION_ROUTE_NAVIGATION_UNAVAILABLE');
  const build=await nav.ensureCurrent();
  if(!current()||!build.success||!nav.isCurrentBuild(build.build))return fail('ACTION_ROUTE_STALE');
  const start=physics.getPosition(actor);
  if(!vec3(start))return fail('ACTOR_POSE_UNAVAILABLE');
  let links;
  try{links=world.projectCapabilities.navigationLinks(actor);}
  catch(error){return fail(error.code||'ACTION_ROUTE_INVALID_LINK');}
  const query=(a,b)=>{
    if(queryCount>=maxQueries)return null;
    queryCount++;
    return nav.queryReadyPath(a,b,{maxSnapDistance:.35,endTolerance:.2,
      scope:'current',build:build.build,dynamicObstacles:build.obstacles});
  };
  const reachable=(route,point)=>route?.reachable&&Number.isFinite(route.cost)&&route.cost>=0&&
    vec3(route.path?.at(-1))&&distance(route.path.at(-1),point)<=.35;
  const walk=(a,b,route)=>close(a,b)?[]:[{kind:'walk',from:[...a],to:[...b],cost:route.cost,
    interaction:{action:'navigate',actor,position:[...b]},requiresLiveVerification:true}];
  const frontier=[{key:null,point:start,score:0,legs:[]}],costs=new Map([[null,0]]),settled=new Set(),landings=new Map();
  let best=null,exhausted=false;
  while(frontier.length){
    frontier.sort((a,b)=>a.score-b.score);
    const node=frontier.shift();
    if(settled.has(node.key)||costs.get(node.key)!==node.score)continue;
    if(best&&node.score>=best.score)break;
    settled.add(node.key);
    const direct=query(node.point,target);
    if(!direct){exhausted=true;break;}
    if(reachable(direct,target)&&(!best||node.score+direct.cost<best.score))
      best={score:node.score+direct.cost,legs:[...node.legs,...walk(node.point,target,direct)]};
    for(const link of links){
      if(settled.has(link.key)||node.score+link.cost>=(best?.score??Infinity))continue;
      const approach=query(node.point,link.entry);
      if(!approach){exhausted=true;break;}
      if(!reachable(approach,link.entry))continue;
      if(!landings.has(link.key)){
        const landing=query(link.exit,link.exit);
        if(!landing){exhausted=true;break;}
        landings.set(link.key,Boolean(reachable(landing,link.exit)));
      }
      if(!landings.get(link.key))continue;
      const score=node.score+approach.cost+link.cost;
      if(score>=(costs.get(link.key)??Infinity))continue;
      costs.set(link.key,score);
      frontier.push({key:link.key,point:link.exit,score,legs:[...node.legs,...walk(node.point,link.entry,approach),
        {kind:'action',target:link.target,name:link.name,from:link.entry,to:link.exit,cost:link.cost,
          interaction:{action:'invoke',actor,target:link.target,name:link.name,source:'project',args:link.args},
          requiresLiveVerification:true}]});
    }
    if(exhausted)break;
  }
  if(!current()||!nav.isCurrentBuild(build.build))return fail('ACTION_ROUTE_STALE');
  const now=physics.getPosition(actor);
  if(!vec3(now)||distance(start,now)>.001)
    return fail('ACTION_ROUTE_STALE');
  if(!best)return fail(exhausted?'ACTION_ROUTE_BUDGET_EXHAUSTED':'ACTION_ROUTE_NO_ROUTE');
  return {...base,reachable:true,reason:null,score:best.score,legs:best.legs,queryCount,
    optimalWithinSnapshot:!exhausted,availableLinks:links.length,buildVersion:nav.buildVersion,
    recommendation:best.legs[0]?.interaction??null};
}
