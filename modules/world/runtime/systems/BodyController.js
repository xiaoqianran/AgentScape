import { rotateVector } from '../ObjectTransform.js';

// Positions are metres, loads kilograms. No renderer, timer or second simulation loop.
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const offset=(a,b,k=1)=>a.map((v,i)=>v+k*b[i]);
const clamp=(x,n)=>Math.max(-n,Math.min(n,x));
const gripReach=1.05;
const gripInterval=.1;
const landingTolerance=.09;
const gripOrigin=([x,y,z])=>[x,y+.95,z];
function loadSupport(physics,id,supportId,actors){
  for(const c of physics.articulationContacts(id,'$root')){
    if(!c.external||c.activeContactCount<=0||!Number.isFinite(c.minDistance)||c.minDistance<-.03||
      !['object','environment'].includes(c.target.kind)||actors.includes(c.target.objectId)||
      (supportId!==undefined&&(c.target.objectId!==supportId||c.target.partName!=='$root'))||!c.normal)continue;
    // Jolt shape queries report a penetration axis, not a unit normal.
    const normalY=c.normal[1]/Math.hypot(...c.normal);
    if(normalY<-.7)return {target:c.target,evidenceKind:c.evidenceKind,normalY,
      activeContactCount:c.activeContactCount,impulseAvailable:c.impulseAvailable};
  }
  return null;
}
export function capacity(store,id){
  const kg=store?.has?.(id)&&store.get(id).manifest?.body?.maxCarryMass;
  return Number.isFinite(kg)&&kg>0?kg:25;
}
export function loadRatio(store,actor,id){
  const mass=store?.has?.(id)&&store.get(id).manifest?.physics?.mass;
  return Number.isFinite(mass)&&mass>0?mass/capacity(store,actor):0;
}

