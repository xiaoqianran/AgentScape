import {createHash,randomBytes,randomUUID} from 'node:crypto';
import * as z from 'zod/v4';
import {sceneVector3Schema} from '../../application/scene/SceneProject.js';
import {sceneActorRouteSchema} from '../../application/scene/SceneContracts.js';
import {RESIDENT_ARTICULATION,residentCapabilityGrants,residentArticulationIntent,residentArticulationHint} from '../../modules/world/runtime/interaction/ResidentArticulationAccess.js';
import {RESIDENT_DEVICE,residentDeviceIntent,residentDeviceHint,residentDevicePolicy,publicResidentDeviceHint,isDeviceEvidenceKind} from '../../modules/world/runtime/interaction/ResidentDeviceAccess.js';

import {RESIDENT_CARRY} from '../../modules/world/runtime/interaction/ResidentCarryAccess.js';

const fail=code=>Object.assign(new Error(code),{code});
const hash=token=>createHash('sha256').update(token).digest('hex');
const target=z.string().min(1).max(256);
const navigationIntents=[
  z.object({action:z.literal('navigate'),position:sceneVector3Schema}).strict(),
  sceneActorRouteSchema.omit({actor:true})
];
const navigationIntent=z.discriminatedUnion('action',navigationIntents);
const intent=z.discriminatedUnion('action',[
  ...navigationIntents,
  z.object({action:z.literal('pickup'),target}).strict(),
  z.object({action:z.literal('sit'),target}).strict(),
  z.object({action:z.literal('stand'),target}).strict(),
  z.object({action:z.literal('place'),target,surfaceId:z.string().min(1).max(100)}).strict()
]);
const canArticulate=role=>role.capabilities.includes(RESIDENT_ARTICULATION);
const canCarry=role=>role.capabilities.includes(RESIDENT_CARRY);
const canDevice=role=>role.capabilities.includes(RESIDENT_DEVICE);
const articulationIntent=z.discriminatedUnion('action',[...intent.options,residentArticulationIntent]);
const deviceIntent=z.discriminatedUnion('action',[...intent.options,residentDeviceIntent]);
const combinedIntent=z.union([intent,residentArticulationIntent,residentDeviceIntent]);
const roleIntent=role=>canArticulate(role)?(canDevice(role)?combinedIntent:articulationIntent):canDevice(role)?deviceIntent:intent;
const isRoleSeatHint=h=>h.source==='project'&&h.actorAccess==='visible'&&h.name==='sit';
const jobId=z.string().regex(/^job_[a-f0-9-]+$/);
const MAX_GRANTS=32,MAX_ACTIONS=128,MEMORY_LIMIT=64;
const safeReasons=new Set(['PASSAGE_OCCUPIED','PASSAGE_WAIT_POSE_REQUIRED','PASSAGE_UNCLAIMED','ROUTE_TIMEOUT','ROUTE_LEG_FAILED','ACTION_CANCELLED','STALL','HANDS_FULL','LINE_OF_SIGHT_BLOCKED','OUT_OF_RANGE','APPROACH_FAILED']);
const navigationRefusals=new Set(['PARTIAL_PATH','NO_PATH','REQUESTED_TARGET_NOT_REACHED','CARRIED_OBJECT_BLOCKED','PHYSICS_BLOCKED']);
const failureStageByMotionStatus=new Map([['unreachable','planning'],['blocked','traversal'],['projected','arrival']]);
function navigationFailureStage(action,value){
  if(action==='navigate_route'){
    // The route wrapper says 'blocked' even for an unreachable leg or a timeout between legs.
    const last=Array.isArray(value?.legs)?value.legs.at(-1):null;
    return last?.verified===false?failureStageByMotionStatus.get(last.status):undefined;
  }
  return failureStageByMotionStatus.get(value?.status);
}
const jobSummary=(job,family,navigation)=>{
  // Derived from the admitted command, never from a project's returned reason.
  const refusedNavigation=navigation&&job.status==='failed'&&job.result?.verification?.status==='unverified';
  const value=job.result?.value;
  const stage=refusedNavigation&&navigationFailureStage(navigation,value);
  const count=Number.isSafeInteger(value?.requestedLegs)&&value.requestedLegs>=2&&value.requestedLegs<=8&&
    Number.isSafeInteger(value.completedLegs)&&value.completedLegs>=0&&value.completedLegs<=value.requestedLegs;
  return {id:job.id,status:job.status,
    ...(job.result?{verification:job.result.verification?.status==='verified'?'verified':'unverified'}:{}),
    ...(family===RESIDENT_ARTICULATION&&job.result?{physicsVerified:job.status==='succeeded'&&job.result.verification?.status==='verified'&&job.result.outcome?.physicsVerified===true&&value?.evidenceKind==='joint-motor'}:{}),
    ...(family===RESIDENT_CARRY&&job.result?{
      physicsVerified:job.status==='succeeded'&&job.result.verification?.status==='verified'&&job.result.outcome?.physicsVerified===true&&value?.evidenceKind==='solver-contact+spatial-geometry',
      ...(job.status==='succeeded'&&job.result.verification?.status==='verified'&&['kinematic-anchor','solver-contact+spatial-geometry'].includes(value?.evidenceKind)?{evidenceKind:value.evidenceKind}:{})}:{}),
    ...(family===RESIDENT_DEVICE&&job.result?{physicsVerified:false,
      ...(job.status==='succeeded'&&job.result.verification?.status==='verified'&&isDeviceEvidenceKind(value?.evidence?.kind)?{evidenceKind:value.evidence.kind}:{})}:{}),
    ...(count?{requestedLegs:value.requestedLegs,completedLegs:value.completedLegs}:{}),
    ...(stage?{navigationFailureStage:stage}:{}),
    ...(safeReasons.has(value?.reason)||(refusedNavigation&&navigationRefusals.has(value?.reason))?{reason:value.reason}:{}),
    ...(typeof job.cancellationRequested==='boolean'?{cancellationRequested:job.cancellationRequested}:{})};
};

