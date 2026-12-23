import { solveTwoBoneIk } from '../../modules/world/runtime/animation/TwoBoneIk.js';

const key = name => name.toLowerCase().replace(/[^a-z0-9]/g, '');
const round = n => Math.round(n * 1000) / 1000;
const xyz = value => value?.toArray().map(round) ?? null;
const valid = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const empty = reason => ({ kind:'skeletal-rung-alignment', physicsContact:false, reason,
  plantedHands:0, plantedFeet:0, limbs:[] });

export function createLadderPose({THREE, world, actorId}) {
  const vec = value => new THREE.Vector3(...value);
  const worldPoint = node => node.getWorldPosition(new THREE.Vector3());
  const visualForwardOffset=.24;
  let active=null;

  function begin() {
    if(active)return true;
    const root=world.store.get(actorId)?.object;
    const display=root?.getObjectByName('AgentScapeRobotRoot');
    if(!display||!root?.animations?.length)return false;
    const nodes={};
    root.traverse(node => { if(node.isBone || /_end$/.test(node.name)) nodes[key(node.name)]??=node; });
    const limbs=['l','r'].flatMap(side => [
      {type:'hand',side,upper:nodes['upperarm'+side],lower:nodes['lowerarm'+side],tip:nodes['middle2'+side+'end']},
      {type:'foot',side,upper:nodes['upperleg'+side],lower:nodes['lowerleg'+side],tip:nodes['lowerleg'+side+'end'],foot:nodes['foot'+side]},
    ]);
    if(limbs.some(limb=>!limb.upper||!limb.lower||!limb.tip||(limb.type==='foot'&&!limb.foot)))return false;
    const clips=root.animations;
    world.animations.drop(actorId);
    root.animations=[];
    active={root,clips,limbs,display,original:display.position.clone()};
    for(const limb of limbs){
      limb.upperRest=limb.upper.quaternion.clone();
      limb.lowerRest=limb.lower.quaternion.clone();
      if(limb.foot)limb.footRest=limb.foot.position.clone();
    }
    return true;
  }

  function resetLimb(limb) {
    limb.upper.quaternion.copy(limb.upperRest);
    limb.lower.quaternion.copy(limb.lowerRest);
    if(limb.foot)limb.foot.position.copy(limb.footRest);
  }

  function end() {
    if(!active)return;
    for(const limb of active.limbs)resetLimb(limb);
    active.display.position.copy(active.original);
    active.root.animations=active.clips;
    active.root.updateMatrixWorld(true);
    active=null;
  }

  function aim(joint, child, target) {
    const p=worldPoint(joint);
    const from=worldPoint(child).sub(p).normalize(), to=target.clone().sub(p).normalize();
    const delta=new THREE.Quaternion().setFromUnitVectors(from,to);
    const parent=joint.parent.getWorldQuaternion(new THREE.Quaternion());
    joint.quaternion.premultiply(parent.clone().invert().multiply(delta).multiply(parent));
    active.root.updateMatrixWorld(true);
  }

  function update({rungs=[],forward,right,position,phase=0,rungIndex,dt=1/60}={}) {
    if(!active)return empty('rig-unavailable');
    const committed=world.physics.getPosition(actorId);
    if(!valid(committed)||!valid(forward)||!valid(right)||!rungs.length)
      return empty('ladder-frame-unavailable');
    if(valid(position)&&Math.hypot(...position.map((n,i)=>n-committed[i]))>.035)
      return empty('physical-position-stale');
    const front=vec(forward).setY(0).normalize(), cross=vec(right).setY(0).normalize();
    if(front.lengthSq()<.9||cross.lengthSq()<.9||Math.abs(front.dot(cross))>.1)
      return empty('invalid-ladder-frame');
    for(const limb of active.limbs)resetLimb(limb);
    // The visible climbing torso leans in from the safe, upright movement capsule.
    active.display.position.copy(active.original);
    const parent=active.display.parent;
    const rootPoint=worldPoint(active.display);
    const lean=parent.worldToLocal(rootPoint.clone().addScaledVector(front,visualForwardOffset)).sub(parent.worldToLocal(rootPoint));
    active.display.position.add(lean);
    active.root.updateMatrixWorld(true);
    const validRungs=rungs.filter(rung=>typeof rung?.id==='string'&&valid(rung.center));
    const result=active.limbs.map(limb=>{
      const {type,side}=limb, hand=type==='hand', sign=side==='r'?1:-1;
      const upper=worldPoint(limb.upper),lower=worldPoint(limb.lower),tip=worldPoint(limb.tip);
      const lengths={upperLength:upper.distanceTo(lower),lowerLength:lower.distanceTo(tip)};
      const desiredY=committed[1]+(hand ? .95 : .36)+sign*(Number(rungIndex)%2===1?-.07:.07);
      // Sole marker is calibrated below the independent visible foot bone.
      const sole=.02;
      const candidates=validRungs.map(rung=>{
        const outer=Math.max(.06,Math.min((rung.halfWidth??.30)-.04,hand ? .24 : .17));
        const target=vec(rung.center).addScaledVector(cross,sign*outer);
        const safeDepth=Number.isFinite(rung.halfDepth)?Math.min(.08, Math.max(0,rung.halfDepth-.01)):0;
        if(!hand)target.addScaledVector(front,-safeDepth);
        const endPoint=target.clone().add(new THREE.Vector3(0,hand?0:sole,0));
        const solution=solveTwoBoneIk({root:upper.toArray(),target:endPoint.toArray(),...lengths,
          pole:(hand?cross.clone().multiplyScalar(sign*.7).add(new THREE.Vector3(0,-1,0)):front.clone()).toArray()});
        const score=Math.abs(target.y-desiredY)-(limb.current === rung.id ? .045 : 0);
        return {rung,target,endPoint,solution,score};
      }).filter(item=>item.solution.reachable).sort((a,b)=>a.score-b.score);
      const best=candidates[0];
      const name=side==='r'?'right':'left';
      if(!best){limb.current=null;limb.aim=null;return {type,side:name,rungId:null,planted:false};}
      if(limb.current!==best.rung.id){
        limb.current=best.rung.id;
        limb.swingFrom=limb.aim?.clone()??best.endPoint.clone();
        limb.swing=limb.aim?0:1;
      }
      limb.swing=Math.min(1,limb.swing+Math.min(.05,Math.max(0,dt))/.16);
      const mid=limb.swingFrom.clone().lerp(best.endPoint,limb.swing);
      mid.addScaledVector(front,-Math.sin(Math.PI*limb.swing)*.045);
      const solution=solveTwoBoneIk({root:upper.toArray(),target:mid.toArray(),...lengths,
        pole:(hand?cross.clone().multiplyScalar(sign*.7).add(new THREE.Vector3(0,-1,0)):front.clone()).toArray()});
      aim(limb.upper,limb.lower,vec(solution.joint));
      aim(limb.lower,limb.tip,vec(solution.end));
      const actual=worldPoint(limb.tip);
      limb.aim=actual.clone();
      if(limb.foot){
        limb.foot.position.copy(limb.foot.parent.worldToLocal(actual.clone()));
        active.root.updateMatrixWorld(true);
        actual.copy(worldPoint(limb.foot));
        actual.y-=sole;
      }
      const error=actual.distanceTo(best.target);
      return {type,side:name,rungId:best.rung.id,point:xyz(actual),target:xyz(best.target),
        error:round(error),planted:limb.swing>=1&&solution.reachable&&error<=.025};
    });
    return {kind:'skeletal-rung-alignment',physicsContact:false,visualForwardOffset,phase,actorPosition:committed.map(round),
      plantedHands:result.filter(limb=>limb.type==='hand'&&limb.planted).length,
      plantedFeet:result.filter(limb=>limb.type==='foot'&&limb.planted).length,limbs:result};
  }

  return {begin,update,end,dispose:end};
}
