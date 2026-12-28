import RAPIER from '@dimforge/rapier3d-compat';
import { PHYSICS_BACKEND_CAPABILITIES, PhysicsBackend, normalizedRay, validateColliderGeometry } from './PhysicsBackend.js';

const v3=(value=[0,0,0])=>Array.isArray(value)
  ? {x:value[0],y:value[1],z:value[2]}
  : {x:value.x,y:value.y,z:value.z};
const q4=(value=[0,0,0,1])=>Array.isArray(value)
  ? {x:value[0],y:value[1],z:value[2],w:value[3]}
  : {x:value.x,y:value.y,z:value.z,w:value.w};
const array3=(value)=>[value.x,value.y,value.z];
const array4=(value)=>[value.x,value.y,value.z,value.w];


const createBodyDesc=(type,position,{canSleep=true,lockTranslation=null,lockRotation=null}={})=>{
  const desc=type==='dynamic' ? RAPIER.RigidBodyDesc.dynamic()
    : type==='kinematic' ? RAPIER.RigidBodyDesc.kinematicPositionBased()
      : RAPIER.RigidBodyDesc.fixed();
  if(type==='dynamic') {
    desc.setCanSleep(Boolean(canSleep));
    if(lockTranslation) desc.restrictTranslations(!lockTranslation[0],!lockTranslation[1],!lockTranslation[2]);
    if(lockRotation) desc.restrictRotations(!lockRotation[0],!lockRotation[1],!lockRotation[2]);
  }
  if(position) {
    const p=v3(position);
    desc.setTranslation(p.x,p.y,p.z);
  }
  return desc;
};

const createColliderDesc=(spec)=>{
  let desc;
  if(spec.shape==='box') desc=RAPIER.ColliderDesc.cuboid(...spec.halfExtents);
  else if(spec.shape==='cylinder') desc=RAPIER.ColliderDesc.cylinder(spec.halfHeight,spec.radius);
  else if(spec.shape==='capsule') desc=RAPIER.ColliderDesc.capsule(spec.halfHeight,spec.radius);
  else if(spec.shape==='convexHull') desc=RAPIER.ColliderDesc.convexHull(new Float32Array(spec.vertices));
  else if(spec.shape==='trimesh') desc=RAPIER.ColliderDesc.trimesh(new Float32Array(spec.vertices),new Uint32Array(spec.indices));
  else throw new TypeError(`RapierPhysicsBackend unsupported collider shape: ${spec.shape}`);
  if(!desc) throw new Error(`Rapier rejected collider shape: ${spec.shape}`);
  return desc;
};

const createJoint=(world,part,parentBody,childBody)=>{
  const vec=(a=[0,0,0])=>({x:a[0],y:a[1],z:a[2]});
  let data;
  if(part.joint.type==='revolute') data=RAPIER.JointData.revolute(vec(part.joint.parentAnchor),vec(part.joint.childAnchor),vec(part.joint.axis));
  else if(part.joint.type==='prismatic') data=RAPIER.JointData.prismatic(vec(part.joint.parentAnchor),vec(part.joint.childAnchor),vec(part.joint.axis));
  else if(part.joint.type==='fixed') {
    const parent=parentBody.rotation(),child=childBody.rotation();
    const inverseParent={x:-parent.x,y:-parent.y,z:-parent.z,w:parent.w};
    const multiply=(a,b)=>({x:a.w*b.x+a.x*b.w+a.y*b.z-a.z*b.y,y:a.w*b.y-a.x*b.z+a.y*b.w+a.z*b.x,z:a.w*b.z+a.x*b.y-a.y*b.x+a.z*b.w,w:a.w*b.w-a.x*b.x-a.y*b.y-a.z*b.z});
    data=RAPIER.JointData.fixed(vec(part.joint.parentAnchor),multiply(inverseParent,child),vec(part.joint.childAnchor),{x:0,y:0,z:0,w:1});
  } else throw new TypeError(`RapierPhysicsBackend unsupported joint type: ${part.joint.type}`);
  const joint=world.createImpulseJoint(data,parentBody,childBody,true);
  joint.setContactsEnabled(false);
  if(part.joint.type!=='fixed' && part.joint.limits) joint.setLimits(part.joint.limits[0],part.joint.limits[1]);
  return joint;
};

