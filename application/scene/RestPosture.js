import * as THREE from 'three';
import {createFixedStepAction} from '../../modules/world/runtime/behavior/FixedStepAction.js';

const fail=code=>Object.assign(new Error(code),{code});
const v=a=>new THREE.Vector3(...a);
const vec=o=>o.getWorldPosition(new THREE.Vector3());
const finite=a=>Array.isArray(a)&&a.length===3&&a.every(Number.isFinite);
const bones=['hips','abdomen','neck','head','footl','footr'];
const chains=[['hips','abdomen','neck','head'],...['l','r'].flatMap(side=>[
  ['hips','upperleg'+side,'lowerleg'+side,'foot'+side],
  ['neck','shoulder'+side,'upperarm'+side,'lowerarm'+side,'palm'+side,'middle'+side]
])];
const probeBones=[...new Set(chains.flat())];
const key=s=>s.toLowerCase().replace(/[^a-z]/g,'');
const distance=(a,b)=>finite(a)&&finite(b)?Math.hypot(...a.map((n,i)=>n-b[i])):Infinity;
const round=a=>a.map(n=>Math.round(n*1000)/1000);

/** Bounded, support-probed lying pose, not a dynamic load-bearing humanoid. */
export function createLyingPosture(world,{actorId,targetId,slot}){
  const {store,physics,locomotion}=world;
  const actor=store.get(actorId),target=store.get(targetId);
  const root=actor.object.getObjectByName('AgentScapeRobotRoot'),nodes={};
  actor.object.traverse(n=>{if(n.isBone)nodes[key(n.name)]??=n;});
  const clips=actor.object.animations,standing=clips?.find(c=>c.name==='Standing');
  if(!root||!standing||probeBones.some(k=>!nodes[k]))throw fail('REST_RIG_UNAVAILABLE');
  const {localPosition,localRotation=[0,0,0,1],width,depth,floorOffset,standingOffset=.40,maxLoad=100}=slot;
  if(!finite(localPosition)||localRotation.length!==4||!localRotation.every(Number.isFinite)||
    Math.abs(Math.hypot(...localRotation)-1)>.001||![width,depth,floorOffset,standingOffset,maxLoad].every(n=>Number.isFinite(n)&&n>0))
    throw fail('REST_SLOT_INVALID');
  const original=root.position.clone(),rotation=root.quaternion.clone();
  let state='standing',lease,claim,owner,mixer,stance,initial,aligned,closed=false;
  const current=()=>store.has(actorId)&&store.get(actorId)===actor&&actor.active!==false;
  const targetCurrent=()=>store.has(targetId)&&store.get(targetId)===target&&target.active!==false;
  const leaseCurrent=()=>current()&&lease?.isCurrent?.()===true&&claim?.isCurrent?.()===true;
  const pose=()=>{const p=targetCurrent()&&physics.anchorPose(targetId,{translation:localPosition,rotation:localRotation});
    if(!p)throw fail('REST_SUPPORT_MISSING');return {point:v(p.position),q:new THREE.Quaternion(...p.rotation)};};
  const approachPosition=()=>{const p=pose();return p.point.clone().add(new THREE.Vector3(width/2+standingOffset,-floorOffset,0).applyQuaternion(p.q)).toArray();};
  const bodyReady=()=>{const p=physics.getPosition(actorId);return current()&&p&&physics.checkBodyPose(actorId,[p[0],p[1]+.035,p[2]])?.clear;};
  function supportAt(point){
    const hit=physics.raycast([point.x,point.y+.08,point.z],[point.x,point.y-.24,point.z],{excludeId:actorId});
    if(hit?.id!==targetId||Math.abs(hit.point[1]-pose().point.y)>.035)throw fail('REST_SUPPORT_MISSING');
    return hit;
  }
  function checkSurface(){
    const p=pose(),up=new THREE.Vector3(0,1,0).applyQuaternion(p.q);
    const mass=actor.manifest?.body?.mass??65;
    if(!Number.isFinite(mass)||mass<=0||mass>maxLoad)throw fail('REST_SUPPORT_OVERLOAD');
    if(up.y<.98||width<.45||depth<.95)throw fail('REST_SLOT_TOO_SMALL');
    if(initial&&(initial.point.distanceTo(p.point)>.015||initial.q.angleTo(p.q)>.025))throw fail('REST_SUPPORT_MOVED');
    for(const x of [-width*.32,width*.32])for(const z of [-depth*.38,depth*.38])
      supportAt(p.point.clone().add(new THREE.Vector3(x,.04,z).applyQuaternion(p.q)));
    return p;
  }
  const positions=()=>bones.map(k=>vec(nodes[k]));
  function clearance(){
    const probes=probeBones.map(bone=>({bone,point:vec(nodes[bone])}));
    for(const chain of chains)for(let i=1;i<chain.length;i++){
      const a=vec(nodes[chain[i-1]]),b=vec(nodes[chain[i]]);
      const subdivisions=Math.ceil(a.distanceTo(b)/.09);
      for(let j=1;j<subdivisions;j++)probes.push({bone:chain[i],point:a.clone().lerp(b,j/subdivisions)});
    }
    for(const {bone,point:p} of probes){
      // Foot bones sit near the sole: a shifted probe covers the foot volume
      // above an observed floor/bed contact, not a sphere below the floor.
      let center=p;
      if(bone.startsWith('foot')){
        const hit=physics.raycast([p.x,p.y+.12,p.z],[p.x,p.y-.045,p.z],{excludeId:actorId});
        if(hit&&hit.point[1]<=p.y+.003&&p.y-hit.point[1]<.045&&
          (hit.id===targetId||Math.abs(hit.point[1]-stance[1])<.035))center=p.clone().add(new THREE.Vector3(0,.035,0));
      }
      const checked=physics.checkManifestPose({physics:{colliders:[{shape:'capsule',halfHeight:.005,radius:.035}]}},center.toArray(),{excludeIds:[actorId]});
      if(!checked?.checked||!checked.clear)throw Object.assign(fail('REST_BODY_CLEARANCE_BLOCKED'),{details:{bone,point:p.toArray(),checked}});
    }
  }
  function evidence(){
    if(!leaseCurrent()||!aligned||!stance||distance(physics.getPosition(actorId)??[],stance)>.09)return null;
    try{
      checkSurface();clearance();
      const pts=positions(),hits=pts.map(p=>supportAt(p)),span=pts[3].clone().sub(pts[4]);
      const gaps=pts.map((p,i)=>p.y-hits[i].point[1]);
      return {supported:Math.abs(span.y)<.16&&Math.hypot(span.x,span.z)>.40&&gaps.every(g=>g>=.025&&g<=.24),
        supportId:targetId,points:pts.map((p,i)=>({bone:bones[i],point:round(p.toArray()),supportHit:round(hits[i].point),supportId:hits[i].id,gap:round([gaps[i]])[0]})),bodyProxy:'skeletal-probes',
        locomotionBody:'upright-kinematic',loadBearingVerified:false,physicsContact:false};
    }catch{return null;}
  }
  const read=()=>({posture:state,actorPosition:current()?physics.getPosition(actorId):null,
    supportId:state==='lying'?targetId:null,evidence:state==='lying'?evidence():null});
  function release(){
    mixer?.stopAllAction();mixer?.uncacheRoot(actor.object);mixer=null;
    if(current()){root.position.copy(original);root.quaternion.copy(rotation);actor.object.animations=clips;actor.object.updateMatrixWorld(true);}
    lease?.();claim?.release?.();lease=claim=owner=stance=initial=aligned=null;
  }
  function frame(fraction){
    const t=fraction*fraction*(3-2*fraction);
    root.quaternion.copy(rotation).slerp(aligned.rotation,t);
    root.position.copy(original).lerp(aligned.position,t);
    // Lift the kinematic body above the measured support edge before translating over it.
    root.position.y+=Math.sin(Math.PI*t)*(floorOffset+.20);
    actor.object.updateMatrixWorld(true);
    // A slanted rig can dip a palm or knee near the end of interpolation.
    // Derive a bounded vertical correction from the actual supported area,
    // then still run every collision probe (including external obstructions).
    const surface=pose(),inverse=surface.q.clone().invert();
    let lift=0;
    for(const bone of probeBones){
      const point=vec(nodes[bone]);
      const local=point.clone().sub(surface.point).applyQuaternion(inverse);
      if(Math.abs(local.x)<=width/2+.04&&Math.abs(local.z)<=depth/2+.04)
        lift=Math.max(lift,surface.point.y+.05-point.y);
    }
    if(lift>.20)throw fail('REST_ALIGNMENT_BLOCKED');
    if(lift>0){
      const origin=vec(root);
      root.position.add(root.parent.worldToLocal(origin.clone().add(new THREE.Vector3(0,lift,0))).sub(root.parent.worldToLocal(origin)));
      actor.object.updateMatrixWorld(true);
    }
  }
  function recover(kind){
    if(!leaseCurrent()){state='standing';release();return;}
    if(kind==='rising'){
      try{frame(1);if(evidence()?.supported){state='lying';return;}}catch{}
    }
    if(bodyReady()){state='standing';release();}else state='needs-recovery';
  }
  const runner=createFixedStepAction({reserveMovement:()=>Object.assign(()=>{},{isCurrent:leaseCurrent}),
    maxTicks:120,maxSeconds:2,error:()=>fail('REST_CANCELLED'),onCancel:j=>recover(j.kind)});
  async function lie({signal}={}){
    if(closed||signal?.aborted||state!=='standing')throw fail('REST_UNAVAILABLE');
    const p=checkSurface(),near=physics.getPosition(actorId),goal=approachPosition();
    if(!near||distance(near,goal)>.20||!bodyReady())throw fail('REST_APPROACH_BLOCKED');
    claim=world.agents.reserveTarget(actorId,targetId,'rest-pose');
    if(!claim.acquired){claim=null;throw fail('REST_SUPPORT_OCCUPIED');}
    owner=Symbol('lying-posture');lease=locomotion.reserveMovement(actorId,owner);
    if(!lease){claim.release();claim=null;throw fail('REST_ACTOR_BUSY');}
    stance=near;initial=p;
    try{
      world.animations.drop(actorId);actor.object.animations=[];
      mixer=new THREE.AnimationMixer(actor.object);
      const clip=mixer.clipAction(standing).reset().setLoop(THREE.LoopOnce,1);
      clip.play();clip.paused=true;clip.time=standing.duration*.999999;mixer.update(0);
      actor.object.updateMatrixWorld(true);
      const parent=root.parent.getWorldQuaternion(new THREE.Quaternion());
      const axis=new THREE.Vector3(1,0,0).applyQuaternion(p.q);
      // Align the rendered body to the slot's longitudinal axis independently
      // of the navigation capsule's arrival yaw.
      const actorYaw=actor.object.getWorldQuaternion(new THREE.Quaternion());
      const turn=new THREE.Quaternion().setFromAxisAngle(axis,Math.PI/2).multiply(p.q.clone().multiply(actorYaw.invert()));
      const finalQ=parent.clone().invert().multiply(turn).multiply(parent).multiply(rotation);
      root.quaternion.copy(finalQ);actor.object.updateMatrixWorld(true);
      const pts=positions(),head=pts[3],feet=pts[4].clone().add(pts[5]).multiplyScalar(.5);
      const center=head.clone().add(feet).multiplyScalar(.5);
      center.y=Math.min(...probeBones.map(bone=>vec(nodes[bone]).y));
      const goal=p.point.clone().add(new THREE.Vector3(0,.060,0));
      const finalPosition=root.position.clone().add(root.parent.worldToLocal(goal).sub(root.parent.worldToLocal(center)));
      aligned={rotation:finalQ,position:finalPosition};
      frame(1);if(!evidence()?.supported)throw fail('REST_SUPPORT_UNVERIFIED');
      frame(0);state='lying-down';
      return runner.begin(actorId,{kind:'lying-down'},{signal});
    }catch(error){state='standing';release();throw error;}
  }
  async function rise({signal}={}){
    if(!leaseCurrent()||closed||signal?.aborted||state!=='lying'||!evidence()?.supported)throw fail('REST_NOT_SUPPORTED_LYING');
    if(!bodyReady())throw fail('REST_EXIT_BLOCKED');
    state='rising';return runner.begin(actorId,{kind:'rising'},{signal});
  }
  function update(dt,tick){
    if(closed||state==='standing')return;
    if(!leaseCurrent()){state='standing';runner.dispose();release();return;}
    if(!runner.active){
      if(state==='lying'&&!evidence()?.supported)recover('lying-down');
      if(state==='needs-recovery'&&bodyReady()){state='standing';release();}
      return;
    }
    runner.step(dt,tick,job=>{
      checkSurface();
      if(distance(physics.getPosition(actorId)??[],stance)>.05)throw fail('REST_STANCE_MOVED');
      const t=Math.min(1,job.fixedStep.seconds/.70);
      frame(job.kind==='lying-down'?t:1-t);clearance();
      if(t===1){
        if(job.kind==='lying-down'){
          if(!evidence()?.supported)throw fail('REST_SUPPORT_UNVERIFIED');
          state='lying';
        }else{
          if(!bodyReady())throw fail('REST_EXIT_BLOCKED');
          state='standing';
        }
        runner.finish(job,{value:read()});
        if(state==='standing')release();
      }
    });
  }
  function dispose(){if(closed)return;closed=true;runner.dispose();state='standing';release();}
  return {read,approachPosition,lie,rise,update,dispose};
}