/** Ephemeral, server-issued actor capabilities. Never accept owner/actor/world from a role payload. */
export class ActorRoleRegistry {
  constructor(bridge,{now=()=>Date.now()}={}){this.bridge=bridge;this.now=now;this.grants=new Map();}
  active(role){
    const session=this.bridge.sessions.get(role.worldSessionId);
    return this.grants.get(role.digest)===role && role.expiresAt>this.now() && session===role.session &&
      session.connected && session.owner===role.owner && session.runtimeId===role.runtimeId &&
      session.worldId===role.worldId && (session.generation??0)===role.generation &&
      this.now()-session.lastSeen<=this.bridge.heartbeatMs;
  }
  // Only pending managed actions need draining. Never send cancellation into a replacement world.
  cancelCarry(role){
    const current=()=>{const s=this.bridge.sessions.get(role.worldSessionId);return s===role.session&&s.connected&&s.owner===role.owner&&
      s.runtimeId===role.runtimeId&&s.worldId===role.worldId&&(s.generation??0)===role.generation;};
    const pending=[...role.carryJobs.values()];role.carryJobs.clear();
    return Promise.all(pending.map(p=>p.catch(()=>null).then(job=>current()&&job?.status==='running'&&jobId.safeParse(job.id).success
      ?this.bridge.call(role.owner,role.worldSessionId,'cancel',{jobId:job.id},{requestId:randomUUID()}):null)));
  }
  prune(){for(const [key,role] of this.grants)if(!this.active(role)){this.grants.delete(key);clearTimeout(role.lease);void this.cancelCarry(role).catch(()=>{});}}
  grant(owner,{worldSessionId,actorId,ttlSeconds,capabilities=[]}){
    capabilities=residentCapabilityGrants.parse(capabilities);
    this.prune();
    const state=this.bridge.status(owner,worldSessionId),session=this.bridge.sessions.get(worldSessionId);
    if(!state.connected||!session||!session.runtimeId)throw fail('ROLE_WORLD_UNAVAILABLE');
    if(session.navigationActors&&!session.navigationActors.includes(actorId))throw fail('ROLE_ACTOR_UNAVAILABLE');
    if(session.navigationActors&&capabilities.length)throw fail('ROLE_ACTION_FORBIDDEN');
    if(this.grants.size>=MAX_GRANTS)throw fail('ROLE_LIMIT');
    if([...this.grants.values()].some(r=>r.session===session&&r.actorId===actorId))throw fail('ROLE_ALREADY_GRANTED');
    const token=randomBytes(32).toString('hex'),digest=hash(token);
    const role={identity:randomUUID(),digest,owner,actorId,worldSessionId,session,
      runtimeId:session.runtimeId,worldId:session.worldId,generation:session.generation??0,navigationOnly:Boolean(session.navigationActors),
      capabilities:Object.freeze(capabilities),expiresAt:this.now()+ttlSeconds*1000,visible:new Map(),selfActions:[],memory:new Map(),jobs:new Map(),carryJobs:new Map(),requests:new Map(),actionCount:0,tick:null,observedAt:0};
    this.grants.set(digest,role);
    if(canCarry(role)){role.lease=setTimeout(()=>this.prune(),ttlSeconds*1000);role.lease.unref?.();}
    return {grantId:role.identity,actorId,worldSessionId,token,endpoint:'/actor-mcp',expiresAt:role.expiresAt};
  }
  revoke(owner,grantId){
    this.prune();
    for(const [key,role] of this.grants)if(role.identity===grantId&&role.owner===owner){
      this.grants.delete(key);clearTimeout(role.lease);
      if(role.carryJobs.size)return this.cancelCarry(role).then(()=>({revoked:true}));
      return {revoked:true};
    }
    return {revoked:false};
  }
  authenticate(token){
    this.prune();
    return this.grants.get(hash(token))??null;
  }
  assert(role){if(!this.active(role))throw fail('ROLE_EXPIRED');}
  async call(role,method,args,requestId){
    this.assert(role);
    const value=await this.bridge.call(role.owner,role.worldSessionId,method,args,{requestId});
    this.assert(role);return value;
  }
  async observe(role){
    const result=await this.call(role,role.navigationOnly?'actorRolePerception':'perception',{actorIds:[role.actorId],view:'actor'});
    const report=result?.observations?.[0];
    if(report?.actorId!==role.actorId||report.view!=='actor'||report.status!=='observed'||!Number.isSafeInteger(report.tick)){
      role.visible.clear();role.selfActions=[];throw fail('ROLE_OBSERVATION_UNAVAILABLE');
    }
    if(role.tick!==null&&report.tick<role.tick)role.memory.clear();
    role.tick=report.tick;role.observedAt=this.now();role.visible.clear();
    role.selfActions=(role.navigationOnly?[]:report.selfActions??[]).filter(h=>h.name==='stand'&&h.source==='project'&&target.safeParse(h.target).success).map(h=>({name:h.name,source:h.source,target:h.target}));
    role.heldCarryBinding=canCarry(role)&&Number.isSafeInteger(report.heldCarryBinding)?report.heldCarryBinding:null;
    if(report.heldObject)role.memory.delete(report.heldObject);
    for(const item of report.observations){
      if(item.visibility!=='visible')continue;
      const actionHints=(role.navigationOnly?[]:item.actionHints??[]).flatMap(h=>{
        if((h.source==='native-physics'&&['pickup','place'].includes(h.name))||isRoleSeatHint(h))return [h];
        if(canCarry(role)&&h.source==='asset'&&h.roleCapability===RESIDENT_CARRY&&Number.isSafeInteger(h.binding)&&
          (h.name==='pickup'||h.name==='place'&&Array.isArray(h.surfaceIds)))return [h];
        if(canArticulate(role)){
          const parsed=residentArticulationHint.safeParse(h);
          if(parsed.success)return [parsed.data];
        }
        if(canDevice(role)){
          const parsed=residentDeviceHint.safeParse(h);
          if(parsed.success&&residentDevicePolicy(parsed.data.policyId)?.name===parsed.data.name)return [parsed.data];
        }
        return [];
      });
      role.visible.set(item.id,{...item,actionHints});
      role.memory.delete(item.id);
      if(item.id!==report.heldObject)role.memory.set(item.id,{id:item.id,label:item.label,type:item.type,
        lastSeenPosition:[...item.position],lastSeenTick:report.tick});
    }
    while(role.memory.size>MEMORY_LIMIT)role.memory.delete(role.memory.keys().next().value);
    // Actor-specific history is rebuilt from this grant's own observations, never owner or other grant memory.
    const lastSeen=[...role.memory.values()].reverse().filter(item=>!role.visible.has(item.id))
      .map(item=>({...item,ageTicks:Math.max(0,report.tick-item.lastSeenTick),locationStatus:'unconfirmed'}));
    return structuredClone({actorId:report.actorId,view:'actor',status:report.status,tick:report.tick,origin:report.origin,eye:report.eye,
      forward:report.forward,heldObject:report.heldObject,fieldOfView:report.fieldOfView,radius:report.radius,
      ...(!role.navigationOnly && report.ambient && typeof report.ambient.weather==='string' && Number.isFinite(report.ambient.daylight)
        ?{ambient:{weather:report.ambient.weather,daylight:report.ambient.daylight,
          ...(Number.isFinite(report.ambient.temperatureC)?{temperatureC:report.ambient.temperatureC}:{})}}:{}),
      ...(!role.navigationOnly && report.heldObject && Number.isFinite(report.touch?.heldTemperatureC)
        ?{touch:{heldTemperatureC:report.touch.heldTemperatureC}}:{}),
      ...(report.motionPhase==='waiting-passage'?{motionPhase:'waiting-passage'}:{}),
      observations:[...role.visible.values()].map(item=>({...item,actionHints:item.actionHints.map(h=>h.roleCapability===RESIDENT_ARTICULATION
        ?{source:h.source,name:h.name,partName:h.partName,roleCapability:h.roleCapability}
        :h.roleCapability===RESIDENT_CARRY?{name:h.name,source:h.source,roleCapability:RESIDENT_CARRY,...(h.surfaceIds?{surfaceIds:h.surfaceIds}:{})}
        :h.roleCapability===RESIDENT_DEVICE?publicResidentDeviceHint(h):h)})),lastSeen,sounds:report.sounds??[],...(role.selfActions.length?{selfActions:role.selfActions}:{})});
  }
  async interact(role,requestId,interaction){
    this.assert(role);
    const parsed=roleIntent(role).parse(interaction),fingerprint=JSON.stringify(parsed);
    const navigation=(parsed.action==='navigate'||parsed.action==='navigate_route')?parsed.action:null;
    if(role.navigationOnly&&!navigation)throw fail('ROLE_ACTION_FORBIDDEN');
    const previous=role.requests.get(requestId);
    if(previous){
      if(previous.fingerprint!==fingerprint)throw fail('IDEMPOTENCY_CONFLICT');
      return previous.promise;
    }
    const cost=parsed.action==='navigate_route'?parsed.positions.length:1;
    if(role.actionCount+cost>MAX_ACTIONS)throw fail('ROLE_ACTION_LIMIT');
    if(role.tick===null||this.now()-role.observedAt>60_000)throw fail('ROLE_OBSERVE_FIRST');
    let command,admission,family=null;
    if(navigation)command={...parsed,actor:role.actorId};
    else if(parsed.action==='invoke'&&Object.hasOwn(parsed,'partName')){
      const hint=role.visible.get(parsed.target)?.actionHints?.find(h=>h.roleCapability===RESIDENT_ARTICULATION&&h.source==='asset'&&h.name===parsed.name&&h.partName===parsed.partName);
      if(!hint)throw fail('ROLE_TARGET_UNAVAILABLE');
      command={...parsed,source:'asset',actor:role.actorId};
      // Host-owned grant and observed asset identity, not fields supplied by the resident.
      admission={capabilities:role.capabilities,expectedAssetId:hint.assetId};family=RESIDENT_ARTICULATION;
    }else if(parsed.action==='invoke'){
      const hint=role.visible.get(parsed.target)?.actionHints?.find(h=>h.roleCapability===RESIDENT_DEVICE&&h.name===parsed.name);
      if(!hint)throw fail('ROLE_TARGET_UNAVAILABLE');
      const policy=residentDevicePolicy(hint.policyId);
      if(!policy.input.safeParse(parsed.args).success)throw fail('ROLE_ACTION_ARGUMENTS_INVALID');
      if(!hint.available)throw fail('ROLE_ACTION_UNAVAILABLE');
      command={...parsed,source:'project',actor:role.actorId};
      admission={capabilities:role.capabilities,expectedDeviceBinding:hint.bindingId};family=RESIDENT_DEVICE;
    }else{
      const hint=parsed.action==='stand'?role.selfActions.find(h=>h.target===parsed.target):role.visible.get(parsed.target)?.actionHints?.find(h=>h.name===parsed.action&&(parsed.action==='sit'?isRoleSeatHint(h):h.source==='native-physics'||h.roleCapability===RESIDENT_CARRY));
      if(!hint||(parsed.action==='place'&&!hint.surfaceIds?.includes(parsed.surfaceId)))throw fail('ROLE_TARGET_UNAVAILABLE');
      if(hint.roleCapability===RESIDENT_CARRY){
        command={...parsed,actor:role.actorId};family=RESIDENT_CARRY;
        admission={capabilities:role.capabilities,expectedCarryTarget:hint.binding};
      }else command={action:'invoke',actor:role.actorId,target:parsed.target,name:parsed.action,source:hint.source,
        args:parsed.action==='place'?{surfaceId:parsed.surfaceId}:{}};
    }
    if(role.heldCarryBinding&&['navigate','navigate_route','place'].includes(parsed.action)){
      family=RESIDENT_CARRY;admission={...admission,capabilities:role.capabilities,expectedCarryHeld:role.heldCarryBinding};
    }
    role.visible.clear();role.heldCarryBinding=null;role.selfActions=[];role.observedAt=-Infinity;role.actionCount+=cost;
    // Internal receipt id is unrelated to any other role's or owner's supplied id.
    const sent=this.bridge.call(role.owner,role.worldSessionId,'actorRoleInteract',{interaction:command,...(admission?{admission}:{})},{requestId:randomUUID()});
    if(family===RESIDENT_CARRY)role.carryJobs.set(requestId,sent);
    const promise=sent.then(job=>{
      this.assert(role);
      if(!jobId.safeParse(job?.id).success)throw fail('ROLE_JOB_UNAVAILABLE');
      role.jobs.set(job.id,{family,requestId,navigation});
      return jobSummary(job,family,navigation);
    });
    role.requests.set(requestId,{fingerprint,promise});
    return promise;
  }
  async job(role,id,method){
    this.assert(role);
    if(!role.jobs.has(id))throw fail('ROLE_JOB_UNAVAILABLE');
    const job=await this.call(role,method,{jobId:id});
    const {family,requestId,navigation}=role.jobs.get(id);
    if(family===RESIDENT_CARRY&&job.status!=='running')role.carryJobs.delete(requestId);
    return jobSummary(job,family,navigation);
  }
}

