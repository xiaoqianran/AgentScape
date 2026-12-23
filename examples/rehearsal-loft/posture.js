import { solveTwoBoneIk } from '../../modules/world/runtime/animation/TwoBoneIk.js';

// The rig and solver share an actor. The regular upright capsule remains at the
// navigated standing spot; seated clearance is checked against separate rig probes.
const fail = (code, details) => Object.assign(new Error(code), { code, details });
const nameKey = name => name.toLowerCase().replace(/[^a-z]/g, '');
const ROUND = x => Math.round(x * 1000) / 1000;

export function createPosture({ THREE, world, actorId, benchId, seat, signal: lifetime }) {
  const physics = world.physics;
  const { anchor, floorOffset = .29, standingOffset = .56 } = seat;
  const tmp = () => new THREE.Vector3();
  const point = node => node.getWorldPosition(tmp());
  const round = value => value?.map(ROUND) ?? null;
  const quaternion = () => anchor.getWorldQuaternion(new THREE.Quaternion());
  const seatPoint = () => point(anchor);
  const actorPosition = () => physics.getPosition(actorId) ?? null;
  let state = 'standing', rig = null, seatedAt = null, turn = null, reachPose = null, disposed = false;

  function approachPosition() {
    return seatPoint().add(new THREE.Vector3(0, -floorOffset, -standingOffset).applyQuaternion(quaternion())).toArray();
  }

  function seatHit() {
    const center = seatPoint();
    return physics.raycast(center.clone().add(new THREE.Vector3(0,.20,0)).toArray(),
      center.clone().add(new THREE.Vector3(0,-.04,0)).toArray(), { excludeId:actorId });
  }

  function checkSeat() {
    const hit = seatHit();
    if (!hit || hit.id !== benchId || Math.abs(hit.point[1]-seatPoint().y) > .035)
      throw fail('LOFT_SEAT_SUPPORT_MISSING');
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
    const actor = world.store.get(actorId)?.object;
    const clips = actor?.animations ?? [];
    const root = actor?.getObjectByName('AgentScapeRobotRoot');
    const aliases = {};
    actor?.traverse(node => { if (node.isBone || /^Middle2[LR]_end$/.test(node.name)) aliases[nameKey(node.name)] ??= node; });
    if (!root || !aliases.hips || !aliases.footl || !aliases.footr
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
    const position = bones.map(key => rig.aliases[key]).filter(Boolean).map(bone => point(bone).toArray());
    for (const [index, p] of position.entries()) {
      // The small pelvis probe stays above the intentional seat contact; the ray and hip gap check support separately.
      const radius = [.015,.069,.065,.085,.025,.025][index] ?? .035;
      const result = physics.checkManifestPose({physics:{colliders:[{shape:'capsule',halfHeight:.005,radius}]}},
        p, { excludeIds:[actorId] });
      if (!result.checked || !result.clear) throw fail('LOFT_SEAT_BODY_CLEARANCE_BLOCKED', {...result, probe:bones[index], point:round(p)});
    }
  }

  function supportEvidence() {
    if (!rig || !seatedAt) return null;
    const present = actorPosition();
    if (!present || Math.hypot(...present.map((n,i)=>n-seatedAt[i])) > .14) return null;
    let hit;
    try { hit=checkSeat(); } catch { return null; }
    const pelvis = point(rig.aliases.hips);
    const floor = hit.point[1]-floorOffset;
    const foot = ['footl','footr'].map(key=>point(rig.aliases[key]));
    const support = foot.map(p => physics.raycast([p.x,p.y+.09,p.z],[p.x,p.y-.10,p.z], {excludeId:actorId}));
    const legAngle = ['upperlegl','upperlegr'].map((key,i)=>{
      const upper=rig.aliases[key], lower=rig.aliases[i ? 'lowerlegr' : 'lowerlegl'];
      return upper && lower ? ROUND(Math.abs(point(upper).sub(point(lower)).normalize().y)) : null;
    });
    const pelvisSupported = Math.hypot(pelvis.x-hit.point[0],pelvis.z-hit.point[2]) < .11
      && pelvis.y-hit.point[1] >= -.02 && pelvis.y-hit.point[1] < .11;
    const feetOnFloor = support.every(item => item && item.id!==benchId && Math.abs(item.point[1]-floor)<.08);
    const legsBent = legAngle.every(value => value!==null && value<.55);
    return {
      supported: pelvisSupported && feetOnFloor && legsBent,
      pelvis:round(pelvis.toArray()),
      feet:foot.map(p=>round(p.toArray())),
      seatHit:{id:hit.id,point:round(hit.point)},
      floorHits:support.map(item=>item ? {id:item.id,point:round(item.point)} : null),
      legsBent,
      bodyProxy:'skeletal-probes',
      locomotionBody:'upright-kinematic',
    };
  }

  function read() {
    return { posture:state, actorPosition:round(actorPosition()), seatId:state==='seated'?benchId:null,
      evidence:state==='seated'?supportEvidence():null };
  }

  function release() {
    releaseReach();
    if (!rig) return;
    rig.mixer.stopAllAction();
    rig.mixer.uncacheRoot(rig.actor);
    rig.root.position.copy(rig.original);
    rig.actor.animations=rig.clips;
    rig.actor.updateMatrixWorld(true);
    rig=null;
    seatedAt=null;
  }

  function finish(error) {
    const action=turn;
    turn=null;
    if (!action) return;
    if (error) {
      if (action.kind==='standing-up' && rig && !disposed) {
        selectClip('Sitting');
        frame(1,1);
        if (supportEvidence()?.supported) state='seated';
        else { state='standing'; release(); }
      } else { state='standing'; release(); }
      action.reject(error);
    } else {
      if (action.kind==='sitting-down') state='seated';
      else { state='standing'; release(); }
      action.resolve(read());
    }
  }

  function start(kind, signal) {
    state=kind;
    return new Promise((resolve,reject) => { turn={kind,signal,resolve,reject,elapsed:0}; });
  }

  async function sit({signal}={}) {
    if (disposed || lifetime?.aborted || signal?.aborted) throw fail('LOFT_POSTURE_CANCELLED');
    if (state!=='standing') throw fail('LOFT_POSTURE_BUSY');
    const position=expectStance();
    const hit=checkSeat();
    const direction=new THREE.Vector3(0,0,-1).applyQuaternion(quaternion());
    if (!physics.setCharacterYaw(actorId,Math.atan2(-direction.x,-direction.z))) throw fail('LOFT_SEAT_FACING_FAILED');
    try {
      rig=armature();
      seatedAt=position;
      selectClip('Sitting');
      frame(1,0);
      const hip=point(rig.aliases.hips);
      const target=new THREE.Vector3(hit.point[0],hip.y,hit.point[2]);
      rig.offset.copy(rig.actor.worldToLocal(target)).sub(rig.actor.worldToLocal(hip));
      if (Math.hypot(rig.offset.x,rig.offset.z)>.43) throw fail('LOFT_SEAT_ALIGNMENT_OUT_OF_RANGE');
      frame(0,0);
      return start('sitting-down',signal);
    } catch(error) { release(); throw error; }
  }

  async function stand({signal}={}) {
    if (disposed || lifetime?.aborted || signal?.aborted) throw fail('LOFT_POSTURE_CANCELLED');
    if (state!=='seated' || !rig || !supportEvidence()?.supported) throw fail('LOFT_NOT_SUPPORTED_SEATED');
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

  function update(dt) {
    if (disposed || !rig) return;
    if (!turn) {
      if (state==='seated' && !supportEvidence()?.supported) { state='standing'; release(); }
      return;
    }
    const action=turn;
    if (lifetime?.aborted || action.signal?.aborted) { finish(fail('LOFT_POSTURE_CANCELLED')); return; }
    if (!Number.isFinite(dt) || dt<=0) return;
    try {
      expectStance();
      checkSeat();
      action.elapsed += Math.min(dt,.04);
      const progress=Math.min(1,action.elapsed / .65);
      const smooth=progress*progress*(3-2*progress);
      frame(progress,action.kind==='sitting-down'?smooth:1-smooth);
      verifyClearance();
      if (progress===1) {
        if (action.kind==='sitting-down' && !supportEvidence()?.supported) throw fail('LOFT_SEAT_POSTURE_NOT_SUPPORTED',supportEvidence());
        finish();
      }
    } catch(error) { finish(error); }
  }

  function dispose() {
    if (disposed) return;
    disposed=true;
    finish(fail('LOFT_POSTURE_CANCELLED'));
    release();
  }

  return { read, approachPosition, sit, stand, reach, releaseReach, update, dispose };
}
