// Trusted local native-host carrier. Loading, docking geometry and actor
// authorization belong to the authored scene; no remote action is installed.
import {z} from 'zod';
import {createFixedStepAction} from '../../modules/world/runtime/behavior/FixedStepAction.js';
import {worldPoseOf,fromWorldPose,writeLocalPose,rotateVector,inverseQuaternion,subtractVector,addScaledVector} from '../../modules/world/runtime/ObjectTransform.js';
import {isUprightSupportRotation} from '../../modules/world/runtime/spatial/SpatialValues.js';
import {containsNativeObject} from './NativePhysicsGeometry.js';

const fail=(code,details)=>Object.assign(new Error(code),{code,details});
const id=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/);
const num=z.number().min(-100).max(100),point=z.tuple([num,num,num]);
const configuration=z.object({platformId:id,cargoIds:z.array(id).min(1).max(4),actorId:id,
  from:point,to:point,durationSeconds:z.number().min(2).max(30),
  exits:z.object({from:point.optional(),to:point.optional()}).strict().default({}),
  maxDriftM:z.number().min(.02).max(.2).default(.12)}).strict().refine(c=>
  new Set([c.platformId,c.actorId,...c.cargoIds]).size===c.cargoIds.length+2);
const length=v=>Math.hypot(...v),distance=(a,b)=>length(subtractVector(a,b));
const near=(a,b,t=.003)=>a&&b&&distance(a,b)<=t;
const xyz=v=>[v.x,v.y,v.z],xyzw=v=>[v.x,v.y,v.z,v.w];
const sameRotation=(a,b)=>a?.length===4&&b?.length===4&&a.every(Number.isFinite)&&b.every(Number.isFinite)&&
  Math.abs(a.reduce((s,n,i)=>s+n*b[i],0))>1-1e-5;
const contactTolerance=.008;
function parseConfig(value){
  const c=configuration.parse(value);c.cargoIds.sort();
  const d=distance(c.from,c.to);
  if(d<.2||d>12||Math.PI*d/(2*c.durationSeconds)>1.2||Math.PI**2*d/(2*c.durationSeconds**2)>.7)
    throw fail('CARRIER_ROUTE_LIMIT');
  for(const key of ['from','to'])if(c.exits[key]&&Math.hypot(c.exits[key][0]-c[key][0],c.exits[key][2]-c[key][2])>4)throw fail('CARRIER_EXIT_LIMIT');
  return c;
}
const snapshotSchema=z.object({schema:z.literal('agentscape.native-carrier'),schemaVersion:z.literal(1),
  config:configuration,dock:z.enum(['from','to'])}).strict();
export const nativeCarrierStateCodec=Object.freeze({id:'agentscape.native-carrier',version:1,parse(value){
  const saved=snapshotSchema.parse(value);saved.config=parseConfig(saved.config);return saved;
}});

