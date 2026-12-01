import * as THREE from 'three';
import { VRMHumanBoneParentMap } from '@pixiv/three-vrm';

const mapping = { 'DEF-hips':'hips', 'DEF-spine001':'spine', 'DEF-spine002':'chest', 'DEF-spine003':'upperChest', 'DEF-neck':'neck', 'DEF-head':'head' };
for (const [side, name] of [['L','left'],['R','right']]) {
  for (const [source, target] of Object.entries({shoulder:'Shoulder',upper_arm:'UpperArm',forearm:'LowerArm',hand:'Hand',thigh:'UpperLeg',shin:'LowerLeg',foot:'Foot',toe:'Toes'})) mapping[`DEF-${source}${side}`] = name + target;
}
export const PLAYER_CLIPS = Object.freeze({idle:'Idle_Loop',walk:'Walk_Loop',run:'Sprint_Loop'});

// Bake world-space rest-relative rotations onto VRM's normalized humanoid.
// Only vertical hips displacement is retained; the physics controller owns travel.
export function retargetPlayerClips(source, vrm) {
  const mixer = new THREE.AnimationMixer(source.scene);
  const rest = source.animations.find(clip=>clip.name==='A_TPose');
  if (!rest) throw new Error('Missing humanoid reference pose');
  const restAction = mixer.clipAction(rest).play(); mixer.setTime(0); source.scene.updateMatrixWorld(true);
  const bones = [];
  for (const [sourceName,human] of Object.entries(mapping)) {
    const node = source.scene.getObjectByName(sourceName), target = vrm.humanoid.getNormalizedBoneNode(human);
    if (node && target) bones.push({human,node,target,restInverse:node.getWorldQuaternion(new THREE.Quaternion()).invert()});
  }
  const required = ['hips','head','leftUpperArm','rightUpperArm','leftUpperLeg','rightUpperLeg','leftLowerLeg','rightLowerLeg'];
  if (required.some(name=>!bones.some(b=>b.human===name))) throw new Error('Incomplete motion rig');
  const hips = bones.find(b=>b.human==='hips');
  const hipRest = hips.node.getWorldPosition(new THREE.Vector3());
  const hipTarget = hips.target.position.clone();
  const hipScale = Math.abs(hipTarget.y / hipRest.y);
  const verticalScale = Number.isFinite(hipScale) && hipScale > 0 ? hipScale : 1;
  const conversion = vrm.scene.quaternion.clone(), inverse = conversion.clone().invert();
  restAction.stop();
  const result = {};
  for (const [state,name] of Object.entries(PLAYER_CLIPS)) {
    const clip = source.animations.find(item=>item.name===name);
    if (!clip) throw new Error(`Missing motion clip ${name}`);
    const action=mixer.clipAction(clip).reset().setLoop(THREE.LoopOnce,1); action.clampWhenFinished=true; action.play();
    const frames=Math.max(2,Math.ceil(clip.duration*30)+1), times=new Float32Array(frames), values=new Map(bones.map(b=>[b.human,new Float32Array(frames*4)]));
    const pos=new Float32Array(frames*3);
    for(let i=0;i<frames;i++) {
      const t=clip.duration*i/(frames-1); times[i]=t; mixer.setTime(t); source.scene.updateMatrixWorld(true);
      const deltas=new Map(bones.map(b=>[b.human,b.node.getWorldQuaternion(new THREE.Quaternion()).multiply(b.restInverse).premultiply(inverse).multiply(conversion)]));
      for(const b of bones) {
        let parent=VRMHumanBoneParentMap[b.human]; while(parent&&!deltas.has(parent)) parent=VRMHumanBoneParentMap[parent];
        const q=deltas.get(b.human).clone(); if(parent) q.premultiply(deltas.get(parent).clone().invert()); q.normalize().toArray(values.get(b.human),i*4);
      }
      const y=THREE.MathUtils.clamp((hips.node.getWorldPosition(new THREE.Vector3()).y-hipRest.y)*verticalScale,-0.2,0.2);
      new THREE.Vector3(hipTarget.x,hipTarget.y+y,hipTarget.z).toArray(pos,i*3);
    }
    action.stop();
    const tracks=bones.map(b=>new THREE.QuaternionKeyframeTrack(`${b.target.uuid}.quaternion`,times,values.get(b.human)));
    tracks.push(new THREE.VectorKeyframeTrack(`${hips.target.uuid}.position`,times,pos));
    result[state]=new THREE.AnimationClip(name,clip.duration,tracks);
  }
  mixer.stopAllAction(); mixer.uncacheRoot(source.scene);
  return result;
}

export function createPlayerMotion(vrm, clips) {
  const mixer=new THREE.AnimationMixer(vrm.scene), actions=Object.fromEntries(Object.entries(clips).map(([state,clip])=>[state,mixer.clipAction(clip)]));
  let current=null;
  return { update(dt,moving,running) { const next=moving?(running?'run':'walk'):'idle'; if(next!==current){const old=actions[current], action=actions[next]; action.reset().play(); if(old) action.crossFadeFrom(old,0.18,false); current=next;} mixer.update(dt); vrm.update(dt); }, dispose(){mixer.stopAllAction();mixer.uncacheRoot(vrm.scene);} };
}