const createQueryShape=(spec)=>{
  if(spec.shape==='box') return new RAPIER.Cuboid(...spec.halfExtents);
  if(spec.shape==='cylinder') return new RAPIER.Cylinder(spec.halfHeight,spec.radius);
  if(spec.shape==='capsule') return new RAPIER.Capsule(spec.halfHeight,spec.radius);
  if(spec.shape==='convexHull') return new RAPIER.ConvexPolyhedron(new Float32Array(spec.vertices));
  return null;
};

const describeShape=(shape)=>{
  if(!shape) return {kind:'unknown'};
  if(shape.type===RAPIER.ShapeType.Cuboid) return {
    kind:'box', halfExtents:v3(shape.halfExtents), borderRadius:Number(shape.borderRadius)||0
  };
  if(shape.type===RAPIER.ShapeType.Cylinder) return {
    kind:'cylinder', halfHeight:shape.halfHeight, radius:shape.radius, borderRadius:Number(shape.borderRadius)||0
  };
  if(shape.type===RAPIER.ShapeType.Capsule) return {
    kind:'capsule', halfHeight:shape.halfHeight, radius:shape.radius, borderRadius:Number(shape.borderRadius)||0
  };
  if(shape.type===RAPIER.ShapeType.ConvexPolyhedron) return {
    kind:'convexHull', vertices:Array.from(shape.vertices || []), borderRadius:Number(shape.borderRadius)||0
  };
  if(shape.type===RAPIER.ShapeType.TriMesh) return {
    kind:'trimesh', vertices:Array.from(shape.vertices || []), indices:Array.from(shape.indices || [])
  };
  return {kind:'unknown',type:shape.type};
};

// Share only immutable WASM initialization, never a physics World.
let rapierReady;
const loadRapier=()=>rapierReady ??= Promise.resolve().then(()=>RAPIER.init()).catch(error=>{rapierReady=undefined;throw error;});

export class RapierPhysicsBackend extends PhysicsBackend {
  constructor({ gravity={x:0,y:-9.81,z:0} } = {}) {
    super('rapier', PHYSICS_BACKEND_CAPABILITIES, {
      executionModes:['realtime','validation-only'],
      qualities:{realtime:true,deterministic:true}
    });
    this.gravity=gravity;
  }

  async init() { await loadRapier(); return this; }
  createWorld() { return new RAPIER.World(this.gravity); }
  step(world, dt) {
    world.timestep=dt;
    world.step();
    world.bodies.forEach((body)=>{ if(body.isDynamic()) { body.resetForces(false); body.resetTorques(false); } });
  }
  dispose(world) { world?.free?.(); }
  debugSnapshot(world,{nativeGeometry=true}={}) {
    return {
      backend:this.identity,
      nativeGeometry:nativeGeometry && world?.debugRender ? world.debugRender() : null,
      metrics:{}
    };
  }