// Short straight transfers. Navigation to opposite sides belongs to the existing planner.
export class BodyController {
  constructor(host){this.host=host;this.jobs=new Map();}
  carry({actorId,partnerId,targetId,dx,dz,supportId,signal}){
    const {physics:p,store,agentCoordinator:agents,locomotion}=this.host;
    const ids=partnerId?[actorId,partnerId]:[actorId];
    const blocked=reason=>({status:'failed',reason,targetId,verified:false,physicsVerified:false,graspVerified:false,supportVerified:false});
    const length=Math.hypot(dx,dz);
    if(![dx,dz].every(Number.isFinite)||length<.05||length>4||new Set([...ids,targetId]).size!==ids.length+1)
      return blocked('INVALID_TRANSFER');
    if(signal?.aborted)return blocked('CANCELLED');
    if(ids.some(id=>!agents?.isAgent(id)||!p.getPosition(id)||locomotion?.isBusy(id)||this.host.heldByAgent(id)))
      return blocked('ACTOR_UNAVAILABLE');
    if(!store.has(targetId)||this.host.isHeld(targetId)||this.jobs.has(targetId))return blocked('TARGET_UNAVAILABLE');
    const target=p.entries.get(targetId),body=p.manipulationBody(targetId),box=p.manipulationBounds(targetId);
    const support=supportId===undefined?null:p.entries.get(supportId);
    if(supportId!==undefined&&(!support||ids.includes(supportId)||targetId===supportId||p.manipulationBody(supportId).body!=='fixed'))
      return blocked('INVALID_SUPPORT');
    if(!box||body.body!=='dynamic'||!Number.isFinite(body.mass)||body.mass<=0||body.lockTranslation.some(Boolean)
      ||p.entries.get(targetId).parts.size)return blocked('UNSUPPORTED_LOAD');
    if(ids.some(id=>capacity(store,id)<body.mass/ids.length))return blocked('OVERLOAD');
    const feet=ids.map(id=>p.getPosition(id)),start=p.getPosition(targetId),rotation=p.getRotation(targetId);
    const hits=feet.map((pos,i)=>p.raycast(gripOrigin(pos),box.center,{excludeId:ids[i]}));
    if(!start||!rotation||hits.some(hit=>hit?.id!==targetId||hit.distance>gripReach||hit.distance<=1e-4))
      return blocked('OUT_OF_REACH');
    const grips=hits.map(hit=>hit.point);
    const inverse=rotation.map((v,i)=>i===3?v:-v);
    const gripAnchors=hits.map(hit=>({point:rotateVector(offset(hit.point,start,-1),inverse),collider:hit.provenance?.colliderIndex}));
    const arms=grips.map(g=>offset(g,box.center,-1));
    if(partnerId&&arms[0][0]*arms[1][0]+arms[0][2]*arms[1][2]>=0)return blocked('OPPOSITE_GRIPS_REQUIRED');
    const lease=agents.reserveTarget(actorId,targetId,'carry',partnerId);
    if(!lease.acquired)return blocked(lease.reason);
    const movement=locomotion?.reserveMovement?ids.map(a=>locomotion.reserveMovement(a,lease)):[];
    if(movement.some(release=>!release)){
      for(const release of movement)release?.();
      lease.release();
      return blocked('ACTOR_BUSY');
    }
    return new Promise(resolve=>{
      const job={ids,targetId,target,supportId,support,feet,start,grips,gripAnchors,lease,movement,length,mass:body.mass,delta:[dx,0,dz],
        time:0,progress:0,phase:'lift',stable:0,resolve,signal,nextGrip:gripInterval,gripSamples:1,maxGripReach:Math.max(...hits.map(hit=>hit.distance))};
      this.jobs.set(targetId,job);
      job.abort=()=>this.finish(job,'CANCELLED');
      signal?.addEventListener('abort',job.abort,{once:true});
    });
  }
  finish(job,reason){
    if(!this.jobs.delete(job.targetId))return;
    job.signal?.removeEventListener('abort',job.abort);
    for(const release of job.movement)release();
    job.lease.release();
    job.resolve({status:reason?'failed':'completed',reason,verified:!reason,physicsVerified:!reason,graspVerified:false,targetId:job.targetId,
      phase:job.phase,actors:job.ids,mass:job.mass,grips:job.grips,position:this.host.physics.getPosition(job.targetId),
      settled:job.settled===true,supportVerified:Boolean(job.supportContact),...(job.supportId===undefined?{}:{supportId:job.supportId}),
      ...(job.supportContact?{supportContact:job.supportContact,evidenceKind:job.supportContact.evidenceKind}:{}),
      gripEvidence:{kind:'sampled-collider-reach',samples:job.gripSamples,maxReach:job.maxGripReach}});
  }
  cancel(reason,id){
    for(const job of this.jobs.values())if(id==null||job.ids.includes(id)||job.targetId===id)this.finish(job,reason);
  }
  update(dt){
    for(const j of this.jobs.values()){
      try{this.step(j,dt);}catch(error){this.finish(j,error.code||'PHYSICS_ERROR');}
    }
  }
  verifyGrips(job,position){
    const p=this.host.physics,rotation=p.getRotation(job.targetId);
    if(!rotation)return 'GRIP_LOST';
    for(const [i,actorId] of job.ids.entries()){
      const feet=p.getPosition(actorId),anchor=job.gripAnchors[i];
      if(!feet)return 'GRIP_LOST';
      const from=gripOrigin(feet),point=offset(position,rotateVector(anchor.point,rotation));
      const delta=offset(point,from,-1),length=Math.hypot(...delta);
      if(length>gripReach||length<=1e-4)return 'GRIP_OUT_OF_REACH';
      // Extend slightly past the surface; a hit somewhere else on this object is not this grip.
      const hit=p.raycast(from,offset(point,delta,.025/length),{excludeId:actorId});
      if(hit?.id!==job.targetId||hit.provenance?.colliderIndex!==anchor.collider||distance(hit.point,point)>.07)
        return 'GRIP_OCCLUDED';
      job.maxGripReach=Math.max(job.maxGripReach,length);
    }
    job.gripSamples++;
    job.nextGrip=job.time+gripInterval;
    return null;
  }
  step(j,dt){
    const {physics:p,locomotion}=this.host,{ids,targetId:id,start,delta,feet,mass}=j;
    const fail=reason=>this.finish(j,reason);
    if(!j.lease.isCurrent()||j.movement.some(m=>!m.isCurrent())||ids.some(a=>locomotion?.isBusy(a)))return fail('CONTACT_LOST');
    if((j.time+=dt)>8+j.length*3)return fail('TIMEOUT');
    const pos=p.getPosition(id),motion=p.getMotion(id);
    if(!pos||!motion||p.entries.get(id)!==j.target||p.manipulationBody(id).body!=='dynamic')return fail('LOAD_LOST');
    if(j.support&&p.entries.get(j.supportId)!==j.support)return fail('SUPPORT_LOST');
    const goal=offset(start,delta);
    if(j.phase==='settle'){
      const error=Math.hypot(pos[0]-goal[0],pos[2]-goal[2]);
      j.stable=error<.035&&motion.linearSpeed<.035&&motion.angularSpeed<.08?j.stable+dt:0;
      if(j.stable>.3){
        j.settled=true;
        if(j.support&&p.manipulationBody(j.supportId).body!=='fixed')return fail('SUPPORT_LOST');
        if(Math.abs(pos[1]-goal[1])>=landingTolerance)return fail('PLACEMENT_FAILED');
        j.supportContact=loadSupport(p,id,j.supportId,ids);
        if(j.support&&!j.supportContact)return fail('SUPPORT_NOT_REACHED');
        return this.finish(j,null);
      }
      // Keep horizontal control until load settles on the floor; gravity is no longer compensated.
      if(error>.035){
        const impulse=[0,0,2].map((_,i)=>i===1?0:mass*dt*clamp(144*(goal[i]-pos[i])-24*motion.linearVelocity[i],10));
        if(!p.applyImpulse(id,impulse))return fail('IMPULSE_UNAVAILABLE');
      }
      return;
    }
    const current=offset(start,delta,j.progress);
    if(distance(pos,current)>.46)return fail('GRIP_LOST');
    if(j.time>=j.nextGrip){const reason=this.verifyGrips(j,pos);if(reason)return fail(reason);}
    if(j.phase==='lift'&&pos[1]>start[1]+.13)j.phase='move';
    if(j.phase==='move'){
      const next=Math.min(1,j.progress+.48*dt/j.length);
      const actors=ids.map(a=>p.getPosition(a));
      if(actors.some((v,i)=>!v||distance(v,offset(feet[i],delta,j.progress))>.12))return fail('PARTNER_BLOCKED');
      const step=delta.map(x=>x*(next-j.progress));
      if(!p.checkBodyMotion(id,offset(pos,step)).clear)return fail('BLOCKED');
      for(const [i,a] of ids.entries()){
        const aim=offset(feet[i],delta,next);
        const r=p.moveCharacter(a,[clamp(aim[0]-actors[i][0],dt),-.003,clamp(aim[2]-actors[i][2],dt)]);
        if(!r.success||Math.hypot(actors[i][0]+r.movement[0]-aim[0],actors[i][2]+r.movement[2]-aim[2])>.025){
          for(const other of ids)p.cancelCharacterMovement(other);
          return fail('PARTNER_BLOCKED');
        }
      }
      j.progress=next;
      if(next===1&&Math.hypot(pos[0]-goal[0],pos[2]-goal[2])<.035)j.phase='lower';
    }
    if(j.phase==='lower'&&pos[1]<start[1]+(j.support?landingTolerance:.06)){
      const reason=this.verifyGrips(j,pos);if(reason)return fail(reason);
      j.phase='settle';return;
    }
    // Bounded spring-damper impulse, gravity compensated. One shared dynamic body.
    const target=offset(start,delta,j.progress);
    target[1]+=j.phase==='lower'?-.025:.18;
    const impulse=target.map((v,i)=>mass*dt*(clamp(144*(v-pos[i])-24*motion.linearVelocity[i],10)+(i===1?9.81:0)));
    // Equal and opposite lever arms keep a symmetric load level.
    if(ids.length===1){
      if(!p.applyImpulse(id,impulse))return fail('IMPULSE_UNAVAILABLE');
    }else{
      const span=offset(j.grips[0],j.grips[1],-1);
      for(const k of [-.5,.5]){
        if(!p.applyImpulse(id,impulse.map(v=>v/2),{point:offset(pos,span,k)}))return fail('IMPULSE_UNAVAILABLE');
      }
    }
  }
}
