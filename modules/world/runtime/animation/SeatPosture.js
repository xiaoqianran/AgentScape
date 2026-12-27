import { solveTwoBoneIk } from './TwoBoneIk.js';
import { createFixedStepAction } from '../behavior/FixedStepAction.js';

// A bounded kinematic posture. The navigation capsule stays at the approach
// stance; the independently queried skeletal probes cover the seated pose.
// One reservation per physical seat (no multi-occupant bench slots yet).
const reservations = new WeakMap();

// A former grant or an arbitrary project callback cannot advertise another actor's seat.
export function actorOwnsSeat(world, seatId, actorId) {
  const seat=world.physics?.entries?.get(seatId),claim=seat&&reservations.get(world)?.get(seat);
  return Boolean(claim&&claim.actorId===actorId&&claim.lease.isCurrent?.()&&claim.seated());
}
const fail = (code, details) => Object.assign(new Error(code), { code, details });
const nameKey = name => name.toLowerCase().replace(/[^a-z]/g, '');
const ROUND = x => Math.round(x * 1000) / 1000;

export function createPosture({ THREE, world, actorId, benchId, seat, signal: lifetime, rigProfile = {} }) {
  const physics = world.physics;
  const { anchor, localPosition, localRotation = [0,0,0,1],
    floorOffset = .29, standingOffset = .56, width, depth } = seat;
  if (!anchor && (!Array.isArray(localPosition) || localPosition.length!==3 || !localPosition.every(Number.isFinite)
      || !Array.isArray(localRotation) || localRotation.length!==4 || !localRotation.every(Number.isFinite)
      || Math.abs(Math.hypot(...localRotation)-1)>.001
      || ![width,depth].every(v=>Number.isFinite(v)&&v>0)))
    throw fail('LOFT_SEAT_SLOT_INVALID');
  if (![floorOffset,standingOffset].every(v=>Number.isFinite(v)&&v>0))
    throw fail('LOFT_SEAT_SLOT_INVALID');
  const actorRecord=world.store.get(actorId);
  const scale=actorRecord?.object?.scale?.x ?? 1;
  if (!Number.isFinite(scale)||scale<=0) throw fail('LOFT_SEAT_RIG_UNAVAILABLE');
  let seats=reservations.get(world);
  if (!seats) reservations.set(world,seats=new Map());
  let lease=null, movementOwner=null, seatIdentity=null, initialSeat=null;
  const identity=()=>physics.entries.get(benchId);
  const actorCurrent=()=>world.store.has(actorId)&&world.store.get(actorId)===actorRecord;
  const currentLease=()=>actorCurrent()&&lease?.isCurrent?.()===true;
  function releaseReservation() {
    if (seatIdentity&&seats.get(seatIdentity)?.lease===lease) seats.delete(seatIdentity);
    if (state==='approaching'&&currentLease()) world.locomotion.cancel(actorId,'SEAT_APPROACH_CANCELLED');
    lease?.(); lease=null; movementOwner=null;seatIdentity=null; initialSeat=null;
  }
  function claim() {
    seatIdentity=identity();
    if (!seatIdentity) throw fail('LOFT_SEAT_SUPPORT_MISSING');
    const occupied=seats.get(seatIdentity);
    if (occupied?.lease.isCurrent?.()) throw fail('LOFT_SEAT_OCCUPIED');
    movementOwner=Symbol('seat-posture');
    lease=world.locomotion.reserveMovement(actorId,movementOwner);
    if (!lease) throw fail('LOFT_POSTURE_BUSY');
    seats.set(seatIdentity,{actorId,lease,seated:()=>state==='seated'});
    initialSeat={point:seatPoint(),rotation:quaternion()};
  }
  function physicalSlot() {
    const pose=physics.anchorPose(benchId,{translation:localPosition,rotation:localRotation});
    if (!pose) throw fail('LOFT_SEAT_SUPPORT_MISSING');
    return pose;
  }
  const tmp = () => new THREE.Vector3();
  const point = node => node.getWorldPosition(tmp());
  const round = value => value?.map(ROUND) ?? null;
  const quaternion = () => anchor ? anchor.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion(...physicalSlot().rotation);
  const seatPoint = () => anchor ? point(anchor) : new THREE.Vector3(...physicalSlot().position);
  const actorPosition = () => actorCurrent()?physics.getPosition(actorId)??null:null;
  let state = 'standing', rig = null, seatedAt = null, reachPose = null, disposed = false;
  // The real lease spans both transitions AND the stable seated state.
  // FixedStepAction manages each finite transition without releasing that lease.
  const runner=createFixedStepAction({
    reserveMovement:()=>Object.assign(()=>{}, {isCurrent:currentLease}),
    maxTicks:180,maxSeconds:3,
    error:()=>fail('LOFT_POSTURE_CANCELLED'),
    onCancel:job=>recover(job.kind)
  });

  function approachPosition() {
    return seatPoint().add(new THREE.Vector3(0, -floorOffset, -standingOffset).applyQuaternion(quaternion())).toArray();
  }

  function seatHit() {
    const center = seatPoint();
    return physics.raycast(center.clone().add(new THREE.Vector3(0,.20,0)).toArray(),
      center.clone().add(new THREE.Vector3(0,-.04,0)).toArray(), { excludeId:actorId });
  }

  function checkSeat() {
    const kg=actorRecord.manifest?.body?.mass??65;
    if(seat.maxLoad!=null&&(!Number.isFinite(seat.maxLoad)||!Number.isFinite(kg)||kg<=0||kg>seat.maxLoad))
      throw fail('LOFT_SEAT_OVERLOAD');
    if (!actorCurrent() || actorRecord.object.scale.toArray().some(v=>Math.abs(v-scale)>.001) || (seatIdentity && identity()!==seatIdentity))
      throw fail('LOFT_SEAT_SUPPORT_MISSING');
    if (initialSeat && (initialSeat.point.distanceTo(seatPoint())>.015 ||
        initialSeat.rotation.angleTo(quaternion())>.025)) throw fail('LOFT_SEAT_MOVED');
    const up=new THREE.Vector3(0,1,0).applyQuaternion(quaternion());
    if (up.y<.98) throw fail('LOFT_SEAT_SLOT_INVALID');
    if (width!=null && width<.28*scale || depth!=null && depth<.18*scale)
      throw fail('LOFT_SEAT_SLOT_TOO_SMALL');
    const hit = seatHit();
    if (!hit || hit.id !== benchId || Math.abs(hit.point[1]-seatPoint().y) > .035)
      throw fail('LOFT_SEAT_SUPPORT_MISSING');
    // Footprint probes reject a narrow post or rail masquerading as a seat.
    if (!anchor) for (const [x,z] of [[-.12*scale,0],[.12*scale,0],[0,-.07*scale],[0,.07*scale]]) {
      const p=seatPoint().add(new THREE.Vector3(x,0,z).applyQuaternion(quaternion()));
      const side=physics.raycast([p.x,p.y+.10,p.z],[p.x,p.y-.04,p.z],{excludeId:actorId});
      if (side?.id!==benchId||Math.abs(side.point[1]-p.y)>.035)
        throw fail('LOFT_SEAT_SUPPORT_MISSING');
    }
    return hit;
  }

  function expectStance() {
    const current = actorPosition(), desired = approachPosition();
    if (!current || Math.abs(current[1]-desired[1]) > .12
      || Math.hypot(current[0]-desired[0], current[2]-desired[2]) > .21)
      throw fail('LOFT_SEAT_REQUIRES_PHYSICAL_APPROACH', { actorPosition:current, approach:desired });
    // The normal navigation arrival tolerance can stop before the authored point.
    // Accept that bounded stance only when the actual upright body fits there.
    const stance=current.map((n,i)=>i===1?n+.035:n);
    if (!physics.checkBodyPose(actorId,stance)?.clear) throw fail('LOFT_SEAT_STANCE_BLOCKED');
    return current;
  }

  function armature() {
    const actor = actorRecord.object;
    const clips = actor?.animations ?? [];
    const root = actor?.getObjectByName(rigProfile.root ?? 'AgentScapeRobotRoot');
    const aliases = {};
    actor?.traverse(node => { if (node.isBone || /^Middle2[LR]_end$/.test(node.name)) aliases[nameKey(node.name)] ??= node; });
    for (const [semantic,bone] of Object.entries(rigProfile.bones??{})) aliases[semantic]=actor?.getObjectByName(bone);
    if (!root || !['hips','abdomen','neck','head','upperlegl','upperlegr','lowerlegl','lowerlegr','footl','footr'].every(k=>aliases[k])
      || !clips.some(c => c.name === 'Sitting') || !clips.some(c => c.name === 'Standing'))
      throw fail('LOFT_SEAT_RIG_UNAVAILABLE');
    world.animations.drop(actorId);
    // Prevent the idle/walk mixer from writing these same bones while seated.
    actor.animations = [];
    const mixer = new THREE.AnimationMixer(actor);
    return { actor, root, original:root.position.clone(), clips, aliases, mixer, action:null, offset:tmp() };
  }

  function selectClip(name) {
    if (rig.action) rig.action.stop();
    const clip = rig.clips.find(c => c.name === name);
    const action = rig.mixer.clipAction(clip).reset().setLoop(THREE.LoopOnce,1);
    action.clampWhenFinished = true;
    action.paused = true;
    action.play();
    rig.action = action;
  }

  function frame(fraction, shift) {
    rig.root.position.copy(rig.original).addScaledVector(rig.offset, shift);
    rig.action.time = rig.action.getClip().duration * Math.min(fraction, .999999);
    rig.mixer.update(0);
    rig.actor.updateMatrixWorld(true);
  }

  function verifyClearance() {
    // Bounded proxy for this particular avatar, not full joint-body simulation.
    const bones = ['hips','abdomen','neck','head','upperlegl','upperlegr'];
    const position = bones.map(key => point(rig.aliases[key]).toArray());
    for (const [index, p] of position.entries()) {
      // The small pelvis probe stays above the intentional seat contact; the ray and hip gap check support separately.
      const radius = [.015,.069,.065,.085,.025,.025][index] ?? .035;
      const result = physics.checkManifestPose({physics:{colliders:[{shape:'capsule',halfHeight:.005,radius:radius*scale}]}},
        p, { excludeIds:[actorId] });
      if (!result.checked || !result.clear) throw fail('LOFT_SEAT_BODY_CLEARANCE_BLOCKED', {...result, probe:bones[index], point:round(p)});
    }
  }

  function supportEvidence() {
    if (!rig || !seatedAt || !currentLease()) return null;
    const present = actorPosition();
    if (!present || Math.hypot(...present.map((n,i)=>n-seatedAt[i])) > .14) return null;
    let hit;
    try { hit=checkSeat();verifyClearance(); } catch { return null; }
    const pelvis = point(rig.aliases.hips);
    const floor = hit.point[1]-floorOffset;
    const foot = ['footl','footr'].map(key=>point(rig.aliases[key]));
    const support = foot.map(p => physics.raycast([p.x,p.y+.09*scale,p.z],[p.x,p.y-.10*scale,p.z], {excludeId:actorId}));
    const legAngle = ['upperlegl','upperlegr'].map((key,i)=>{
      const upper=rig.aliases[key], lower=rig.aliases[i ? 'lowerlegr' : 'lowerlegl'];
      return upper && lower ? ROUND(Math.abs(point(upper).sub(point(lower)).normalize().y)) : null;
    });
    const pelvisSupported = Math.hypot(pelvis.x-hit.point[0],pelvis.z-hit.point[2]) < .11*scale
      && pelvis.y-hit.point[1] >= -.02*scale && pelvis.y-hit.point[1] < .11*scale;
    const feetOnFloor = support.every(item => item && item.id!==benchId && Math.abs(item.point[1]-floor)<.08);
    const legsBent = legAngle.every(value => value!==null && value<.55);
    return {
      supported: pelvisSupported && feetOnFloor && legsBent,
      loadKg:actorRecord.manifest?.body?.mass??65,
      pelvis:round(pelvis.toArray()),
      feet:foot.map(p=>round(p.toArray())),
      seatHit:{id:hit.id,point:round(hit.point)},
      floorHits:support.map(item=>item ? {id:item.id,point:round(item.point)} : null),
      legsBent,
      bodyProxy:'skeletal-probes',
      locomotionBody:'upright-kinematic',
      loadBearingVerified:false, physicsContact:false,
    };
  }

  function read() {
    return { posture:state, actorPosition:round(actorPosition()), seatId:state==='seated'?benchId:null,
      evidence:state==='seated'?supportEvidence():null };
  }

  function release() {
    releaseReach();
    if (!rig) { releaseReservation(); return; }
    rig.mixer.stopAllAction();
    rig.mixer.uncacheRoot(rig.actor);
    rig.root.position.copy(rig.original);
    rig.actor.animations=rig.clips;
    rig.actor.updateMatrixWorld(true);
    rig=null;
    seatedAt=null;
    releaseReservation();
  }

  function clearStanding() {
    if (!actorCurrent()) return false;
    const pos=actorPosition();
    return !!pos && physics.checkBodyPose(actorId,[pos[0],pos[1]+.035,pos[2]])?.clear;
  }

  function recover(kind) {
    if (!currentLease()) {state='standing';release();return;}
    // Restore the last stable seated pose only if it remains clear and supported.
    if (kind==='standing-up' && rig && !disposed) {
      try {
        selectClip('Sitting');frame(1,1);verifyClearance();
        if (supportEvidence()?.supported) {state='seated';return;}
      } catch { /* no longer safe to sit */ }
    }
    if (clearStanding()) {state='standing';release();}
    else state='needs-recovery'; // retain exclusive reservation, no success receipt
  }

  function start(kind, signal) {
    state=kind;
    return runner.begin(actorId,{kind},{signal});
  }

  async function sit({signal,approach=false}={}) {
    if (disposed || lifetime?.aborted || signal?.aborted) throw fail('LOFT_POSTURE_CANCELLED');
    if (state!=='standing') throw fail('LOFT_POSTURE_BUSY');
    if (!actorCurrent()) throw fail('LOFT_POSTURE_CANCELLED');
    if (seats.get(identity())?.lease.isCurrent?.()) throw fail('LOFT_SEAT_OCCUPIED');
    // An explicitly requested approach uses the same reservation through walking and sitting.
    let position=approach&&!anchor?actorPosition():expectStance();
    if(!position||approach&&Math.hypot(...position.map((v,i)=>v-approachPosition()[i]))>8)throw fail('LOFT_SEAT_REQUIRES_PHYSICAL_APPROACH');
    checkSeat();
    try {
      claim();
      const goal=approachPosition();
      // Normal navigation intentionally stops within about 18 cm. The
      // seated hip offset has a stricter reach constraint. Walk the final
      // short segment through the same collision/nav solver under our lease.
      if (!anchor && Math.hypot(position[0]-goal[0],position[2]-goal[2])>.045) {
        state='approaching';
        const cancel=()=>{if(currentLease())world.locomotion.cancel(actorId,'SEAT_APPROACH_CANCELLED');};
        signal?.addEventListener('abort',cancel,{once:true});
        lifetime?.addEventListener('abort',cancel,{once:true});
        try {
          const result=await world.locomotion.navigate(actorId,goal,{owner:movementOwner,speed:.7,stop:.025,timeout:6});
          if (disposed||lifetime?.aborted||signal?.aborted||!currentLease()) throw fail('LOFT_POSTURE_CANCELLED');
          position=expectStance();
          if(result.status!=='arrived'||Math.hypot(position[0]-goal[0],position[2]-goal[2])>.055)
            throw fail('LOFT_SEAT_APPROACH_UNVERIFIED');
          checkSeat();
        } finally {
          signal?.removeEventListener('abort',cancel);
          lifetime?.removeEventListener('abort',cancel);
        }
      }
      const hit=checkSeat();
      const direction=new THREE.Vector3(0,0,-1).applyQuaternion(quaternion());
      if (!physics.setCharacterYaw(actorId,Math.atan2(-direction.x,-direction.z))) throw fail('LOFT_SEAT_FACING_FAILED');
      rig=armature();
      seatedAt=position;
      selectClip('Sitting');
      frame(1,0);
      const hip=point(rig.aliases.hips);
      const target=new THREE.Vector3(hit.point[0],anchor?hip.y:hit.point[1]+.029*scale,hit.point[2]);
      rig.offset.copy(rig.actor.worldToLocal(target)).sub(rig.actor.worldToLocal(hip));
      if (Math.hypot(rig.offset.x,rig.offset.z)>.43) throw fail('LOFT_SEAT_ALIGNMENT_OUT_OF_RANGE');
      frame(0,0);
      return start('sitting-down',signal);
    } catch(error) { release();state='standing';throw error; }
  }

  async function stand({signal}={}) {
    if (disposed || lifetime?.aborted || signal?.aborted) throw fail('LOFT_POSTURE_CANCELLED');
    if (!currentLease() || state!=='seated' || !rig || !supportEvidence()?.supported) throw fail('LOFT_NOT_SUPPORTED_SEATED');
    expectStance();
    const standAt=actorPosition().map((n,i)=>i===1?n+.035:n);
    if (!physics.checkBodyPose(actorId,standAt)?.clear) throw fail('LOFT_STAND_EXIT_BLOCKED');
    releaseReach();
    selectClip('Standing');
    frame(0,1);
    return start('standing-up',signal);
  }

  function releaseReach() {
    if (!reachPose) return;
    for (const [joint, before] of reachPose) joint.quaternion.copy(before);
    rig?.actor.updateMatrixWorld(true);
    reachPose=null;
  }

  function reach(target, {hand='right'}={}) {
    releaseReach();
    const end=target instanceof THREE.Vector3 ? target.clone() : Array.isArray(target) ? new THREE.Vector3(...target) : null;
    const evidence={reached:false,hand,kind:'skeletal-visual',physicsContact:false};
    if (state!=='seated' || !supportEvidence()?.supported || !end || !end.toArray().every(Number.isFinite)
      || !['left','right'].includes(hand)) return evidence;
    const side=hand==='right'?'r':'l';
    const upper=rig.aliases['upperarm'+side],lower=rig.aliases['lowerarm'+side],tip=rig.aliases['middle'+side+'end'];
    if (!upper || !lower || !tip) return evidence;
    const shoulder=point(upper),elbow=point(lower),finger=point(tip);
    const pose=solveTwoBoneIk({root:shoulder.toArray(),target:end.toArray(),pole:[side==='r'?.5:-.5,-1,0],
      upperLength:shoulder.distanceTo(elbow),lowerLength:elbow.distanceTo(finger)});
    if (!pose.reachable) return {...evidence,target:round(end.toArray()),maxReach:ROUND(pose.maxReach),distance:ROUND(pose.distance)};
    reachPose=[[upper,upper.quaternion.clone()],[lower,lower.quaternion.clone()]];
    function aim(joint, child, goal) {
      const from=point(child).sub(point(joint)).normalize();
      const to=goal.clone().sub(point(joint)).normalize();
      const delta=new THREE.Quaternion().setFromUnitVectors(from,to);
      const parent=joint.parent.getWorldQuaternion(new THREE.Quaternion());
      joint.quaternion.premultiply(parent.clone().invert().multiply(delta).multiply(parent));
      rig.actor.updateMatrixWorld(true);
    }
    aim(upper,lower,new THREE.Vector3(...pose.joint));
    aim(lower,tip,end);
    const actual=point(tip);
    return {...evidence,reached:actual.distanceTo(end)<.025,point:round(actual.toArray()),
      target:round(end.toArray()),error:ROUND(actual.distanceTo(end))};
  }

  function update(dt,tick) {
    if (disposed || !rig) return;
    if (!currentLease()) {runner.dispose();state='standing';release();return;}
    if (!runner.active) {
      if (state==='seated') {
        if (supportEvidence()?.supported) return;
        recover('sitting-down');
      } else if (state==='needs-recovery'&&clearStanding()) {state='standing';release();}
      return;
    }
    runner.step(dt,tick,job=>{
      if (lifetime?.aborted) throw fail('LOFT_POSTURE_CANCELLED');
      checkSeat();
      // The approach capsule stays fixed. Every intermediate skeletal pose is
      // tested, rather than teleporting the actor to the anchor.
      if (!actorPosition() || Math.hypot(...actorPosition().map((n,i)=>n-seatedAt[i]))>.05)
        throw fail('LOFT_SEAT_STANCE_BLOCKED');
      const progress=Math.min(1,job.fixedStep.seconds/.65);
      const smooth=progress*progress*(3-2*progress);
      frame(progress,job.kind==='sitting-down'?smooth:1-smooth);
      verifyClearance();
      if (progress===1) {
        if (job.kind==='sitting-down') {
          if (!supportEvidence()?.supported) throw fail('LOFT_SEAT_POSTURE_NOT_SUPPORTED',supportEvidence());
          state='seated';
        } else {
          if (!clearStanding()) throw fail('LOFT_STAND_EXIT_BLOCKED');
          state='standing';releaseReach(); // release AFTER runner verifies current lease
        }
        runner.finish(job,{value:read()});
        if (state==='standing') release();
      }
    });
  }

  function dispose() {
    if (disposed) return;
    disposed=true;
    runner.dispose();
    release();
  }

  return {read,approachPosition,sit,stand,reach,releaseReach,update,dispose};
}