  createBody(world,{type='fixed',position=null,rotation=null,canSleep=true,lockTranslation=null,lockRotation=null,additionalSolverIterations=0}={}) {
    const desc=createBodyDesc(type,position,{canSleep,lockTranslation,lockRotation});
    if(type==='dynamic'&&Number.isInteger(additionalSolverIterations)&&additionalSolverIterations>0)desc.setAdditionalSolverIterations(Math.min(32,additionalSolverIterations));
    const body=world.createRigidBody(desc);
    if(rotation) body.setRotation(q4(rotation),true);
    return body;
  }
  removeBody(world,body) { if(body) world.removeRigidBody(body); }
  createColliders(world,body,specs=[],{mass,friction,restitution}={}) {
    const colliderMass=mass!=null && specs.length ? mass/specs.length : null;
    const descriptors=specs.map(spec=>{
      validateColliderGeometry(spec,{trimesh:true});
      const desc=createColliderDesc(spec);
      if(spec.translation) desc.setTranslation(...spec.translation);
      if(spec.rotation) desc.setRotation(q4(spec.rotation));
      if(colliderMass!=null) desc.setMass(colliderMass);
      if(friction!=null) desc.setFriction(friction);
      if(restitution!=null) desc.setRestitution(restitution);
      return desc;
    });
    const created=[];
    try {
      for(const desc of descriptors) created.push(world.createCollider(desc,body));
      return created;
    } catch(error) {
      for(const collider of created) world.removeCollider(collider,true);
      throw error;
    }
  }
  colliders(body) {
    if(!body) return [];
    return Array.from({length:body.numColliders()},(_,index)=>body.collider(index));
  }
  bodyKey(body) { return body?.handle ?? null; }
  colliderKey(collider) { return collider?.handle ?? null; }
  colliderParent(collider) { return collider?.parent?.() || null; }
  colliderSnapshot(collider) {
    if(!collider) return null;
    const position=collider.translation();
    const rotation=collider.rotation();
    return {
      ref:collider,
      key:this.colliderKey(collider),
      parent:this.colliderParent(collider),
      position:v3(position),
      rotation:q4(rotation),
      shape:describeShape(collider.shape),
      shapeRef:collider.shape
    };
  }
  bodyType(body) { return body?.isKinematic?.() ? 'kinematic' : body?.isDynamic?.() ? 'dynamic' : 'fixed'; }
  setBodyType(body,type) {
    if(type==='kinematic') body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased,true);
    else if(type==='dynamic') body.setBodyType(RAPIER.RigidBodyType.Dynamic,true);
    else body.setBodyType(RAPIER.RigidBodyType.Fixed,true);
    return true;
  }
  bodyPose(body,{next=false}={}) {
    if(!body) return null;
    const position=next && body.nextTranslation ? body.nextTranslation() : body.translation();
    const rotation=next && body.nextRotation ? body.nextRotation() : body.rotation();
    return {position:array3(position),rotation:array4(rotation)};
  }
  setBodyPose(body,{position=null,rotation=null,next=false,wake=true}={}) {
    if(!body) return false;
    if(next) {
      if(position) body.setNextKinematicTranslation(v3(position));
      if(rotation) body.setNextKinematicRotation(q4(rotation));
    } else {
      if(position) body.setTranslation(v3(position),wake);
      if(rotation) body.setRotation(q4(rotation),wake);
    }
    return true;
  }
  translateBody(body,delta,{clearLinearVelocity=true,wake=true}={}) {
    const pose=this.bodyPose(body);
    if(!pose) return false;
    this.setBodyPose(body,{position:[pose.position[0]+delta[0],pose.position[1]+delta[1],pose.position[2]+delta[2]],wake});
    if(clearLinearVelocity) body.setLinvel?.({x:0,y:0,z:0},wake);
    if(wake) body.wakeUp?.();
    return true;
  }
  clearBodyMotion(body,{wake=false,linear=true,angular=true}={}) {
    if(!body) return false;
    if(linear) body.setLinvel?.({x:0,y:0,z:0},wake);
    if(angular) body.setAngvel?.({x:0,y:0,z:0},wake);
    if(wake) body.wakeUp?.();
    return true;
  }
  // Preserve authored settings. Returning to the baseline never disables
  // contacts, gravity, continuous collision detection or wake-up events.
  boostSolver(body) {
    if (this.bodyType(body) !== 'dynamic') return null;
    const baseline = body.additionalSolverIterations();
    body.setAdditionalSolverIterations(baseline + 2);
    return () => body.setAdditionalSolverIterations(baseline);
  }

  bodyMotion(body) {
    if(!body) return null;
    const linear=body.linvel(),angular=body.angvel();
    return {
      sleeping:body.isSleeping(),
      linearVelocity:array3(linear),
      angularVelocity:array3(angular),
      linearSpeed:Math.hypot(linear.x,linear.y,linear.z),
      angularSpeed:Math.hypot(angular.x,angular.y,angular.z)
    };
  }
  setBodyMotion(body,{linearVelocity=null,angularVelocity=null,wake=true}={}) {
    if(!body || this.bodyType(body)!=='dynamic') return false;
    if(linearVelocity) body.setLinvel(v3(linearVelocity),wake);
    if(angularVelocity) body.setAngvel(v3(angularVelocity),wake);
    return true;
  }
  applyImpulse(body,impulse,{point=null,wake=true}={}) {
    if(!body || this.bodyType(body)!=='dynamic') return false;
    if(point) body.applyImpulseAtPoint(v3(impulse),v3(point),wake);
    else body.applyImpulse(v3(impulse),wake);
    return true;
  }
  applyForce(body,force,{point=null,wake=true}={}) {
    if(!body || this.bodyType(body)!=='dynamic') return false;
    if(point) body.addForceAtPoint(v3(force),v3(point),wake);
    else body.addForce(v3(force),wake);
    return true;
  }
  applyTorque(body,torque,{wake=true}={}) {
    if(!body || this.bodyType(body)!=='dynamic') return false;
    body.addTorque(v3(torque),wake);
    return true;
  }
  setBodyMaterial(body,{friction=null,restitution=null}={}) {
    if(!body) return false;
    for(const collider of this.colliders(body)) {
      if(friction!=null) collider.setFriction(friction);
      if(restitution!=null) collider.setRestitution(restitution);
    }
    return true;
  }
  setBodyDynamics(body,{linearDamping=null,angularDamping=null,gravityScale=null,wake=true}={}) {
    if(!body || this.bodyType(body)!=='dynamic') return false;
    if(linearDamping!=null) body.setLinearDamping(linearDamping);
    if(angularDamping!=null) body.setAngularDamping(angularDamping);
    if(gravityScale!=null) body.setGravityScale(gravityScale,wake);
    return true;
  }
  setBodyCcd(body,enabled) {
    if(!body || this.bodyType(body)!=='dynamic') return false;
    body.enableCcd(Boolean(enabled));
    return true;
  }
  setBodySensor(body,enabled) {
    if(!body) return false;
    for(const collider of this.colliders(body)) collider.setSensor(Boolean(enabled));
    return true;
  }
  setBodyCollisionFilter(body,filter=null) {
    if(!body) return false;
    const groups=filter ? ((((filter.membership & 0xffff) << 16) | (filter.filter & 0xffff)) >>> 0) : 0xffffffff;
    for(const collider of this.colliders(body)) collider.setCollisionGroups(groups);
    return true;
  }
  sleepBody(body) { if(!body || this.bodyType(body)!=='dynamic') return false; body.sleep(); return true; }
  wakeBody(body) { body?.wakeUp?.(); return Boolean(body); }

  createJoint(world,part,parentBody,childBody) { return createJoint(world,part,parentBody,childBody); }
  setJointTarget(joint,target,{stiffness=40,damping=8}={}) {
    if(!joint || joint.type?.()===RAPIER.JointType.Fixed) return false;
    // A null target restores the unmotorized joint used before the first action.
    joint.configureMotorPosition(target ?? 0,target == null ? 0 : stiffness,target == null ? 0 : damping);
    return true;
  }

  createCharacterController(world,{
    offset=.02,autostepHeight=.3,autostepMinWidth=.2,snapToGround=.3,
    maxSlopeClimbAngle=Math.PI/4,minSlopeSlideAngle=Math.PI/6
  }={}) {
    const controller=world.createCharacterController(offset);
    controller.enableAutostep(autostepHeight,autostepMinWidth,false);
    controller.enableSnapToGround(snapToGround);
    controller.setMaxSlopeClimbAngle(maxSlopeClimbAngle);
    controller.setMinSlopeSlideAngle(minSlopeSlideAngle);
    controller.setApplyImpulsesToDynamicBodies(false);
    return controller;
  }
  removeCharacterController(world,controller) { if(world&&controller) world.removeCharacterController(controller); }
  cancelCharacterMovement(body) {
    const pose=this.bodyPose(body);
    if(!pose) return false;
    return this.setBodyPose(body,{...pose,next:true});
  }
  moveCharacter(controller,body,desiredTranslation,{predicate=null}={}) {
    if(!controller || this.bodyType(body)!=='kinematic') {
      return {success:false,code:'CHARACTER_BODY_UNAVAILABLE',movement:[0,0,0],grounded:false,collisions:[]};
    }
    const colliders=this.colliders(body);
    if(colliders.length!==1) {
      return {success:false,code:'CHARACTER_BODY_UNAVAILABLE',movement:[0,0,0],grounded:false,collisions:[]};
    }
    controller.computeColliderMovement(colliders[0],v3(desiredTranslation),undefined,undefined,predicate || undefined);
    const movement=controller.computedMovement();
    const pose=this.bodyPose(body);
    this.setBodyPose(body,{
      position:[pose.position[0]+movement.x,pose.position[1]+movement.y,pose.position[2]+movement.z],
      next:true
    });
    const collisions=[];
    for(let index=0;index<controller.numComputedCollisions();index++) {
      const hit=controller.computedCollision(index);
      if(!hit?.collider) continue;
      collisions.push({colliderKey:this.colliderKey(hit.collider),toi:hit.toi,normal:[hit.normal1.x,hit.normal1.y,hit.normal1.z]});
    }
    return {success:true,movement:array3(movement),grounded:controller.computedGrounded(),collisions};
  }

  syncSceneQueries(world) {
    if(!world) return;
    if(typeof world.updateSceneQueries==='function') world.updateSceneQueries();
    else world.propagateModifiedBodyPositionsToColliders?.();
  }
  createQueryShape(spec) { return createQueryShape(spec); }
  disposeQueryShape(shape) { shape?.free?.(); }
  intersectionsWithShape(world,position,rotation,shape,callback,{
    excludeCollider=null,excludeBody=null,predicate=null
  }={}) {
    this.syncSceneQueries(world);
    let active=true;
    world?.forEachCollider((other)=>{
      if(!active || other.isEnabled?.()===false) return;
      if(excludeCollider && this.colliderKey(other)===this.colliderKey(excludeCollider)) return;
      const parent=this.colliderParent(other);
      if(excludeBody && this.bodyKey(parent)===this.bodyKey(excludeBody)) return;
      if(predicate && !predicate(other)) return;
      if(!other.intersectsShape(shape,v3(position),q4(rotation))) return;
      active=callback(other)!==false;
    });
  }
  castCollider(world,source,velocity,{
    excludeCollider=null,excludeBody=null,predicate=null,targetDistance=0,maxToi=1,stopAtPenetration=false
  }={}) {
    this.syncSceneQueries(world);
    let best=null;
    const zero={x:0,y:0,z:0};
    world?.forEachCollider((other)=>{
      if(other.isEnabled?.()===false) return;
      if(this.colliderKey(other)===this.colliderKey(source)) return;
      if(excludeCollider && this.colliderKey(other)===this.colliderKey(excludeCollider)) return;
      const parent=this.colliderParent(other);
      if(excludeBody && this.bodyKey(parent)===this.bodyKey(excludeBody)) return;
      if(predicate && !predicate(other)) return;
      const hit=source.castCollider(v3(velocity),other,zero,targetDistance,maxToi,stopAtPenetration);
      if(!hit) return;
      const colliderKey=this.colliderKey(other);
      if(!best || hit.time_of_impact<best.timeOfImpact) best={colliderKey,timeOfImpact:hit.time_of_impact};
    });
    return best ? {...best,collider:world.getCollider(best.colliderKey)} : null;
  }
  raycast(world,origin,direction,maxDistance,{solid=true,predicate=null}={}) {
    const normalized=normalizedRay(origin,direction,maxDistance);
    if(!normalized)return null;
    this.syncSceneQueries(world);
    const ray=new RAPIER.Ray(v3(normalized.origin),v3(normalized.direction));
    let best=null;
    world?.forEachCollider((collider)=>{
      if(collider.isEnabled?.()===false) return;
      if(predicate && !predicate(collider)) return;
      const toi=collider.castRay(ray,maxDistance,solid);
      if(!Number.isFinite(toi) || toi<0) return;
      const colliderKey=this.colliderKey(collider);
      if(!best || toi<best.timeOfImpact) best={colliderKey,timeOfImpact:toi};
    });
    return best ? {...best,collider:world.getCollider(best.colliderKey)} : null;
  }
  contactPairs(world,source) {
    const pairs=[];
    world.contactPairsWith(source,(other)=>{
      let manifoldCount=0,contactCount=0,activeContactCount=0,minDistance=Infinity,totalImpulse=0,normal=null;
      world.contactPair(source,other,(manifold,flipped)=>{
        manifoldCount+=1;
        const rawNormal=manifold.normal();
        normal=flipped ? [-rawNormal.x,-rawNormal.y,-rawNormal.z] : [rawNormal.x,rawNormal.y,rawNormal.z];
        for(let index=0;index<manifold.numContacts();index++) {
          const distance=manifold.contactDist(index);
          const impulse=Math.abs(manifold.contactImpulse(index)||0);
          contactCount+=1;
          if(distance<=1e-6 || impulse>1e-8) activeContactCount+=1;
          minDistance=Math.min(minDistance,distance);
          totalImpulse+=impulse;
        }
      });
      if(manifoldCount && activeContactCount) pairs.push({
        otherKey:this.colliderKey(other),manifoldCount,contactCount,activeContactCount,
        minDistance:Number.isFinite(minDistance)?minDistance:null,totalImpulse,normal,
        evidenceKind:'solver-contact',impulseAvailable:true
      });
    });
    return pairs.map((pair)=>({...pair,other:world.getCollider(pair.otherKey)}));
  }
  penetrations(world,source,{includeUnknown=false,predicate=null}={}) {
    const sourceSnapshot=this.colliderSnapshot(source);
    const sourceBody=sourceSnapshot?.parent;
    if(!sourceSnapshot) return includeUnknown?[{other:null,distance:null}]:[];
    const hits=[];
    const convex=new Set([RAPIER.ShapeType.Cuboid,RAPIER.ShapeType.Cylinder,RAPIER.ShapeType.Capsule,RAPIER.ShapeType.ConvexPolyhedron]);
    const mesh=RAPIER.ShapeType.TriMesh;
    this.intersectionsWithShape(world,sourceSnapshot.position,sourceSnapshot.rotation,sourceSnapshot.shapeRef,(other)=>{
      const contact=source.contactCollider(other,0);
      if(contact && Number.isFinite(contact.distance) && contact.distance<0) hits.push({otherKey:this.colliderKey(other),distance:contact.distance});
      else if(includeUnknown && (!contact || !Number.isFinite(contact.distance))) hits.push({otherKey:this.colliderKey(other),distance:null});
      return true;
    },{excludeCollider:source,predicate:other=>{
      const otherBody=this.colliderParent(other);
      if(!otherBody || this.bodyKey(otherBody)===this.bodyKey(sourceBody) || (predicate&&!predicate(other))) return false;
      if(includeUnknown){
        const a=sourceSnapshot.shapeRef.type,b=other.shape.type;
        // Rapier can report no hit for unimplemented shape pairs. Never turn
        // that into a verified clear layout (e.g. two concave triangle meshes).
        if(!(convex.has(a)&&(convex.has(b)||b===mesh)||a===mesh&&convex.has(b))){
          hits.push({otherKey:this.colliderKey(other),distance:null}); return false;
        }
      }
      return true;
    }});
    return hits.map((hit)=>({...hit,other:world.getCollider(hit.otherKey)}));
  }
  layoutPenetrationEvidence(world,source,predicate) {
    return this.penetrations(world,source,{includeUnknown:true,predicate});
  }
  shapesIntersect(leftShape,leftPosition,leftRotation,rightShape,rightPosition,rightRotation) {
    return leftShape.intersectsShape(v3(leftPosition),q4(leftRotation),rightShape,v3(rightPosition),q4(rightRotation));
  }

}