export function registerActorTools(server,registry,role){
  const add=(name,description,schema,fn)=>server.registerTool(name,{description,inputSchema:schema},async a=>{
    try{return {content:[{type:'text',text:JSON.stringify(await fn(a))}]};}
    catch(error){
      // Only policy errors are exposed, not world diagnostic IDs, paths or arbitrary exceptions.
      const raw=error?.code;
      const code=['STUDIO_BUSY','SCENE_BUSY','PROJECT_BUSY'].includes(raw)?'ROLE_BUSY'
        :raw==='STUDIO_RESULT_UNKNOWN'?'ROLE_RESULT_UNKNOWN'
        :/^(ROLE_[A-Z_]+|IDEMPOTENCY_CONFLICT)$/.test(raw??'')?raw:'ROLE_ACTION_FAILED';
      return {isError:true,content:[{type:'text',text:JSON.stringify({code})}]};
    }
  });
  add('scene_perception','Observe only your assigned actor. Returns current visible targets, sounds and your grant-local unconfirmed memory.',z.object({}).strict(),()=>registry.observe(role));
  add('scene_interact',role.navigationOnly?'Observe first and walk only your assigned resident (navigate or navigate_route). Poll your own job.':'Act only as your assigned actor: navigate, navigate_route (2–8 coordinate waypoints, freshly planned per leg), pickup a visible native object, place on a visible native support, sit at an explicitly role-enabled visible seat, or stand from your own current seat (selfActions). Pickup and place attempt their own approach; you do not need to navigate to the target coordinates first. Visibility does not guarantee reach or success. Observe before each new action; poll your own job before continuing.'+(canCarry(role)?' Pickup and place also work on visible admitted assets that advertise these actions; use their named support surfaces.':'')+(canArticulate(role)?' Invoke visible granted asset articulations using exactly target, name, partName and empty args.':'')+(canDevice(role)?' Invoke a visible available trusted device using target, name, and exactly its observed parameter schema (no partName).':''),z.object({requestId:z.uuid(),interaction:role.navigationOnly?navigationIntent:roleIntent(role)}).strict(),a=>registry.interact(role,a.requestId,a.interaction));
  add('scene_job','Read your own job status and verification. Failed navigation may report navigationFailureStage (planning, traversal or arrival) and a bounded reason. PARTIAL_PATH describes an incomplete planned path, not actual movement.',z.object({jobId}).strict(),a=>registry.job(role,a.jobId,'job'));
  add('scene_cancel','Cancel your own job.',z.object({jobId}).strict(),a=>registry.job(role,a.jobId,'cancel'));
}