// Only one host adapter may claim an exact platform or cargo body at once.
const claims=new WeakSet();
export function mountNativeCarrier(host,options,{snapshot}={}){
  const world=host?.world,scene=host?.scene,physics=world?.physics;
  const solverAvailable=()=>Boolean(physics?.solverEnabled&&physics.world&&
    ['rigid-body','collision','scene-query','character-controller'].every(c=>physics.backend.hasCapability(c)));
  if(!world?.scene||!scene?.native?.bindComponent||scene.native.root!==world.scene||world.scene.parent!==scene.native.scene||!solverAvailable())
    throw fail('CARRIER_SOLVER_REQUIRED');
  world.assertWritable();const backend=physics.backend,solverWorld=physics.world;
  const config=parseConfig(options),{platformId,cargoIds,actorId}=config,dt=world.simulation.fixedDt;
  if(!Number.isFinite(dt)||dt<.001||dt>.1)throw fail('CARRIER_CLOCK_INVALID');
  const actualPose=b=>{
    try{
      if(!solverAvailable()||physics.backend!==backend||physics.world!==solverWorld)return null;
      const p=backend.bodyPose(b);
      return p?.position?.length===3&&p?.rotation?.length===4&&[...p.position,...p.rotation].every(Number.isFinite)?p:null;
    }catch{return null;}
  };
  const capture=(key,bodyType)=>{
    const entity=world.entities.get(key),entry=physics.entries.get(key),body=entry?.body;
    if(!entity||!body||entry.root!==entity.object||!containsNativeObject(scene.native.scene,entity.object)||entry.parts.size||
       backend.bodyType(body)!==bodyType||!actualPose(body)||entry.held||entity.state?.heldBy||
       !entry.rootSpec.colliders?.length||entry.rootSpec.colliders.some(c=>!['box','capsule','cylinder'].includes(c.shape)))
      throw fail('CARRIER_BODY_REQUIRED',{id:key,bodyType});
    return {id:key,entity,entry,body,object:entity.object,bodyType};
  };
  const platform=capture(platformId,'kinematic'),cargo=cargoIds.map(key=>capture(key,'dynamic'));
  if(platform.entity.source!=='native')throw fail('CARRIER_NATIVE_PLATFORM_REQUIRED');
  const actor=capture(actorId,'kinematic'),actorRecord=world.store.has(actorId)?world.store.get(actorId):null;
  if(actorRecord?.manifest.type!=='agent'||actorRecord.active===false)throw fail('CARRIER_ACTOR_REQUIRED');
  const tracked=[platform,...cargo],entries=[...tracked,actor];
  const collider=platform.entry.rootSpec.colliders?.[0],q=actualPose(platform.body).rotation;
  if(platform.entry.rootSpec.colliders?.length!==1||collider?.shape!=='box'||
    collider.translation?.some(v=>Math.abs(v)>1e-6)||collider.rotation?.some((v,i)=>Math.abs(v-[0,0,0,1][i])>1e-6)||
    !isUprightSupportRotation(q)||!collider.halfExtents?.every(v=>Number.isFinite(v)&&v>.04))
    throw fail('CARRIER_LEVEL_BOX_REQUIRED');
  const [halfX,halfY,halfZ]=collider.halfExtents;
  const exact=b=>{
    try{return physics.backend===backend&&physics.world===solverWorld&&world.scene.parent===scene.native.scene&&world.entities.get(b.id)===b.entity&&b.entity.object===b.object&&containsNativeObject(scene.native.scene,b.object)&&
      physics.entries.get(b.id)===b.entry&&b.entry.body===b.body&&backend.bodyType(b.body)===b.bodyType&&
      !b.entry.held&&!b.entity.state?.heldBy&&Boolean(actualPose(b.body));}catch{return false;}
  };
  const actorExact=()=>world.store.has(actorId)&&world.store.get(actorId)===actorRecord&&actorRecord.active!==false&&exact(actor)&&!world.interactions?.heldByAgent?.(actorId);
  const pose=b=>exact(b)?actualPose(b.body)?.position??null:null;
  const dockAt=p=>near(p,config.from)?'from':near(p,config.to)?'to':null;
  const orientation=()=>sameRotation(actualPose(platform.body)?.rotation,q);
  // Host mesh and actual single, centered deck collider must still agree.
  function deckCollider(p){
    if(!p||!orientation())return null;
    const visual=worldPoseOf(platform.object);
    if(!near(visual.position,p)||!sameRotation(visual.quaternion,q)||!near(visual.scale,[1,1,1],1e-6))return null;
    backend.syncSceneQueries(solverWorld);
    const items=backend.colliders(platform.body);if(items.length!==1)return null;
    const ref=items[0],snap=backend.colliderSnapshot(ref);
    if(snap?.shape.kind!=='box'||backend.bodyKey(snap.parent)!==backend.bodyKey(platform.body)||
      !near(xyz(snap.position),p)||!sameRotation(xyzw(snap.rotation),q)||
      !near(xyz(snap.shape.halfExtents),[halfX,halfY,halfZ],1e-4))return null;
    return ref;
  }
  const valid=()=>!world.disposed&&entries.every(exact)&&actorExact()&&orientation();
  const routeVector=subtractVector(config.to,config.from),routeLength=length(routeVector);
  const onRoute=p=>{if(!p)return false;const v=subtractVector(p,config.from),t=v.reduce((a,x,i)=>a+x*routeVector[i],0)/(routeLength**2);
    return t>=-.001&&t<=1.001&&distance(p,addScaledVector(config.from,routeVector,t))<.01;};
  const inside=(p,c)=>{const v=rotateVector(subtractVector(c,p),inverseQuaternion(q));return Math.abs(v[0])<halfX-.03&&Math.abs(v[2])<halfZ-.03;};
  const actorSupport=p=>physics.raycast([p[0],p[1]+.10,p[2]],[p[0],p[1]-.20,p[2]],{excludeId:actorId});
  const cargoSupported=(b,p,c)=>{
    if(!c||!inside(p,c)||c[1]<p[1]+halfY-.02)return false;
    const deck=deckCollider(p);if(!deck)return false;
    // Rapier manifolds describe the preceding solver tick; immediate host pose
    // edits can leave them stale. Revalidate the bottom plane and that SAME
    // source collider's current proximity to the actual deck. Neither is
    // independently sufficient to certify load-bearing solver contact.
    const bounds=physics.manipulationBounds(b.id);
    if(!Number.isFinite(bounds?.min[1])||Math.abs(bounds.min[1]-p[1]-halfY)>contactTolerance)return false;
    const deckKey=backend.colliderKey(deck),sources=backend.colliders(b.body);
    return physics.articulationContacts(b.id,'$root').some(hit=>{
      const source=sources[hit.source.colliderIndex];
      if(!source||hit.target.objectId!==platformId||hit.target.partName!=='$root'||hit.target.colliderIndex!==0||
        hit.evidenceKind!=='solver-contact'||hit.activeContactCount<=0||hit.normal?.[1]>=-.65||
        !Number.isFinite(hit.normal?.[1]))return false;
      const current=backend.castCollider(solverWorld,source,[0,-contactTolerance,0],{
        predicate:other=>backend.colliderKey(other)===deckKey,targetDistance:0,maxToi:1,stopAtPenetration:true});
      return current?.colliderKey===deckKey&&Number.isFinite(current.timeOfImpact)&&current.timeOfImpact>=0&&current.timeOfImpact<=1;
    });
  };
  // The wide ray finds egress terrain; actual arrival also requires the
  // current collider foot to be within the controller's stand-off distance.
  function standingOn(a){
    const hit=actorSupport(a),foot=physics.manipulationBounds(actorId)?.min[1];
    if(!hit||!Number.isFinite(foot)||!Number.isFinite(hit.point[1]))return null;
    const gap=foot-hit.point[1];return gap>=-.02&&gap<=.065?hit:null;
  }
  const aboard=(p,a)=>a&&inside(p,a)&&standingOn(a)?.id===platformId;
  const settled=b=>{const motion=physics.getMotion(b.id);return Number.isFinite(motion?.linearSpeed)&&motion.linearSpeed<.15&&Number.isFinite(motion.angularSpeed)&&motion.angularSpeed<.3;};
  let closed=false,last=null;
  const currentPlatform=()=>exact(platform)&&orientation();
  function writeDeck(p){
    if(!currentPlatform())throw fail('CARRIER_STALE');
    writeLocalPose(platform.object,fromWorldPose(platform.object,p,q));
  }
  // Only stop the exact current actor/platform; the dynamic cargo always belongs to the solver.
  function stop(job,error){
    if(actorExact())physics.cancelCharacterMovement(actorId);
    if(currentPlatform()){const p=pose(platform);writeDeck(p);physics.setHeldTarget(platformId,p,q);}
    last={ok:false,code:error.code??'CARRIER_FAILED',detail:error.details??null,phase:job.phase,position:pose(platform),contactTicks:job.contactTicks,maxDriftM:job.maxDrift};
  }
  const runner=createFixedStepAction({
    reserveMovement:(key,owner)=>world.locomotion.reserveMovement(key,owner),maxTicks:Math.ceil(60/dt)+1,maxSeconds:60,
    error:kind=>fail('CARRIER_'+kind.replaceAll('-','_').toUpperCase()),onCancel:stop
  });
  const stopped=()=>!runner.active;
  const assertLive=()=>{if(closed||!valid())throw fail('CARRIER_STALE');};
  const ready=()=>{
    assertLive();
    if(tracked.some(b=>claims.has(b.entry)))throw fail('CARRIER_BODY_CLAIMED');
    if(!dockAt(pose(platform))||!deckCollider(pose(platform)))throw fail('CARRIER_DOCK_REQUIRED');
    if(snapshot!==undefined){
      const saved=nativeCarrierStateCodec.parse(snapshot);
      if(JSON.stringify(saved.config)!==JSON.stringify(config)||saved.dock!==dockAt(pose(platform)))throw fail('CARRIER_SNAPSHOT_MISMATCH');
    }
  };
  ready();for(const b of tracked)claims.add(b.entry);
  const stops=[];
  function dispose(){
    if(closed)return;closed=true;
    try{runner.dispose();}finally{for(const b of tracked)claims.delete(b.entry);for(const unsub of stops)unsub();}
  }
  try{for(const event of ['world.disposing','scene.restored','simulation.restored','simulation.reset','environment.replaced'])
    stops.push(world.events.on(event,dispose));}
  catch(error){dispose();throw error;}
  function supports(p,a){
    if(!aboard(p,a)||!cargo.every(b=>cargoSupported(b,p,pose(b))))throw fail('CARRIER_SUPPORT_LOST');
  }
  function sweep(job,body,destination,excluded){
    const clearance=physics.checkBodyMotion(body.id,destination,null,{excludeIds:excluded});
    if(!clearance.clear)throw fail(job.phase==='exit'?'CARRIER_EXIT_BLOCKED':'CARRIER_ROUTE_BLOCKED',{id:body.id,clearance});
  }
  function moveActor(delta,{riding=false}={}){
    const moved=physics.moveCharacter(actorId,delta,{ignoreIds:riding?[platformId]:[]});
    const error=subtractVector(moved.movement??[0,0,0],delta);
    if(!moved.success||(riding?length(error)>.004:Math.hypot(error[0],error[2])>.004||Math.abs(error[1])>.03)){
      physics.cancelCharacterMovement(actorId);throw fail(riding?'CARRIER_ACTOR_NOT_CARRIED':'CARRIER_EXIT_BLOCKED',{reason:'character-motion',wanted:delta,actual:moved.movement,position:pose(actor)});
    }
  }
  function begin(destination,{signal,recover=false}={}){
    assertLive();world.assertWritable();
    if(!['from','to'].includes(destination)||typeof recover!=='boolean')throw fail('CARRIER_DESTINATION_INVALID');
    if(!stopped())throw fail('CARRIER_OCCUPIED');
    const start=pose(platform),dock=dockAt(start),end=config[destination];
    if(!onRoute(start)||(!dock&&!recover)||dock===destination||!deckCollider(start))
      throw fail('CARRIER_DOCK_REQUIRED');
    supports(start,pose(actor));if(!cargo.every(settled))throw fail('CARRIER_CARGO_NOT_SETTLED');
    const durationTicks=Math.ceil(config.durationSeconds/dt);
    const result=runner.begin(actorId,{phase:'travel',destination,start,end,durationTicks,issued:0,contactTicks:0,maxDrift:0,
      expected:start,offsets:cargo.map(b=>subtractVector(pose(b),start)),actorOffset:subtractVector(pose(actor),start),
      settleTicks:0,exitTicks:0},{signal});
    last=null;return result;
  }
  function finish(job,p,a){
    const contacts=cargo.map(b=>({id:b.id,position:pose(b),supported:cargoSupported(b,p,pose(b))}));
    const actorSafe=job.phase==='exit'?standingOn(a)?.environment===true:aboard(p,a);
    if(!near(p,job.end)||!actorSafe||contacts.some(c=>!c.supported)||job.contactTicks!==job.issued)
      throw fail('CARRIER_UNVERIFIED');
    last={ok:true,phase:'done',dock:job.destination,position:p,actor:a,cargo:contacts,
      contactTicks:job.contactTicks,motionTicks:job.issued,maxDriftM:job.maxDrift,cargoPhysicsVerified:true,
      actorEvidence:'kinematic-sweep-and-support',physicsVerified:false};
    runner.finish(job,{value:structuredClone(last)});
  }
  function update(delta,tick){
    const prior=runner.active;if(!prior)return false;
    const updated=runner.step(delta,tick,job=>{
      assertLive();if(delta!==dt||tick!==world.simulation.tick+1)throw fail('CARRIER_CLOCK_INVALID');
      const p=pose(platform),a=pose(actor);
      if(!near(p,job.expected)||!deckCollider(p))throw fail('CARRIER_POSE_UNVERIFIED');
      if(job.phase==='travel'){
        supports(p,a);
        for(const [i,b] of cargo.entries()){
          const drift=distance(subtractVector(pose(b),p),job.offsets[i]);
          job.maxDrift=Math.max(job.maxDrift,drift);if(drift>config.maxDriftM)throw fail('CARRIER_CARGO_DRIFT',{id:b.id,drift});
        }
        if(distance(subtractVector(a,p),job.actorOffset)>.12)throw fail('CARRIER_ACTOR_NOT_CARRIED');
        if(job.issued>job.contactTicks)job.contactTicks++;
        if(job.issued<job.durationTicks){
          const t=(job.issued+1)/job.durationTicks,alpha=(1-Math.cos(Math.PI*t))/2;
          const next=addScaledVector(job.start,subtractVector(job.end,job.start),alpha),d=subtractVector(next,p);
          sweep(job,platform,next,[actorId,...cargoIds]);
          for(const b of [actor,...cargo])sweep(job,b,addScaledVector(pose(b),d),[platformId,...cargoIds,actorId]);
          moveActor(d,{riding:true});writeDeck(next);job.expected=next;job.issued++;return;
        }
        if(!cargo.every(settled)){if(++job.settleTicks>Math.ceil(2/dt))throw fail('CARRIER_CARGO_NOT_SETTLED');return;}
        if(config.exits[job.destination])job.phase='exit';else return finish(job,p,a);
      }
      // Optional straight, level egress on existing collider support, not NavMesh or auto loading.
      if(!cargo.every(b=>cargoSupported(b,p,pose(b)))||!cargo.every(settled))throw fail('CARRIER_SUPPORT_LOST');
      const target=config.exits[job.destination],d=[target[0]-a[0],0,target[2]-a[2]],remaining=length(d);
      if(Math.abs(a[1]-target[1])>.12||++job.exitTicks>Math.ceil(6/dt))throw fail('CARRIER_EXIT_BLOCKED',{reason:'exit-height-or-time',position:a,target,exitTicks:job.exitTicks});
      if(remaining<.035)return finish(job,p,a);
      const unit=d.map(x=>x/remaining),motion=unit.map(x=>x*Math.min(.8*dt,remaining));
      let next=addScaledVector(a,motion),support=actorSupport(next);
      if(!support||!(support.environment||support.id===platformId)){
        const before=actorSupport(addScaledVector(next,unit,-.04)),after=actorSupport(addScaledVector(next,unit,.04));
        if(!before||!after||Math.abs(before.point[1]-after.point[1])>.025||
          ![before,after].every(hit=>hit.environment||hit.id===platformId))throw fail('CARRIER_EXIT_BLOCKED',{reason:'exit-support',position:a,next,before,after});
        support=after;
      }
      motion[1]=Math.max(-.012,Math.min(.012,support.point[1]+.041-a[1]));
      next=addScaledVector(a,motion);sweep(job,actor,next,[platformId]);moveActor(motion);
    });
    if(!runner.active&&!last)last={ok:false,code:'CARRIER_STALE',phase:prior.phase,position:pose(platform),contactTicks:prior.contactTicks,maxDriftM:prior.maxDrift};
    return updated;
  }
  function verifyArrival(destination){
    if(closed||!valid()||runner.active||last?.ok!==true||last.dock!==destination)
      return {verified:false,physicsVerified:false,kind:'carrier-solver-contact'};
    try{const p=pose(platform),a=pose(actor),exit=config.exits[destination];
    if(!p||!a||!deckCollider(p))throw fail('CARRIER_POSE_UNVERIFIED');
    const actorSafe=exit?standingOn(a)?.environment===true&&Math.hypot(a[0]-exit[0],a[2]-exit[2])<.04&&Math.abs(a[1]-exit[1])<.12:aboard(p,a);
    const verified=Boolean(near(p,config[destination])&&actorSafe&&cargo.every(b=>cargoSupported(b,p,pose(b))&&settled(b))&&
      last.contactTicks===last.motionTicks);
    return {verified,physicsVerified:false,kind:'carrier-solver-contact',cargoPhysicsVerified:verified,contactTicks:last.contactTicks,
      positions:{platform:p,actor:a,cargo:cargo.map(b=>({id:b.id,position:pose(b)}))}};
    }catch{return {verified:false,physicsVerified:false,kind:'carrier-solver-contact'};}
  }
  return Object.freeze({begin,update,verifyArrival,read(){
    return structuredClone({state:closed?'closed':!valid()?'stale':runner.active?'moving':dockAt(pose(platform))??'stalled',
      phase:runner.active?.phase??null,owner:runner.active?.actor??null,position:pose(platform),last});
  },snapshot(){
    assertLive();const dock=dockAt(pose(platform));
    if(!stopped()||!dock||!deckCollider(pose(platform))||!cargo.every(settled))
      throw fail('CARRIER_SAVE_AT_DOCK_REQUIRED');
    return nativeCarrierStateCodec.parse({schema:'agentscape.native-carrier',schemaVersion:1,config,dock});
  },dispose});
}
