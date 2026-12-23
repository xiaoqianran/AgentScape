import {createFixedStepAction} from '../../modules/world/runtime/behavior/FixedStepAction.js';

const fail = (code, details = {}) => Object.assign(new Error(code), { code, details });
const finite = p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
const dist = (a,b) => Math.hypot(...a.map((v,i)=>v-b[i]));
const xz = (a,b) => Math.hypot(a[0]-b[0],a[2]-b[2]);
const round = point => point.map(v=>Math.round(v*10000)/10000);
const pointAtY = (p,y) => [p[0],y,p[2]];

// Owns only this actor's route for one project capability. Solver sweeps the
// ordinary capsule; rung/rig telemetry is not a simulation of grip or loading.
export function createLadderClimb({ world, actorId, ladderId, readPlacement, pose = null }) {
  const physics = world.physics;
  const current = () => physics.getPosition(actorId);
  let last=null,suspended=null,revision=0;
  const runner=createFixedStepAction({
    reserveMovement:(actor,owner)=>world.locomotion.reserveMovement(actor,owner),
    maxSeconds:26,maxTicks:1800,
    error:kind=>fail({cancelled:'LADDER_CANCELLED',disposed:'LADDER_DISPOSED',
      timeout:'LADDER_MOTION_TIMEOUT',movement:'LADDER_ACTOR_ALREADY_MOVING',
      recovery:'LADDER_RECOVERY_UNAVAILABLE'}[kind]??'LADDER_UNAVAILABLE'),
    onCancel:(job,error)=>stop(job,error)
  });
  const read = () => structuredClone({
    revision, state:runner.active?.recovering ? 'recovering' : runner.active ? 'climbing' : suspended ? (runner.retained?'needs-recovery':'needs-reset') : runner.retained ? 'needs-reset' : 'idle',
    position:current(), rungCount:runner.active?.rungs.length ?? last?.rungs.length ?? 0, last
  });

  function placement() {
    const p = readPlacement();
    if (!p || ![p.bottom,p.top,p.exit,p.facing].every(finite) || !Array.isArray(p.rungs)
        || p.rungs.length < 2 || p.rungs.some((r,i)=>!r.id || !finite(r.center) ||
          (i>0 && r.center[1]<=p.rungs[i-1].center[1]))) return null;
    const facingLength = Math.hypot(p.facing[0],p.facing[2]);
    if (facingLength < .9 || p.top[1]-p.bottom[1] < 1 || xz(p.top,p.exit) < .35) return null;
    const facing = [p.facing[0]/facingLength,0,p.facing[2]/facingLength];
    return structuredClone({...p,facing,right:[facing[2],0,-facing[0]]});
  }

  function sameDock(a,b) {
    return Boolean(b && a.revision===b.revision && dist(a.bottom,b.bottom)<.025
      && dist(a.top,b.top)<.025 && dist(a.facing,b.facing)<.04
      && a.rungs.length===b.rungs.length && a.rungs.every((r,i)=>
        r.id===b.rungs[i].id && dist(r.center,b.rungs[i].center)<.03));
  }

  function groundAt(p) {
    const hit = physics.raycast(pointAtY(p,p[1]+.12),pointAtY(p,p[1]-.17),{excludeId:actorId});
    return hit?.environment===true && Math.abs(hit.point[1]-p[1])<.055 ? hit : null;
  }

  const frontOf = (p,rung) => rung.center.map((v,i)=>v - .47*p.facing[i]);
  function rungAt(p, rung) {
    // Probe into the actual named ladder collider from the actor's climb side.
    const target = rung.center.map((v,i)=>v + .055*p.facing[i]);
    const from = pointAtY(frontOf(p,rung),rung.center[1]-.013);
    target[1]-=.013;
    const hit=physics.raycast(from,target,{excludeId:actorId});
    return hit?.id===ladderId && dist(hit.point,rung.center)<.14 ? hit : null;
  }

  const phase = (p,point) => Math.max(0,Math.min(1,(point[1]-p.bottom[1])/(p.top[1]-p.bottom[1])));
  function available() {
    const p=placement(), point=current();
    return Boolean(!runner.disposed && !runner.active && !runner.retained && !suspended && !world.locomotion.isBusy(actorId) && p && finite(point)
      && Math.abs(point[1]-p.bottom[1])<.14 && xz(point,p.approach??p.bottom)<.25 && groundAt(point));
  }

  const sameActor=job=>world.store?.has(actorId)&&world.store.get(actorId)===job.actorRecord;
  function stop(job,err) {
    if(runner.active!==job)return;
    // The owned-navigation promise may resolve after replacement, between
    // simulation steps. Never read or report the new same-ID actor as old work.
    if(!sameActor(job)){runner.finish(job,{error:fail('LADDER_ACTOR_MISSING')});return;}
    if(job.exiting)world.locomotion.cancelOwned(actorId,job.owner,'LADDER_CLIMB_STOPPED');
    if(err)physics.cancelCharacterMovement?.(actorId);
    const point=current();
    const grounded=finite(point)&&Boolean(groundAt(point));
    if (err) {
      suspended=!grounded && finite(point)?{placement:job.p,point:round(point),
        steps:job.recovering?job.steps.slice(job.index):job.trace.slice().reverse().map(point=>({point,mode:'recover-trace'}))}:null;
      last={ok:false,code:err.code,position:finite(point)?round(point):null,grounded,rungs:job.rungs,
        needsRecovery:Boolean(suspended),walkOut:false};
      if(!suspended)pose?.end();
      runner.finish(job,{error:err,retain:Boolean(suspended)});
    }else{
      suspended=null;
      last={ok:true,recovered:job.recovering,rungs:job.rungs,position:round(point),grounded,
        walkOut:job.exiting===true,trajectory:job.trace,maxStep:job.maxStep,elapsedSimulationSeconds:job.elapsed,
        ...(job.topSupport?{landing:job.topSupport}:{}),pose:job.poseEvidence,graspVerified:false};
      pose?.end();
      revision+=1;
      runner.finish(job,{value:structuredClone(last)});
    }
  }

  function run(p,steps,{signal,recovering=false}={}) {
    if (runner.disposed || runner.active || signal?.aborted) throw fail(signal?.aborted?'LADDER_CANCELLED':'LADDER_UNAVAILABLE');
    const start=current();
    return runner.begin(actorId,{p,steps,actorRecord:world.store.get(actorId),index:0,rungs:[],trace:[round(start)],elapsed:0,stall:0,
      previous:start,maxStep:0,exiting:false,poseStarted:recovering,poseEvidence:null,rungPose:null},{signal,recovering});
  }

  function climb({signal}={}) {
    if (!available()) throw fail('LADDER_NOT_DOCKED_OR_ACTOR_NOT_AT_APPROACH');
    const p=placement();
    if (!p.rungs.every(r=>rungAt(p,r))) throw fail('LADDER_RUNG_COLLIDER_MISSING');
    const floatHeight=p.top[1]+.14, first=frontOf(p,p.rungs[0]), lastRung=frontOf(p,p.rungs.at(-1));
    return run(p,[{point:pointAtY(first,p.bottom[1]),mode:'mount'},
      ...p.rungs.map((r,i)=>({point:frontOf(p,r),mode:'rung',rung:i})),
      {point:pointAtY(lastRung,floatHeight),mode:'clear-edge'},
      {point:pointAtY(p.top,floatHeight),mode:'cross-edge'},
      {point:p.top,mode:'land'}],{signal});
  }

  function recover({signal}={}) {
    if (!suspended || !runner.retained || runner.active || world.locomotion.isBusy(actorId)) throw fail('LADDER_RECOVERY_UNAVAILABLE');
    const p=suspended.placement, point=current();
    if (!finite(point)) throw fail('LADDER_ACTOR_MISSING');
    // Return through previously swept points; do not cut across a leaning ladder.
    // A newly introduced obstacle can still prevent recovery and is reported.
    return run(p,suspended.steps,{signal,recovering:true});
  }

  function exitLanding(job) {
    const support=groundAt(current());
    if(!support || Math.abs(support.point[1]-job.p.top[1])>.065) return stop(job,fail('LADDER_LANDING_NOT_SUPPORTED'));
    job.topSupport={point:round(support.point),evidence:'solver-ground-ray'};
    job.exiting=true;
    pose?.end();
    world.locomotion.navigate(actorId,job.p.exit,{speed:1.05,timeout:8,owner:job.owner}).then(result=>{
      if(runner.active!==job)return;
      if(!sameActor(job)){runner.finish(job,{error:fail('LADDER_ACTOR_MISSING')});return;}
      const point=current();
      if (result.status!=='arrived' || !finite(point) || !groundAt(point)
          || Math.abs(point[1]-job.p.top[1])>.11 || xz(point,job.p.top)<.35 || !sameDock(job.p,placement()))
        return stop(job,fail('LADDER_WALK_OUT_FAILED',{result}));
      job.trace.push(round(point));
      stop(job);
    },()=>{if(runner.active===job)stop(job,fail('LADDER_WALK_OUT_FAILED'));});
  }

  function update(dt,tick) {
    runner.step(dt,tick,job=>{
      const p=job.p, point=current();
      if (!finite(point)) return stop(job,fail('LADDER_ACTOR_MISSING'));
      if (job.signal?.aborted) return stop(job,fail('LADDER_CANCELLED'));
      if (!job.recovering && !sameDock(p,placement())) return stop(job,fail('LADDER_MOVED_DURING_CLIMB'));
      if (job.exiting) return;
      if (world.locomotion.isBusy(actorId)) return stop(job,fail('LADDER_ACTOR_ALREADY_MOVING'));
      const deltaTime=Math.min(.05,dt);
      job.elapsed+=deltaTime;
      if(job.elapsed>18) return stop(job,fail('LADDER_MOTION_TIMEOUT'));
      const step=job.steps[job.index];
      const actualStep=dist(job.previous,point);
      job.maxStep=Math.max(job.maxStep,actualStep);
      if(actualStep>.14) return stop(job,fail('LADDER_NON_CONTINUOUS_MOTION'));
      if(dist(job.trace.at(-1),point)>.055)job.trace.push(round(point));
      job.previous=point;
      if(job.poseStarted && pose) {
        try {
          const evidence=pose.update({rungs:p.rungs,forward:p.facing,right:p.right,phase:phase(p,point),dt:deltaTime,
            position:round(point),rungIndex:step.rung??null});
          if(step.mode==='rung'&&evidence){
            const summary=job.poseEvidence??={alignedTicks:0,maxHands:0,maxFeet:0,sample:null};
            const hands=evidence.plantedHands??0, feet=evidence.plantedFeet??0;
            if(hands&&feet)summary.alignedTicks+=1;
            if(hands+feet>(summary.sample?.plantedHands??0)+(summary.sample?.plantedFeet??0))summary.sample=evidence;
            summary.maxHands=Math.max(summary.maxHands,hands);summary.maxFeet=Math.max(summary.maxFeet,feet);
            if(!job.rungPose || hands+feet>job.rungPose.plantedHands+job.rungPose.plantedFeet)job.rungPose=evidence;
          }
        } catch(error) { return stop(job,fail(error.code??'LADDER_POSE_FAILED')); }
      }
      const span=dist(point,step.point);
      if (span<.046) {
        if (step.mode==='mount') { job.poseStarted=pose ? pose.begin()!==false : true; }
        if (step.mode==='rung') {
          const rung=p.rungs[step.rung], hit=rungAt(p,rung);
          if(!hit)return stop(job,fail('LADDER_RUNG_COLLIDER_MISSING',{rungId:rung.id}));
          job.rungs.push({id:rung.id,point:round(rung.center),actorPoint:round(point),colliderPoint:round(hit.point),pose:job.rungPose});
          job.rungPose=null;
        }
        job.index+=1; job.stall=0;
        if(job.index===job.steps.length) {
          if(job.recovering) {
            if(!groundAt(point)) return stop(job,fail('LADDER_RECOVERY_NOT_GROUNDED'));
            return stop(job);
          }
          return exitLanding(job);
        }
        return;
      }
      const speed=step.mode==='mount'?.95:.86;
      const scale=Math.min(span,speed*deltaTime)/span;
      if(!job.poseStarted && step.mode==='mount') physics.faceCharacter(actorId,p.facing);
      const result=physics.moveCharacter(actorId,step.point.map((v,i)=>(v-point[i])*scale));
      if (!result.success) return stop(job,fail(result.code??'LADDER_SWEEP_FAILED'));
      const next=point.map((v,i)=>v+result.movement[i]);
      const progress=span-dist(next,step.point);
      job.stall=progress<speed*deltaTime*.12?job.stall+deltaTime:0;
      if(job.stall>.65)return stop(job,fail('LADDER_PATH_BLOCKED',{stage:step.mode,collisions:result.collisions}));
    });
  }

  return {available, climb, recover, update, read, dispose(){
    if(runner.disposed)return;
    runner.dispose();
    pose?.end();
  }};
}
