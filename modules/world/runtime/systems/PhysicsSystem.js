import * as THREE from 'three';
import { orderParts, ROOT_PART } from '../../../asset/model/parts.js';

const array3 = (v) => [v.x, v.y, v.z];
const upright = (q) => {
  const upX = 2 * (q.x * q.y - q.z * q.w);
  const upY = 1 - 2 * (q.x * q.x + q.z * q.z);
  const upZ = 2 * (q.y * q.z + q.x * q.w);
  return upY > 0.999 && Math.abs(upX) < 0.02 && Math.abs(upZ) < 0.02;
};
const yaw = (q) => Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.z * q.z));
const boxAabbHalfExtents = (half, q) => {
  const xx = 1 - 2 * (q.y * q.y + q.z * q.z), xy = 2 * (q.x * q.y - q.z * q.w), xz = 2 * (q.x * q.z + q.y * q.w);
  const yx = 2 * (q.x * q.y + q.z * q.w), yy = 1 - 2 * (q.x * q.x + q.z * q.z), yz = 2 * (q.y * q.z - q.x * q.w);
  const zx = 2 * (q.x * q.z - q.y * q.w), zy = 2 * (q.y * q.z + q.x * q.w), zz = 1 - 2 * (q.x * q.x + q.y * q.y);
  return [
    Math.abs(xx) * half.x + Math.abs(xy) * half.y + Math.abs(xz) * half.z,
    Math.abs(yx) * half.x + Math.abs(yy) * half.y + Math.abs(yz) * half.z,
    Math.abs(zx) * half.x + Math.abs(zy) * half.y + Math.abs(zz) * half.z
  ];
};
const cylinderAabbHalfExtents = (radius, halfHeight, q) => {
  const axis = [2 * (q.x * q.y - q.z * q.w), 1 - 2 * (q.x * q.x + q.z * q.z), 2 * (q.y * q.z + q.x * q.w)];
  return axis.map((component) => radius * Math.sqrt(Math.max(0, 1 - component * component)) + halfHeight * Math.abs(component));
};
const capsuleAabbHalfExtents = (radius, halfHeight, q) => {
  const axis = [2 * (q.x * q.y - q.z * q.w), 1 - 2 * (q.x * q.x + q.z * q.z), 2 * (q.y * q.z + q.x * q.w)];
  return axis.map((component) => radius + halfHeight * Math.abs(component));
};
const convexAabb = (vertices, position, rotation) => {
  const q = new THREE.Quaternion(rotation.x, rotation.y, rotation.z, rotation.w);
  const v = new THREE.Vector3();
  const min = new THREE.Vector3(Infinity, Infinity, Infinity);
  const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  for (let i = 0; i < vertices.length; i += 3) {
    v.set(vertices[i], vertices[i + 1], vertices[i + 2]).applyQuaternion(q).add(position);
    min.min(v); max.max(v);
  }
  return { position:min.clone().add(max).multiplyScalar(0.5).toArray(), halfExtents:max.clone().sub(min).multiplyScalar(0.5).toArray() };
};

const navigationObstacleDescriptor=(objectId,partName,i,{shape,position,rotation})=>{
  const id=`${objectId}:${partName}:${i}`;
  if(shape.kind==='box') {
    const exact=upright(rotation);
    return ({
      id,objectId,part:partName,collider:i,shape:'box',sourceShape:'box',quality:exact?'exact-yaw':'conservative-aabb',
      position:array3(position),
      halfExtents:exact?array3(shape.halfExtents):boxAabbHalfExtents(shape.halfExtents,rotation),
      angle:exact?yaw(rotation):0
    });
  } else if(shape.kind==='cylinder') {
    if(upright(rotation)) {
      return ({id,objectId,part:partName,collider:i,shape:'cylinder',sourceShape:'cylinder',quality:'exact-upright',position:[position.x,position.y-shape.halfHeight,position.z],radius:shape.radius,height:shape.halfHeight*2});
    } else {
      return ({id,objectId,part:partName,collider:i,shape:'box',sourceShape:'cylinder',quality:'conservative-aabb',position:array3(position),halfExtents:cylinderAabbHalfExtents(shape.radius,shape.halfHeight,rotation),angle:0});
    }
  } else if(shape.kind==='capsule') {
    const extentY=shape.halfHeight+shape.radius;
    if(upright(rotation)) {
      return ({id,objectId,part:partName,collider:i,shape:'cylinder',sourceShape:'capsule',quality:'conservative-upright',position:[position.x,position.y-extentY,position.z],radius:shape.radius,height:extentY*2});
    } else {
      return ({id,objectId,part:partName,collider:i,shape:'box',sourceShape:'capsule',quality:'conservative-aabb',position:array3(position),halfExtents:capsuleAabbHalfExtents(shape.radius,shape.halfHeight,rotation),angle:0});
    }
  } else if(shape.kind==='convexHull' && shape.vertices?.length) {
    const box=convexAabb(shape.vertices,new THREE.Vector3(position.x,position.y,position.z),rotation);
    return ({id,objectId,part:partName,collider:i,shape:'box',sourceShape:'convexHull',quality:'conservative-aabb',...box,angle:0});
  } else {
    return null;
  }
};

export class PhysicsSystem {
  #watchedColliders = null;
  constructor({ backend } = {}) {
    if (!backend) throw new TypeError('PhysicsSystem requires a physics backend');
    this.backend = backend;
    this.solverEnabled = backend.hasCapability?.('rigid-body') === true;
    this.world = null;
    this.entries = new Map();
    this.colliderProvenance = new Map();
    this.colliderHandles = new Map();
    this.colliderRuntime = new Map();
    this.collisionPairs = new Map();
    this.collisionEvents = [];
    this.collisionGroupBits = new Map();
    this.rootRotation = new THREE.Quaternion();
    this.inverseRootRotation = new THREE.Quaternion();
    this.partWorldRotation = new THREE.Quaternion();
    this.partLocalRotation = new THREE.Quaternion();
    this.rootWorldPosition = new THREE.Vector3();
    this.partWorldPosition = new THREE.Vector3();
    this.partLocalPosition = new THREE.Vector3();
    this.characterController = null;
    this.parentWorldPosition = new THREE.Vector3();
    this.parentWorldRotation = new THREE.Quaternion();
    this.inverseParentWorldRotation = new THREE.Quaternion();
  }

  async init(characterControllerOptions = null) {
    await this.backend.init();
    this.world = this.backend.createWorld();
    this.characterControllerOptions = characterControllerOptions || this.characterControllerOptions || null;
    if (!this.solverEnabled || !this.backend.hasCapability('character-controller')) return this;
    this.characterController=this.backend.createCharacterController(this.world, this.characterControllerOptions || undefined);
    return this;
  }

  setCharacterControllerOptions(options = null) {
    this.characterControllerOptions = options && typeof options === 'object' ? options : null;
    if (!this.world || !this.solverEnabled || !this.backend.hasCapability?.('character-controller')) return this;
    if (this.characterController && this.backend.removeCharacterController) {
      try { this.backend.removeCharacterController(this.world, this.characterController); } catch {}
    }
    this.characterController = this.backend.createCharacterController(this.world, this.characterControllerOptions || undefined);
    return this;
  }

  resetWorld() {
    const previousWorld=this.world;
    const previousController=this.characterController;
    this.solverBoosts?.clear();
    this.entries.clear();
    this.colliderProvenance.clear();
    this.colliderHandles.clear();
    this.colliderRuntime.clear();
    this.#watchedColliders = null;
    this.collisionPairs.clear();
    this.collisionEvents.length=0;
    this.collisionGroupBits.clear();
    this.characterController=null;
    if(previousWorld && previousController) this.backend.removeCharacterController(previousWorld,previousController);
    if(previousWorld) this.backend.dispose(previousWorld);
    this.world=this.backend.createWorld();
    if(this.solverEnabled && this.backend.hasCapability('character-controller')) {
      // Preserve environment KCC options (e.g. cabin autostep); otherwise restore/reset
      // silently reverts to backend defaults and stairs become unwalkable.
      this.characterController=this.backend.createCharacterController(this.world, this.characterControllerOptions || undefined);
    }
    return this;
  }

  runtimeCapabilities() {
    const capabilities=['transform-state','articulation-pose'];
    if (this.backend.hasCapability('collision') && this.backend.hasCapability('scene-query')) capabilities.push('counterfactual-query','collision-events');
    return capabilities;
  }

  hasCapability(capability) {
    return this.backend.hasCapability(capability) || this.runtimeCapabilities().includes(capability);
  }
  runtimeExecutionModes() { return ['render-only']; }
  supportsExecutionMode(mode) {
    return this.backend.supportsExecutionMode(mode) || this.runtimeExecutionModes().includes(mode);
  }
  profile() {
    const backendCapabilities=[...this.backend.capabilities];
    const runtimeCapabilities=this.runtimeCapabilities();
    const backendExecutionModes=[...this.backend.executionModes];
    const runtimeExecutionModes=this.runtimeExecutionModes();
    return {
      identity:this.backend.identity,
      backendCapabilities,
      runtimeCapabilities,
      capabilities:[...new Set([...backendCapabilities,...runtimeCapabilities])],
      backendExecutionModes,
      runtimeExecutionModes,
      executionModes:[...new Set([...backendExecutionModes,...runtimeExecutionModes])],
      qualities:{...this.backend.qualities},
      solverEnabled:this.solverEnabled
    };
  }

  debugSnapshot({ nativeGeometry=true, contacts=true } = {}) {
    const bodies=[];
    const colliders=[];
    const joints=[];
    const contactPairs=[];
    const colliderRefs=[];
    const pushBody=(objectId,partName,body)=>{
      if(!body) return;
      const pose=this.backend.bodyPose(body);
      const motion=this.backend.bodyMotion(body);
      bodies.push({
        objectId,partName,
        bodyType:this.backend.bodyType(body),
        position:pose?.position ? [...pose.position] : null,
        rotation:pose?.rotation ? [...pose.rotation] : null,
        sleeping:motion?.sleeping ?? null,
        linearVelocity:motion?.linearVelocity ? [...motion.linearVelocity] : null,
        angularVelocity:motion?.angularVelocity ? [...motion.angularVelocity] : null,
        linearSpeed:Number.isFinite(motion?.linearSpeed) ? motion.linearSpeed : null,
        angularSpeed:Number.isFinite(motion?.angularSpeed) ? motion.angularSpeed : null
      });
      for(const [colliderIndex,collider] of this.backend.colliders(body).entries()) {
        const snapshot=this.backend.colliderSnapshot(collider);
        if(!snapshot) continue;
        const record={
          objectId,partName,colliderIndex,
          position:[snapshot.position.x,snapshot.position.y,snapshot.position.z],
          rotation:[snapshot.rotation.x,snapshot.rotation.y,snapshot.rotation.z,snapshot.rotation.w],
          shape:structuredClone(snapshot.shape),
          provenance:this.provenanceOfCollider(collider)
        };
        colliders.push(record);
        colliderRefs.push({key:this.backend.colliderKey(collider),collider,record});
      }
    };
    for(const [objectId,entry] of this.entries) {
      pushBody(objectId,ROOT_PART,entry.body);
      for(const [partName,part] of entry.parts) {
        pushBody(objectId,partName,part.body);
        if(part.joint) {
          const articulation=this.getArticulationState(objectId,partName);
          const pose=this.backend.bodyPose(part.body);
          const localAxis=part.spec?.joint?.axis ? [...part.spec.joint.axis] : null;
          const localAnchor=part.spec?.joint?.childAnchor ? [...part.spec.joint.childAnchor] : [0,0,0];
          let worldAxis=null,worldAnchor=null;
          if(pose?.position && pose?.rotation) {
            const rotation=new THREE.Quaternion(...pose.rotation);
            worldAnchor=new THREE.Vector3(...localAnchor).applyQuaternion(rotation).add(new THREE.Vector3(...pose.position)).toArray();
            if(localAxis) worldAxis=new THREE.Vector3(...localAxis).applyQuaternion(rotation).normalize().toArray();
          }
          joints.push({
            objectId,partName,
            jointType:part.spec?.joint?.type || articulation?.jointType || null,
            axis:localAxis,
            limits:part.spec?.joint?.limits ? [...part.spec.joint.limits] : null,
            parentAnchor:part.spec?.joint?.parentAnchor ? [...part.spec.joint.parentAnchor] : null,
            childAnchor:localAnchor,
            worldAxis,worldAnchor,
            coordinate:Number.isFinite(articulation?.coordinate) ? articulation.coordinate : null
          });
        }
      }
    }
    if(contacts && this.world && this.backend.hasCapability("collision")) {
      const seen=new Set();
      for(const source of colliderRefs) {
        for(const pair of this.backend.contactPairs(this.world,source.collider)) {
          const targetKey=this.backend.colliderKey(pair.other);
          const key=[String(source.key),String(targetKey)].sort().join(":");
          if(seen.has(key)) continue;
          seen.add(key);
          const targetSnapshot=this.backend.colliderSnapshot(pair.other);
          if(!targetSnapshot) continue;
          const targetPosition=[targetSnapshot.position.x,targetSnapshot.position.y,targetSnapshot.position.z];
          const anchor=source.record.position.map((value,index)=>(value+targetPosition[index])/2);
          contactPairs.push({
            source:source.record.provenance || {kind:"object",objectId:source.record.objectId,partName:source.record.partName,colliderIndex:source.record.colliderIndex},
            target:this.provenanceOfCollider(pair.other) || {kind:"unknown",colliderIndex:null},
            sourcePosition:[...source.record.position],
            targetPosition,
            anchor,
            anchorKind:"collider-midpoint",
            normal:Array.isArray(pair.normal) ? [...pair.normal] : null,
            minDistance:Number.isFinite(pair.minDistance) ? pair.minDistance : null,
            totalImpulse:Number.isFinite(pair.totalImpulse) ? pair.totalImpulse : null,
            evidenceKind:pair.evidenceKind || "contact",
            impulseAvailable:pair.impulseAvailable===true
          });
        }
      }
    }
    const backend=this.backend.debugSnapshot(this.world,{nativeGeometry}) || {};
    return {
      schemaVersion:1,
      source:"physics",
      backend:this.backend.identity,
      bodies,colliders,joints,contacts:contactPairs,
      nativeGeometry:backend.nativeGeometry || null,
      nativeGeometryAvailable:backend.nativeGeometryAvailable ?? Boolean(backend.nativeGeometry),
      metrics:{...(backend.metrics || {}),bodyCount:bodies.length,colliderCount:colliders.length,jointCount:joints.length,contactPairCount:contactPairs.length}
    };
  }

  // Narrow-phase contact for each distinct physical part pair, not just objects.
  // Keeps articulated body provenance; does not allocate a full debug snapshot.
  contactPartPairs(objectIds) {
    if(!this.world||!this.backend.hasCapability('collision'))return [];
    const allowed=new Set(objectIds);
    const seen=new Set(),result=[];
    for(const id of allowed) {
      const entry=this.entries.get(id);
      if(!entry)continue;
      for(const body of [entry.body,...[...entry.parts.values()].map(part=>part.body)]) {
        if(!body)continue;
        for(const collider of this.backend.colliders(body)) {
          const source=this.provenanceOfCollider(collider);
          if(source?.kind!=='object')continue;
          for(const pair of this.backend.contactPairs(this.world,collider)) {
            const target=this.provenanceOfCollider(pair.other);
            if(target?.kind!=='object'||source.objectId===target.objectId
              ||!allowed.has(target.objectId))continue;
            const [left,right]=[source,target].sort((a,b)=>
              a.objectId.localeCompare(b.objectId)||a.partName.localeCompare(b.partName));
            const key=[left.objectId,left.partName,right.objectId,right.partName].join('|');
            if(seen.has(key))continue;
            seen.add(key);
            result.push({
              sourceId:left.objectId,sourcePartName:left.partName,
              targetId:right.objectId,targetPartName:right.partName,
              evidenceKind:'physics-contact'
            });
          }
        }
      }
    }
    return result;
  }

  contactObjectPairs(objectIds) {
    const seen=new Set(),result=[];
    for(const pair of this.contactPartPairs(objectIds)){
      const key=pair.sourceId+'|'+pair.targetId;
      if(seen.has(key))continue;
      seen.add(key);
      result.push({sourceId:pair.sourceId,targetId:pair.targetId,evidenceKind:'physics-contact'});
    }
    return result;
  }

  addEnvironment(colliders = [], { id = '$environment', collision = null, sensor = false, collisionEvents = false } = {}) {
    if (!this.solverEnabled) return null;
    const body=this.backend.createBody(this.world,{type:'fixed'});
    this.addColliders(body,colliders,{collision,sensor,collisionEvents,provenance:{kind:'environment',environmentId:id}});
    return body;
  }

  addFloor() {
    return this.addEnvironment([{ shape:'box', halfExtents:[5, 0.1, 4], translation:[0, -0.1, 0] }]);
  }

  setEnvironmentPose(body, pose) {
    if (!this.solverEnabled || !body) return false;
    this.backend.setBodyPose(body, pose);
    return true;
  }

  _collisionBit(name) {
    if(this.collisionGroupBits.has(name)) return this.collisionGroupBits.get(name);
    if(this.collisionGroupBits.size>=16) throw new Error('Physics collision groups exceed Rapier-compatible limit of 16');
    const bit=1 << this.collisionGroupBits.size;
    this.collisionGroupBits.set(name,bit);
    return bit;
  }

  _compileCollisionFilter(collision) {
    if(!collision) return null;
    let membership=0,filter=0;
    for(const name of collision.groups || []) membership|=this._collisionBit(name);
    for(const name of collision.collidesWith || []) filter|=this._collisionBit(name);
    return {membership:membership & 0xffff,filter:filter & 0xffff};
  }

  _collisionPairAllowed(leftRuntime,rightRuntime) {
    const left=leftRuntime?.collisionFilter || {membership:0xffff,filter:0xffff};
    const right=rightRuntime?.collisionFilter || {membership:0xffff,filter:0xffff};
    return (left.membership & right.filter)!==0 && (right.membership & left.filter)!==0;
  }

  addColliders(body,colliders=[],{mass,friction,restitution,sensor=false,collisionEvents=false,collision=null,provenance=null}={}) {
    if (!this.solverEnabled || !body || !this.backend.hasCapability('collision')) return [];
    const collisionFilter=this._compileCollisionFilter(collision);
    const created=this.backend.createColliders(this.world,body,colliders,{mass,friction,restitution});
    this.backend.setBodyCollisionFilter(body,collisionFilter);
    this.#watchedColliders = null;
    created.forEach((collider,colliderIndex)=>{
      const key=this.backend.colliderKey(collider);
      this.colliderHandles.set(key,collider);
      if(provenance) this.colliderProvenance.set(key,{...provenance,colliderIndex});
      this.colliderRuntime.set(key,{sensor:Boolean(sensor),collisionEvents:Boolean(collisionEvents),collisionFilter});
    });
    if(sensor) this.backend.setBodySensor(body,true);
    return created;
  }

  unregisterBodyColliders(body) {
    if (!body) return;
    this.#watchedColliders = null;
    for(const collider of this.backend.colliders(body)) {
      const key=this.backend.colliderKey(collider);
      this.colliderProvenance.delete(key);
      this.colliderHandles.delete(key);
      this.colliderRuntime.delete(key);
    }
  }

  provenanceOfCollider(collider) {
    if (!collider) return null;
    const owner=this.colliderProvenance.get(this.backend.colliderKey(collider));
    return owner ? structuredClone(owner) : null;
  }

  addObject(id, manifest, object) {
    if (!this.solverEnabled) return this.addTransformState(id, manifest, object);
    const createdBodies = [];
    try {
      const worldPos = new THREE.Vector3();
      const worldRot = new THREE.Quaternion();
      object.getWorldPosition(worldPos);
      object.getWorldQuaternion(worldRot);
      const body=this.backend.createBody(this.world,{
        type:manifest.physics?.body || 'fixed', position:worldPos, rotation:worldRot,
        canSleep:manifest.physics?.canSleep ?? true, lockTranslation:manifest.physics?.lockTranslation, lockRotation:manifest.physics?.lockRotation
      });
      createdBodies.push(body);
      this.addColliders(body,manifest.physics?.colliders,{...manifest.physics,provenance:{kind:'object',objectId:id,partName:ROOT_PART}});
      this.backend.setBodyDynamics(body,manifest.physics || {});
      if(manifest.physics?.ccd != null) this.backend.setBodyCcd(body,manifest.physics.ccd);

      const entry = { body, root: object, rootSpec:manifest.physics || {}, nativeNavigation:manifest.nativeNavigation===true, nativeArticulation:manifest.nativeArticulation===true, parts: new Map(), lastPosition: worldPos.clone(), lastRotation: worldRot.clone() };
      // Only links in a serial native assembly need stronger constraint
      // convergence; independent root joints keep their existing sleep policy.
      const coupledNative=new Set();
      if(entry.nativeArticulation)for(const [name,part] of Object.entries(manifest.parts||{})){
        if(part.parent&&part.parent!==ROOT_PART){coupledNative.add(name);let parent=part.parent;
          while(parent&&parent!==ROOT_PART&&!coupledNative.has(parent)){coupledNative.add(parent);parent=manifest.parts[parent]?.parent;}}
      }
      const bodies = new Map([[ROOT_PART, body]]);
      for (const [partName, part] of orderParts(manifest.parts || {})) {
        if (!part.physics || !part.joint) continue;
        const node = object.getObjectByName(part.node);
        if (!node) continue;
        const parentName = part.parent || ROOT_PART;
        const parentBody = bodies.get(parentName);
        if (!parentBody) throw new Error(`Part parent body not available: ${partName} -> ${parentName}`);

        const partWorld = new THREE.Vector3();
        const partRotation = new THREE.Quaternion();
        node.getWorldPosition(partWorld);
        node.getWorldQuaternion(partRotation);
        const child=this.backend.createBody(this.world,{
          type:part.physics.body || 'dynamic', position:partWorld, rotation:partRotation,
          canSleep:coupledNative.has(partName)?false:(part.physics?.canSleep ?? true), additionalSolverIterations:coupledNative.has(partName)?12:0, lockTranslation:part.physics?.lockTranslation, lockRotation:part.physics?.lockRotation
        });
        createdBodies.push(child);
        this.addColliders(child,part.physics.colliders,{...part.physics,provenance:{kind:'object',objectId:id,partName}});
        this.backend.setBodyDynamics(child,part.physics);
        if(part.physics?.ccd != null) this.backend.setBodyCcd(child,part.physics.ccd);

        const joint=this.backend.createJoint(this.world,part,parentBody,child);
        bodies.set(partName, child);
        entry.parts.set(partName, { body: child, joint, node, spec: part, parentName, restLocalRotation:node.quaternion.clone(), restLocalPosition:node.position.clone(), lastLocalRotation: node.quaternion.clone(), lastLocalPosition: node.position.clone() });
      }

      this.entries.set(id, entry);
      return entry;
    } catch (error) {
      for (const body of createdBodies.reverse()) {
        try { this.unregisterBodyColliders(body); this.backend.removeBody(this.world,body); } catch {}
      }
      throw error;
    }
  }

  addTransformState(id, manifest, object) {
    object.updateMatrixWorld(true);
    const worldPos = new THREE.Vector3();
    const worldRot = new THREE.Quaternion();
    object.getWorldPosition(worldPos);
    object.getWorldQuaternion(worldRot);
    const entry = {
      body:null,
      root:object,
      rootSpec:manifest.physics || {},
      parts:new Map(),
      lastPosition:worldPos.clone(),
      lastRotation:worldRot.clone(),
      held:false,
      transformOnly:true
    };
    for (const [partName, part] of orderParts(manifest.parts || {})) {
      if (!part.joint) continue;
      const node = object.getObjectByName(part.node);
      if (!node) continue;
      entry.parts.set(partName, {
        body:null,
        joint:null,
        node,
        spec:part,
        parentName:part.parent || ROOT_PART,
        restLocalRotation:node.quaternion.clone(),
        restLocalPosition:node.position.clone(),
        lastLocalRotation:node.quaternion.clone(),
        lastLocalPosition:node.position.clone()
      });
    }
    this.entries.set(id, entry);
    return entry;
  }

  setPosition(id, position) {
    const entry = this.entries.get(id);
    if (!entry) return;
    const next = new THREE.Vector3(...position);
    if (!entry.body) {
      if (entry.root.parent) {
        entry.root.parent.updateWorldMatrix(true, false);
        entry.root.position.copy(entry.root.parent.worldToLocal(next.clone()));
      } else entry.root.position.copy(next);
      entry.root.updateMatrixWorld(true);
      entry.lastPosition.copy(next);
      return true;
    }
    const delta = next.clone().sub(entry.lastPosition);
    this.backend.setBodyPose(entry.body,{position});
    this.backend.clearBodyMotion(entry.body,{linear:true,angular:false,wake:true});
    for (const { body } of entry.parts.values()) {
      this.backend.translateBody(body,delta.toArray(),{clearLinearVelocity:true,wake:true});
    }
    entry.lastPosition.copy(next);
  }

  canFreeze(id) {
    const entry=this.entries.get(id);
    if(!entry?.body || entry.held)return false;
    return Boolean(entry.frozenBodies) || [entry,...entry.parts.values()].some(part=>this.backend.bodyType(part.body)==='dynamic');
  }

  setFrozen(id,frozen) {
    const entry=this.entries.get(id);
    if(!entry?.body || entry.held)return false;
    if(frozen){
      if(entry.frozenBodies)return true;
      const bodies=[entry,...entry.parts.values()].map(part=>part.body)
        .filter(body=>this.backend.bodyType(body)==='dynamic');
      if(!bodies.length)return false;
      for(const body of bodies){
        this.backend.clearBodyMotion(body,{wake:true});
        this.backend.setBodyType(body,'kinematic');
      }
      entry.frozenBodies=bodies;
    }else{
      if(!entry.frozenBodies)return false;
      for(const body of entry.frozenBodies){
        this.backend.setBodyType(body,'dynamic');
        this.backend.clearBodyMotion(body,{wake:true});
      }
      delete entry.frozenBodies;
    }
    return true;
  }

  beginTransform(id) {
    const entry = this.entries.get(id);
    if (!entry) return;
    if (!entry.body) { entry.transforming = true; return true; }
    entry.originalType=this.backend.bodyType(entry.body);
    this.backend.setBodyType(entry.body,'kinematic');
    for (const part of entry.parts.values()) {
      part.originalType=this.backend.bodyType(part.body);
      this.backend.setBodyType(part.body,'kinematic');
    }
  }

  syncTransform(id, object) {
    const entry = this.entries.get(id);
    if (!entry) return;
    object.updateMatrixWorld(true);
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    object.getWorldPosition(p);
    object.getWorldQuaternion(q);
    if (!entry.body) {
      entry.lastPosition.copy(p);
      entry.lastRotation.copy(q);
      for (const part of entry.parts.values()) {
        part.lastLocalPosition.copy(part.node.position);
        part.lastLocalRotation.copy(part.node.quaternion);
      }
      return true;
    }
    this.backend.setBodyPose(entry.body,{position:p,rotation:q});
    entry.lastPosition.copy(p);
    entry.lastRotation.copy(q);
    for (const part of entry.parts.values()) {
      const pp = new THREE.Vector3();
      const pq = new THREE.Quaternion();
      part.node.getWorldPosition(pp);
      part.node.getWorldQuaternion(pq);
      this.backend.setBodyPose(part.body,{position:pp,rotation:pq});
    }
  }

  endTransform(id) {
    const entry = this.entries.get(id);
    if (!entry) return;
    if (!entry.body) { delete entry.transforming; return true; }
    if (entry.originalType != null) this.backend.setBodyType(entry.body,entry.originalType);
    delete entry.originalType;
    for (const part of entry.parts.values()) {
      if (part.originalType != null) this.backend.setBodyType(part.body,part.originalType);
      delete part.originalType;
      this.backend.wakeBody(part.body);
    }
  }

  removeObject(id) {
    this.solverBoosts?.delete(id);
    const entry = this.entries.get(id);
    if (!entry) return false;
    if (!entry.body) { this.entries.delete(id); return true; }
    for (const part of entry.parts.values()) {
      this.unregisterBodyColliders(part.body);
      this.backend.removeBody(this.world,part.body);
    }
    this.unregisterBodyColliders(entry.body);
    this.backend.removeBody(this.world,entry.body);
    this.entries.delete(id);
    return true;
  }

  setHeld(id, held) {
    const entry = this.entries.get(id);
    if (!entry) return false;
    if (!entry.body) { entry.held = Boolean(held); return true; }
    if (held) {
      if (entry.heldOriginalType == null) entry.heldOriginalType=this.backend.bodyType(entry.body);
      entry.held=true;
      this.backend.setBodyType(entry.body,'kinematic');
      this.backend.clearBodyMotion(entry.body,{wake:true});
    } else {
      entry.held=false;
      this.backend.setBodyType(entry.body,entry.heldOriginalType ?? 'dynamic');
      this.backend.clearBodyMotion(entry.body,{wake:true});
      delete entry.heldOriginalType;
    }
    return true;
  }

  setHeldTarget(id, target, rotation = null) {
    const entry = this.entries.get(id);
    const body = entry?.body;
    if (!entry) return false;
    if (!body) return this.setHeldPose(id, target, rotation);
    this.backend.setBodyPose(body,{position:target,rotation,next:true});
    return true;
  }

  setHeldPose(id, position, rotation = null) {
    const entry = this.entries.get(id);
    if (!entry) return false;
    if (entry.body) {
      this.backend.setBodyPose(entry.body,{position,rotation});
    }
    if (entry.root.parent) {
      entry.root.parent.updateWorldMatrix(true, false);
      entry.root.position.copy(entry.root.parent.worldToLocal(new THREE.Vector3(...position)));
    } else entry.root.position.fromArray(position);
    entry.lastPosition.fromArray(position);
    if (rotation) {
      entry.lastRotation.fromArray(rotation);
      if (entry.root.parent) {
        entry.root.parent.getWorldQuaternion(this.parentWorldRotation);
        entry.root.quaternion.copy(this.parentWorldRotation.invert()).multiply(entry.lastRotation);
      } else {
        entry.root.quaternion.copy(entry.lastRotation);
      }
    }
    entry.root.updateMatrixWorld(true);
    return true;
  }

  anchorPose(id, anchor, { next = false } = {}) {
    const entry = this.entries.get(id);
    const body = entry?.body;
    if (!entry || !anchor?.translation) return null;
    let position;
    let rotation;
    if (body) {
      const pose=this.backend.bodyPose(body,{next});
      position=new THREE.Vector3(...pose.position);
      rotation=new THREE.Quaternion(...pose.rotation);
    } else {
      entry.root.updateWorldMatrix(true, false);
      position = new THREE.Vector3();
      rotation = new THREE.Quaternion();
      entry.root.getWorldPosition(position);
      entry.root.getWorldQuaternion(rotation);
    }
    const local = new THREE.Vector3(...anchor.translation).applyQuaternion(rotation);
    const anchorPosition = position.clone().add(local);
    const localRotation = new THREE.Quaternion(...(anchor.rotation || [0,0,0,1]));
    const worldRotation = rotation.clone().multiply(localRotation).normalize();
    return { position:anchorPosition.toArray(), rotation:worldRotation.toArray() };
  }

  checkManifestPose(manifest, targetPosition, { excludeIds = [], quaternion = [0,0,0,1] } = {}) {
    if (!this.backend.hasCapability('collision')) return {checked:false,clear:false,reason:'PHYSICS_CAPABILITY_UNAVAILABLE',capability:'collision'};
    const colliders=manifest?.physics?.colliders || [];
    if (!colliders.length) return {checked:false,clear:false,reason:'ROOT_COLLIDER_UNAVAILABLE'};
    const excluded=new Set(excludeIds);
    const blockedBy=new Set();
    const shapeFor=(spec)=>{
      return this.backend.createQueryShape(spec);
    };
    this.backend.syncSceneQueries(this.world);
    for(let i=0;i<colliders.length;i++) {
      const spec=colliders[i],shape=shapeFor(spec);
      if (!shape) return {checked:false,clear:false,reason:'ROOT_COLLIDER_UNSUPPORTED',collider:i,shape:spec.shape || null};
      const local=spec.translation || [0,0,0];
      const rootRotation=new THREE.Quaternion(...quaternion).normalize();
      const position=new THREE.Vector3(...local).applyQuaternion(rootRotation).add(new THREE.Vector3(...targetPosition));
      const rotation=rootRotation.clone().multiply(new THREE.Quaternion(...(spec.rotation || [0,0,0,1]))).normalize();
      try {
        this.backend.intersectionsWithShape(this.world,position,rotation,shape,(other)=>{
          const provenance=this.provenanceOfCollider(other);
          if (provenance?.kind==='object' && excluded.has(provenance.objectId)) return true;
          blockedBy.add(provenance?.kind==='environment' ? `environment:${provenance.environmentId || '$environment'}`
            : provenance?.kind==='object' ? `object:${provenance.objectId}:${provenance.partName || ROOT_PART}` : '$unknown');
          return false;
        });
      } finally {
        this.backend.disposeQueryShape(shape);
      }
      if (blockedBy.size) return {checked:true,clear:false,blockedBy:[...blockedBy].sort(),coverage:Object.keys(manifest.parts || {}).length?'root-only':'full-root'};
    }
    return {checked:true,clear:true,blockedBy:[],coverage:Object.keys(manifest.parts || {}).length?'root-only':'full-root'};
  }

  checkBodyPose(id, targetPosition, targetRotation = null, { excludeIds = [] } = {}) {
    if (!this.backend.hasCapability('collision')) return {clear:false,code:'PHYSICS_CAPABILITY_UNAVAILABLE',capability:'collision'};
    const entry = this.entries.get(id);
    if (!entry || entry.parts.size) return { clear:false, code:'CARRY_BODY_UNSUPPORTED' };
    const bodyPose=this.backend.bodyPose(entry.body);
    const bodyRotation=new THREE.Quaternion(...bodyPose.rotation);
    const nextRotation = targetRotation ? new THREE.Quaternion(...targetRotation) : bodyRotation.clone();
    const targetBody = new THREE.Vector3(...targetPosition);
    const excluded = new Set([id, ...excludeIds]);
    const filter=this.#colliderFilterExcluding(excluded);

    this.backend.syncSceneQueries(this.world);
    const bodyColliders=this.backend.colliders(entry.body);
    for (let i=0;i<bodyColliders.length;i++) {
      const collider=bodyColliders[i];
      const snapshot=this.backend.colliderSnapshot(collider);
      const spec = entry.rootSpec.colliders?.[i] || {};
      if (!['box','cylinder','capsule'].includes(spec.shape)) return { clear:false, code:'CARRY_COLLIDER_UNSUPPORTED', collider:i, shape:spec.shape || null };
      const local = new THREE.Vector3(...(spec.translation || [0,0,0]));
      const targetCenter = local.applyQuaternion(nextRotation).add(targetBody);
      let overlap = null;
      const colliderRotation=nextRotation.clone().multiply(new THREE.Quaternion(...(spec.rotation || [0,0,0,1])));
      this.backend.intersectionsWithShape(this.world,targetCenter,colliderRotation,snapshot.shapeRef,(other)=>{
        const parent=this.backend.colliderParent(other);
        const owner=parent ? this.ownerOfBody(parent) : null;
        if (owner && excluded.has(owner.id)) return true;
        overlap = owner?.id || '$environment';
        return false;
      },{excludeCollider:collider,excludeBody:entry.body,predicate:filter});
      if (overlap) return { clear:false, code:'CARRY_TARGET_BLOCKED', collider:i, blockedBy:[overlap] };
    }
    return { clear:true };
  }

  checkBodyMotion(id, targetPosition, targetRotation = null, { excludeIds = [] } = {}) {
    if (!this.backend.hasCapability('collision')) return {clear:false,code:'PHYSICS_CAPABILITY_UNAVAILABLE',capability:'collision'};
    const entry = this.entries.get(id);
    if (!entry || entry.parts.size) return { clear:false, code:'CARRY_BODY_UNSUPPORTED' };
    const bodyPose=this.backend.bodyPose(entry.body);
    const bodyRotation=new THREE.Quaternion(...bodyPose.rotation);
    const nextRotation = targetRotation ? new THREE.Quaternion(...targetRotation) : bodyRotation.clone();
    const targetBody = new THREE.Vector3(...targetPosition);
    const blockedBy = new Set();
    const excluded = new Set([id, ...excludeIds]);
    const filter=this.#colliderFilterExcluding(excluded);

    this.backend.syncSceneQueries(this.world);
    const bodyColliders=this.backend.colliders(entry.body);
    for (let i=0;i<bodyColliders.length;i++) {
      const collider=bodyColliders[i];
      const snapshot=this.backend.colliderSnapshot(collider);
      const spec = entry.rootSpec.colliders?.[i] || {};
      if (!['box','cylinder','capsule'].includes(spec.shape)) return { clear:false, code:'CARRY_COLLIDER_UNSUPPORTED', collider:i, shape:spec.shape || null };
      const local = new THREE.Vector3(...(spec.translation || [0,0,0]));
      const targetCenter = local.applyQuaternion(nextRotation).add(targetBody);
      const delta=targetCenter.clone().sub(new THREE.Vector3(snapshot.position.x,snapshot.position.y,snapshot.position.z));
      if (delta.lengthSq() > 1e-12) {
        const hit=this.backend.castCollider(this.world,collider,delta.toArray(),{
          excludeCollider:collider,excludeBody:entry.body,predicate:filter,
          targetDistance:0,maxToi:1,stopAtPenetration:false
        });
        if(hit) {
          const parent=this.backend.colliderParent(hit.collider);
          const owner=parent ? this.ownerOfBody(parent) : null;
          blockedBy.add(owner?.id || '$environment');
          return {clear:false,code:'CARRY_SWEEP_BLOCKED',collider:i,blockedBy:[...blockedBy],toi:hit.timeOfImpact};
        }
      }
    }
    return this.checkBodyPose(id,targetPosition,targetRotation,{excludeIds});
  }

  cancelCharacterMovement(id) {
    if (!this.backend.hasCapability('character-controller')) return false;
    const body = this.entries.get(id)?.body;
    if (!body) return false;
    return this.backend.cancelCharacterMovement(body);
  }

  getPosition(id) {
    const entry = this.entries.get(id);
    const pose=entry?.body ? this.backend.bodyPose(entry.body) : null;
    if (pose) return [...pose.position];
    if (!entry?.root) return null;
    entry.root.updateWorldMatrix(true, false);
    const world = new THREE.Vector3();
    entry.root.getWorldPosition(world);
    return world.toArray();
  }

  getRotation(id) {
    const entry = this.entries.get(id);
    const pose=entry?.body ? this.backend.bodyPose(entry.body) : null;
    if (pose) return [...pose.rotation];
    if (!entry?.root) return null;
    entry.root.updateWorldMatrix(true, false);
    const world = new THREE.Quaternion();
    entry.root.getWorldQuaternion(world);
    return world.toArray();
  }

  // Portable body checkpoint, not an exact snapshot of the solver/contact caches.
  captureState() {
    return Array.from(this.entries.keys(), id => this.captureObjectState(id));
  }

  captureObjectState(id) {
    const entry = this.entries.get(id);
    if (!entry) return null;
    const capture = (body, node) => ({
      position:node.position.toArray(), rotation:node.quaternion.toArray(),
      ...(body ? {
        type:this.backend.bodyType(body),
        pose:this.backend.bodyPose(body),
        motion:this.backend.bodyMotion(body),
        ...(this.backend.bodyType(body) === 'kinematic' ? { nextPose:this.backend.bodyPose(body, { next:true }) } : {})
      } : {})
    });
    return {
      id,
      root:capture(entry.body, entry.root),
      held:entry.held === true,
      heldOriginalType:entry.heldOriginalType ?? null,
      parts:[...entry.parts].map(([name, part]) => ({
        name, ...capture(part.body, part.node), motorTarget:part.motorTarget ?? null
      }))
    };
  }

  captureArticulationPose(id) {
    const entry = this.entries.get(id);
    return entry ? [...entry.parts].map(([partName,part]) => ({ partName,
      position:part.node.position.toArray(), quaternion:part.node.quaternion.toArray(), motorTarget:part.motorTarget ?? null })) : [];
  }

  // Save/history restoration only. Live manipulation never calls this method.
  restoreArticulationPose(id, poses) {
    const entry = this.entries.get(id);
    if (!entry) throw new Error('ARTICULATION_PHYSICS_UNAVAILABLE');
    const checkpoint = this.captureObjectState(id);
    for (const pose of poses) {
      const part = entry.parts.get(pose.partName);
      if (!part) throw new Error('ARTICULATION_PART_NOT_FOUND');
      const limits = part.spec.joint.limits;
      if (pose.motorTarget != null && limits && (pose.motorTarget < limits[0] || pose.motorTarget > limits[1])) throw new Error('JOINT_LIMIT_EXCEEDED');
      part.node.position.fromArray(pose.position); part.node.quaternion.fromArray(pose.quaternion);
    }
    entry.root.updateMatrixWorld(true);
    for (const pose of poses) {
      const part = entry.parts.get(pose.partName), value = checkpoint.parts.find(item => item.name === pose.partName);
      value.position = pose.position; value.rotation = pose.quaternion; value.motorTarget = pose.motorTarget;
      if (value.pose) value.pose = { position:part.node.getWorldPosition(new THREE.Vector3()).toArray(), rotation:part.node.getWorldQuaternion(new THREE.Quaternion()).toArray() };
    }
    this.restoreObjectState(id, checkpoint);
  }

  restoreState(state) {
    for (const item of state) this.restoreObjectState(item.id, item);
  }

  restoreObjectState(id, item) {
    if (id !== item.id) throw new Error("Physics checkpoint id mismatch");
    const restore = (body, node, value) => {
      node.position.fromArray(value.position);
      node.quaternion.fromArray(value.rotation);
      node.updateMatrixWorld(true);
      if (!body) return;
      if (this.backend.bodyType(body) !== value.type) this.backend.setBodyType(body, value.type);
      this.backend.setBodyPose(body, { ...value.pose, wake:false });
      if (value.nextPose) this.backend.setBodyPose(body, { ...value.nextPose, next:true, wake:false });
      if (value.motion && value.type === 'dynamic') {
        this.backend.setBodyMotion(body, { ...value.motion, wake:false });
        if (value.motion.sleeping) this.backend.sleepBody(body);
        else this.backend.wakeBody(body);
      }
    };
    const entry = this.entries.get(item.id);
    if (!entry) throw new Error(`Physics checkpoint object missing: ${item.id}`);
    entry.held = item.held;
    if (item.heldOriginalType == null) delete entry.heldOriginalType;
    else entry.heldOriginalType = item.heldOriginalType;
    restore(entry.body, entry.root, item.root);
    entry.root.getWorldPosition(entry.lastPosition);
    entry.root.getWorldQuaternion(entry.lastRotation);
    for (const value of item.parts) {
      const part = entry.parts.get(value.name);
      if (!part) throw new Error(`Physics checkpoint part missing: ${item.id}:${value.name}`);
      if (part.joint && part.spec.joint.type !== 'fixed') {
        this.backend.setJointTarget(part.joint, value.motorTarget, part.spec.joint.motor || {});
      }
      part.motorTarget = value.motorTarget;
      restore(part.body, part.node, value);
      part.lastLocalPosition.copy(part.node.position);
      part.lastLocalRotation.copy(part.node.quaternion);
    }
  }

  getMotion(id, { partName = ROOT_PART } = {}) {
    const entry = this.entries.get(id);
    const body = partName===ROOT_PART ? entry?.body : entry?.parts.get(partName)?.body;
    if (!entry) return null;
    if (!body) return {
      sleeping:true,
      linearVelocity:[0,0,0],
      angularVelocity:[0,0,0],
      linearSpeed:0,
      angularSpeed:0,
      source:'transform-state'
    };
    return this.backend.bodyMotion(body);
  }

  /** Solver-space bounds for registered native or managed root colliders. */
  manipulationBounds(id,partName=ROOT_PART) {
    const entry=this.entries.get(id),body=partName===ROOT_PART?entry?.body:entry?.parts.get(partName)?.body;
    if(!body)return null;
    const bounds=new THREE.Box3();
    for(const collider of this.backend.colliders(body)){
      const {shape,position,rotation}=this.backend.colliderSnapshot(collider);
      let half,center=array3(position);
      if(shape.kind==='box')half=boxAabbHalfExtents(shape.halfExtents,rotation);
      else if(shape.kind==='cylinder')half=cylinderAabbHalfExtents(shape.radius,shape.halfHeight,rotation);
      else if(shape.kind==='capsule')half=capsuleAabbHalfExtents(shape.radius,shape.halfHeight,rotation);
      else if(shape.kind==='convexHull'&&shape.vertices?.length){
        const box=convexAabb(shape.vertices,new THREE.Vector3(...center),rotation);
        center=box.position;half=box.halfExtents;
      }else return null;
      if(![...center,...half].every(Number.isFinite))return null;
      bounds.expandByPoint(new THREE.Vector3(...center.map((n,i)=>n-half[i])));
      bounds.expandByPoint(new THREE.Vector3(...center.map((n,i)=>n+half[i])));
    }
    if(bounds.isEmpty())return null;
    return {id,min:bounds.min.toArray(),max:bounds.max.toArray(),
      center:bounds.getCenter(new THREE.Vector3()).toArray(),size:bounds.getSize(new THREE.Vector3()).toArray()};
  }

  manipulationBody(id, partName = ROOT_PART, { contacts = false } = {}) {
    const entry = this.entries.get(id);
    const part = partName === ROOT_PART ? null : entry?.parts.get(partName);
    const body = part ? part.body : partName === ROOT_PART ? entry?.body : null;
    const spec = part ? part.spec.physics : entry?.rootSpec;
    const colliders = body ? this.backend.colliders(body) : [];
    const contactCandidates = (contacts ? colliders : []).map(collider => {
      const snapshot = this.backend.colliderSnapshot(collider), shape = snapshot.shape;
      let vertexRadius = 0;
      if (shape.vertices) for (let i=0;i<shape.vertices.length;i+=3) vertexRadius = Math.max(vertexRadius,Math.hypot(shape.vertices[i],shape.vertices[i+1],shape.vertices[i+2]));
      const radius = shape.kind === 'box' ? Math.hypot(...array3(shape.halfExtents))
        : shape.kind === 'cylinder' ? Math.hypot(shape.radius,shape.halfHeight)
        : shape.kind === 'capsule' ? shape.radius+shape.halfHeight
        : shape.vertices ? vertexRadius : null;
      return { center:array3(snapshot.position), radius };
    }).filter(candidate => Number.isFinite(candidate.radius) && candidate.radius > 0);
    return { registered: Boolean(body), body: body ? this.backend.bodyType(body) : null,
      joint: Boolean(part?.joint), mass: spec?.mass ?? null,
      colliderCount:colliders.length, contactCandidates,
      lockTranslation:spec?.lockTranslation || [false,false,false], lockRotation:spec?.lockRotation || [false,false,false] };
  }

  setMotion(id,motion={}, { partName = ROOT_PART } = {}) {
    const entry=this.entries.get(id);
    const body=partName===ROOT_PART ? entry?.body : entry?.parts.get(partName)?.body;
    return body ? this.backend.setBodyMotion(body,motion) : false;
  }

  applyImpulse(id,impulse,{ partName = ROOT_PART, point = null, wake = true } = {}) {
    const entry=this.entries.get(id);
    const body=partName===ROOT_PART ? entry?.body : entry?.parts.get(partName)?.body;
    return body ? this.backend.applyImpulse(body,impulse,{point,wake}) : false;
  }

  applyForce(id,force,{ partName = ROOT_PART, point = null, wake = true } = {}) {
    const entry=this.entries.get(id);
    const body=partName===ROOT_PART ? entry?.body : entry?.parts.get(partName)?.body;
    return body ? this.backend.applyForce(body,force,{point,wake}) : false;
  }

  applyTorque(id,torque,{ partName = ROOT_PART, wake = true } = {}) {
    const entry=this.entries.get(id);
    const body=partName===ROOT_PART ? entry?.body : entry?.parts.get(partName)?.body;
    return body ? this.backend.applyTorque(body,torque,{wake}) : false;
  }

  setMaterial(id,material={}, { partName = ROOT_PART } = {}) {
    const entry=this.entries.get(id);
    const body=partName===ROOT_PART ? entry?.body : entry?.parts.get(partName)?.body;
    return body ? this.backend.setBodyMaterial(body,material) : false;
  }

  setDynamics(id,dynamics={}, { partName = ROOT_PART } = {}) {
    const entry=this.entries.get(id);
    const body=partName===ROOT_PART ? entry?.body : entry?.parts.get(partName)?.body;
    return body ? this.backend.setBodyDynamics(body,dynamics) : false;
  }

  setCcd(id,enabled,{ partName = ROOT_PART } = {}) {
    const entry=this.entries.get(id);
    const body=partName===ROOT_PART ? entry?.body : entry?.parts.get(partName)?.body;
    return body ? this.backend.setBodyCcd(body,Boolean(enabled)) : false;
  }

  sleep(id,{ partName = ROOT_PART } = {}) {
    const entry=this.entries.get(id);
    const body=partName===ROOT_PART ? entry?.body : entry?.parts.get(partName)?.body;
    return body ? this.backend.sleepBody(body) : false;
  }

  wake(id,{ partName = ROOT_PART } = {}) {
    const entry=this.entries.get(id);
    const body=partName===ROOT_PART ? entry?.body : entry?.parts.get(partName)?.body;
    return body ? this.backend.wakeBody(body) : false;
  }

  setSensor(id,enabled,{ partName = ROOT_PART } = {}) {
    const entry=this.entries.get(id);
    const body=partName===ROOT_PART ? entry?.body : entry?.parts.get(partName)?.body;
    if(!body) return false;
    const ok=this.backend.setBodySensor(body,Boolean(enabled));
    if(ok) this.#watchedColliders = null;
    if(ok) for(const collider of this.backend.colliders(body)) {
      const key=this.backend.colliderKey(collider);
      const runtime=this.colliderRuntime.get(key) || {sensor:false,collisionEvents:false,collisionFilter:null};
      this.colliderRuntime.set(key,{...runtime,sensor:Boolean(enabled)});
    }
    return ok;
  }

  setCollisionFilter(id,collision,{ partName = ROOT_PART } = {}) {
    const entry=this.entries.get(id);
    const body=partName===ROOT_PART ? entry?.body : entry?.parts.get(partName)?.body;
    if(!body) return false;
    const collisionFilter=this._compileCollisionFilter(collision);
    const ok=this.backend.setBodyCollisionFilter(body,collisionFilter);
    if(ok) this.#watchedColliders = null;
    if(ok) for(const collider of this.backend.colliders(body)) {
      const key=this.backend.colliderKey(collider);
      const runtime=this.colliderRuntime.get(key) || {sensor:false,collisionEvents:false,collisionFilter:null};
      this.colliderRuntime.set(key,{...runtime,collisionFilter});
    }
    return ok;
  }

  getPartRestPose(id, partName) {
    const part = this.entries.get(id)?.parts.get(partName);
    if (!part) return null;
    return { position:part.restLocalPosition.toArray(), rotation:part.restLocalRotation.toArray() };
  }

  getArticulationState(id, partName, { target = null } = {}) {
    const entry = this.entries.get(id);
    const part = entry?.parts.get(partName);
    if (!entry || !part?.node?.parent || part.spec?.joint?.type === 'fixed') return null;
    const parentFrame = part.parentName === ROOT_PART ? entry.root : entry.parts.get(part.parentName)?.node;
    if (!parentFrame) return null;
    entry.root.updateWorldMatrix(true, true);
    const parentWorldRotation = new THREE.Quaternion();
    const nodeParentWorldRotation = new THREE.Quaternion();
    parentFrame.getWorldQuaternion(parentWorldRotation);
    part.node.parent.getWorldQuaternion(nodeParentWorldRotation);
    if(entry.nativeArticulation)return this.#nativeArticulationCoordinate(entry,part,{id,partName,target});
    const axis = new THREE.Vector3(...(part.spec.joint.axis || [1,0,0])).normalize()
      .applyQuaternion(parentWorldRotation)
      .applyQuaternion(nodeParentWorldRotation.invert())
      .normalize();
    if (!Number.isFinite(axis.lengthSq()) || axis.lengthSq() < .99) return null;

    let coordinate;
    if (part.spec.joint.type === 'prismatic') {
      coordinate = part.node.position.clone().sub(part.restLocalPosition).dot(axis);
    } else {
      const delta = part.node.quaternion.clone().multiply(part.restLocalRotation.clone().invert()).normalize();
      const angle = 2 * Math.atan2(delta.x*axis.x + delta.y*axis.y + delta.z*axis.z, delta.w);
      coordinate = Math.atan2(Math.sin(angle), Math.cos(angle));
    }
    if (!Number.isFinite(coordinate)) return null;
    const wrap = (value) => part.spec.joint.type === 'revolute' ? Math.atan2(Math.sin(value),Math.cos(value)) : value;
    const error = Number.isFinite(target) ? Math.abs(wrap(coordinate-target)) : null;
    return {
      id,partName,jointType:part.spec.joint.type,
      coordinate,target:Number.isFinite(target) ? target : null,error,
      tolerance:part.spec.joint.type === 'prismatic' ? .03 : .08,
      limits:part.spec.joint.limits ? [...part.spec.joint.limits] : null,
      localAxis:axis.toArray(),
      coordinateReference:'rest-zero-pose'
    };
  }

  /** Native links retain a direct rigid parent. Read solver poses, not a prior render frame. */
  #nativeArticulationCoordinate(entry,part,{id,partName,target}){
    const parent=part.parentName===ROOT_PART?entry.body:entry.parts.get(part.parentName)?.body;
    const parentPose=this.backend.bodyPose(parent),childPose=this.backend.bodyPose(part.body);
    if(!parentPose||!childPose)return null;
    const inverse=new THREE.Quaternion(...parentPose.rotation).invert();
    const axis=new THREE.Vector3(...part.spec.joint.axis).normalize();
    const localPosition=new THREE.Vector3(...childPose.position).sub(new THREE.Vector3(...parentPose.position)).applyQuaternion(inverse);
    const localRotation=inverse.multiply(new THREE.Quaternion(...childPose.rotation));
    const type=part.spec.joint.type;
    const delta=localRotation.multiply(part.restLocalRotation.clone().invert()).normalize();
    const wrap=n=>Math.atan2(Math.sin(n),Math.cos(n));
    const coordinate=type==='prismatic'?localPosition.sub(part.restLocalPosition).dot(axis):
      wrap(2*Math.atan2(delta.x*axis.x+delta.y*axis.y+delta.z*axis.z,delta.w));
    if(!Number.isFinite(coordinate))return null;
    return {id,partName,jointType:type,coordinate,target:Number.isFinite(target)?target:null,
      error:Number.isFinite(target)?Math.abs(type==='revolute'?wrap(coordinate-target):coordinate-target):null,
      tolerance:type==='prismatic'?.03:.08,limits:[...part.spec.joint.limits],
      localAxis:axis.toArray(),coordinateReference:'rest-zero-pose'};
  }

  // Native serial assemblies move descendant shapes with an ancestor joint.
  // This is a rigid-subtree hypothesis, not a multi-motor trajectory solver.
  #articulationMovingParts(id,partName){
    const entry=this.entries.get(id);
    if(!entry?.parts.has(partName))return [];
    const moving=new Set([partName]);
    if(entry.nativeArticulation){
      for(let pass=0;pass<entry.parts.size;pass++)for(const [name,part] of entry.parts)
        if(moving.has(part.parentName))moving.add(name);
    }
    return [...moving];
  }

  articulationColliderPoses(id, partName, coordinate) {
    if (!this.backend.hasCapability('collision')) return {checked:false,reason:'PHYSICS_CAPABILITY_UNAVAILABLE',capability:'collision',id,partName,coordinate};
    const entry=this.entries.get(id);
    const part=entry?.parts.get(partName);
    if (!entry || !part?.node?.parent || !Number.isFinite(coordinate)) return {checked:false,reason:'PART_POSE_UNAVAILABLE',id,partName,coordinate};
    const state=this.getArticulationState(id,partName);
    if (!state) return {checked:false,reason:'JOINT_COORDINATE_UNAVAILABLE',id,partName,coordinate};
    const childAnchor=new THREE.Vector3(...(part.spec.joint.childAnchor || [0,0,0]));
    const parentRotation=new THREE.Quaternion();
    part.node.parent.updateWorldMatrix(true,false);
    if(entry.nativeArticulation){
      const parent=part.parentName===ROOT_PART?entry.body:entry.parts.get(part.parentName)?.body;
      const parentPose=this.backend.bodyPose(parent);
      if(!parentPose)return {checked:false,reason:'JOINT_AXIS_UNAVAILABLE',id,partName,coordinate};
      parentRotation.fromArray(parentPose.rotation);
    }else part.node.parent.getWorldQuaternion(parentRotation);
    const worldAxis=new THREE.Vector3(...state.localAxis).applyQuaternion(parentRotation).normalize();
    if (!Number.isFinite(worldAxis.lengthSq()) || worldAxis.lengthSq()<.99) return {checked:false,reason:'JOINT_AXIS_UNAVAILABLE',id,partName,coordinate};

    const bodyPose=this.backend.bodyPose(part.body);
    const currentBodyPosition=new THREE.Vector3(...bodyPose.position);
    const currentBodyRotation=new THREE.Quaternion(...bodyPose.rotation).normalize();
    const delta=coordinate-state.coordinate;
    const bodyPosition=currentBodyPosition.clone();
    const bodyRotation=currentBodyRotation.clone();
    if (part.spec.joint.type==='prismatic') {
      bodyPosition.addScaledVector(worldAxis,delta);
    } else {
      const pivotWorld=childAnchor.clone().applyQuaternion(currentBodyRotation).add(currentBodyPosition);
      bodyRotation.premultiply(new THREE.Quaternion().setFromAxisAngle(worldAxis,delta)).normalize();
      bodyPosition.copy(pivotWorld).sub(childAnchor.clone().applyQuaternion(bodyRotation));
    }

    const inverseCurrent=currentBodyRotation.clone().invert();
    const colliders=[];
    for(const name of this.#articulationMovingParts(id,partName)) for(const [i,collider] of this.backend.colliders(entry.parts.get(name).body).entries()) {
      const snapshot=this.backend.colliderSnapshot(collider);
      const currentColliderPosition=new THREE.Vector3(snapshot.position.x,snapshot.position.y,snapshot.position.z);
      const currentColliderRotation=new THREE.Quaternion(snapshot.rotation.x,snapshot.rotation.y,snapshot.rotation.z,snapshot.rotation.w).normalize();
      const localPosition=currentColliderPosition.clone().sub(currentBodyPosition).applyQuaternion(inverseCurrent);
      const localRotation=inverseCurrent.clone().multiply(currentColliderRotation).normalize();
      const position=localPosition.clone().applyQuaternion(bodyRotation).add(bodyPosition);
      const rotation=bodyRotation.clone().multiply(localRotation).normalize();
      colliders.push({index:i,...(name!==partName?{partName:name}:{}),shape:snapshot.shape,shapeRef:snapshot.shapeRef,position,rotation});
    }
    return {checked:true,id,partName,jointType:state.jointType,currentCoordinate:state.coordinate,coordinate,parentName:part.parentName,frameAssumption:'parent-pose-at-query',colliders};
  }

  shapeBoundingRadius(shape) {
    if (!shape) return null;
    if (shape.halfExtents) {
      const h=shape.halfExtents;
      const border=Number(shape.borderRadius) || 0;
      return Math.hypot(h.x+border,h.y+border,h.z+border);
    }
    if (Number.isFinite(shape.halfHeight) && Number.isFinite(shape.radius)) {
      const border=Number(shape.borderRadius) || 0;
      return Math.hypot(shape.radius+border,shape.halfHeight+shape.radius+border);
    }
    if (Number.isFinite(shape.radius)) return shape.radius;
    if (shape.vertices?.length) {
      let radius=0;
      for(let i=0;i+2<shape.vertices.length;i+=3) radius=Math.max(radius,Math.hypot(shape.vertices[i],shape.vertices[i+1],shape.vertices[i+2]));
      return radius || null;
    }
    if (shape.a && shape.b) return Math.max(Math.hypot(shape.a.x,shape.a.y,shape.a.z),Math.hypot(shape.b.x,shape.b.y,shape.b.z));
    return null;
  }

  articulationCounterfactualSampleCount(id, partName, current, target, { minSamples = 5, maxSamples = 33 } = {}) {
    const entry=this.entries.get(id);
    const part=entry?.parts.get(partName);
    if (!part || !Number.isFinite(current) || !Number.isFinite(target)) return {checked:false,reason:'PART_SAMPLE_GEOMETRY_UNAVAILABLE'};
    const delta=Math.abs(target-current);
    if (delta<1e-9) return {checked:true,count:minSamples,delta,maxTravel:0,resolution:.08};
    const bodyPose=this.backend.bodyPose(part.body);
    const bodyPosition=new THREE.Vector3(...bodyPose.position);
    const bodyRotation=new THREE.Quaternion(...bodyPose.rotation).normalize();
    const inverseBody=bodyRotation.clone().invert();
    const childAnchor=new THREE.Vector3(...(part.spec.joint.childAnchor || [0,0,0]));
    let minRadius=Infinity,maxLever=0,covered=0;
    for(const name of this.#articulationMovingParts(id,partName)) for(const collider of this.backend.colliders(entry.parts.get(name).body)) {
      const snapshot=this.backend.colliderSnapshot(collider);
      const radius=this.shapeBoundingRadius(snapshot.shape);
      if (!Number.isFinite(radius) || radius<=0) continue;
      const localCenter=new THREE.Vector3(snapshot.position.x,snapshot.position.y,snapshot.position.z).sub(bodyPosition).applyQuaternion(inverseBody);
      minRadius=Math.min(minRadius,radius);
      maxLever=Math.max(maxLever,localCenter.distanceTo(childAnchor)+radius);
      covered+=1;
    }
    if (!covered || !Number.isFinite(minRadius)) return {checked:false,reason:'COLLIDER_EXTENT_UNAVAILABLE'};
    const maxTravel=part.spec.joint.type==='revolute' ? delta*maxLever : delta;
    const resolution=THREE.MathUtils.clamp(minRadius*.35,.02,.08);
    const count=THREE.MathUtils.clamp(Math.ceil(maxTravel/resolution)+1,minSamples,maxSamples);
    return {checked:true,count,delta,maxTravel,resolution,colliders:covered,minRadius,maxLever:part.spec.joint.type==='revolute'?maxLever:null};
  }

  articulationPairCounterfactual(originalId, originalPartName, originalTarget, blockerId, blockerPartName, blockerTarget, { samples = null } = {}) {
    const originalState=this.getArticulationState(originalId,originalPartName,{target:originalTarget});
    const blockerState=this.getArticulationState(blockerId,blockerPartName,{target:blockerTarget});
    if (!originalState || !blockerState) return {checked:false,reason:'JOINT_COORDINATE_UNAVAILABLE'};
    if (!Number.isFinite(originalTarget) || !Number.isFinite(blockerTarget)) return {checked:false,reason:'TARGET_UNAVAILABLE'};
    const fixedSamples=Number.isFinite(samples) ? Math.max(2,Math.min(33,Math.trunc(samples))) : null;
    const pairedSamples=samples && typeof samples==='object' ? {
      original:Math.max(2,Math.min(33,Math.trunc(samples.original) || 2)),
      blocker:Math.max(2,Math.min(33,Math.trunc(samples.blocker) || 2))
    } : null;
    const originalSampling=fixedSamples ? {checked:true,count:fixedSamples,mode:'fixed'}
      : pairedSamples ? {checked:true,count:pairedSamples.original,mode:'fixed-pair'}
      : this.articulationCounterfactualSampleCount(originalId,originalPartName,originalState.coordinate,originalTarget);
    const blockerSampling=fixedSamples ? {checked:true,count:fixedSamples,mode:'fixed'}
      : pairedSamples ? {checked:true,count:pairedSamples.blocker,mode:'fixed-pair'}
      : this.articulationCounterfactualSampleCount(blockerId,blockerPartName,blockerState.coordinate,blockerTarget);
    if (!originalSampling.checked) return {checked:false,reason:originalSampling.reason,source:'original-sampling'};
    if (!blockerSampling.checked) return {checked:false,reason:blockerSampling.reason,source:'blocker-sampling'};

    const trajectory=(id,partName,current,target,count)=>{
      const poses=[];
      for(let i=0;i<count;i++) {
        const alpha=i/(count-1);
        const coordinate=current+(target-current)*alpha;
        const pose=this.articulationColliderPoses(id,partName,coordinate);
        if (!pose.checked) return pose;
        poses.push(pose);
      }
      return {checked:true,poses};
    };
    const original=trajectory(originalId,originalPartName,originalState.coordinate,originalTarget,originalSampling.count);
    if (!original.checked) return {checked:false,reason:original.reason,source:'original'};
    const blocker=trajectory(blockerId,blockerPartName,blockerState.coordinate,blockerTarget,blockerSampling.count);
    if (!blocker.checked) return {checked:false,reason:blocker.reason,source:'blocker'};

    const pairAt=(a,b)=>{
      let intersections=0;
      for(const left of a.colliders) for(const right of b.colliders) {
        if(this.backend.shapesIntersect(
          left.shapeRef,left.position.toArray(),left.rotation,
          right.shapeRef,right.position.toArray(),right.rotation
        )) intersections+=1;
      }
      return intersections;
    };
    const againstPose=(originalPoses,blockerPose)=>{
      let conflictSamples=0,pairIntersections=0;
      for(const originalPose of originalPoses) {
        const pairs=pairAt(originalPose,blockerPose);
        if (pairs) conflictSamples+=1;
        pairIntersections+=pairs;
      }
      return {conflictSamples,pairIntersections};
    };
    const trajectoryConflict=(originalPoses,blockerPoses)=>{
      let conflictSamplePairs=0,pairIntersections=0;
      for(const originalPose of originalPoses) for(const blockerPose of blockerPoses) {
        const pairs=pairAt(originalPose,blockerPose);
        if (pairs) conflictSamplePairs+=1;
        pairIntersections+=pairs;
      }
      return {conflictSamplePairs,pairIntersections};
    };
    const current=againstPose(original.poses,blocker.poses[0]);
    const target=againstPose(original.poses,blocker.poses.at(-1));
    const action=trajectoryConflict(original.poses,blocker.poses);
    return {
      checked:true,geometry:this.backend.evidenceGeometry('shape-pairs'),causal:false,frameAssumption:'parent-poses-static-during-hypothesis',
      samples:{original:originalSampling.count,blocker:blockerSampling.count,mode:fixedSamples?'fixed':pairedSamples?'fixed-pair':'adaptive'},
      sampling:{original:originalSampling,blocker:blockerSampling},
      original:{id:originalId,partName:originalPartName,currentCoordinate:originalState.coordinate,target:originalTarget},
      blocker:{id:blockerId,partName:blockerPartName,currentCoordinate:blockerState.coordinate,target:blockerTarget},
      current,target,action,
      targetSweepClear:target.conflictSamples===0,
      conflictReduction:Math.max(0,current.conflictSamples-target.conflictSamples)
    };
  }

  articulationWorldCounterfactual(id, partName, target, { excludeObjectIds = [], excludeParts = [], samples = null } = {}) {
    const state=this.getArticulationState(id,partName,{target});
    if (!state || !Number.isFinite(target)) return {checked:false,reason:'JOINT_COORDINATE_UNAVAILABLE',id,partName};
    const fixedSamples=Number.isFinite(samples) ? Math.max(2,Math.min(33,Math.trunc(samples))) : null;
    const sampling=fixedSamples ? {checked:true,count:fixedSamples,mode:'fixed'} : this.articulationCounterfactualSampleCount(id,partName,state.coordinate,target);
    if (!sampling.checked) return {checked:false,reason:sampling.reason,source:'sampling',id,partName};
    const excluded=new Set([id,...excludeObjectIds]);
    const excludedParts=new Set(excludeParts.map((item)=>`${item.objectId}:${item.partName || ROOT_PART}`));
    const keyOf=(provenance,collider)=>{
      const colliderKey=this.backend.colliderKey(collider);
      if (provenance?.kind==='environment') return `environment:${provenance.environmentId || '$environment'}:${provenance.colliderIndex ?? colliderKey}`;
      if (provenance?.kind==='object') return `object:${provenance.objectId}:${provenance.partName || ROOT_PART}:${provenance.colliderIndex ?? colliderKey}`;
      return `unknown:${colliderKey}`;
    };
    const describe=(provenance,collider,key)=>provenance?.kind==='environment'
      ? {key,kind:'environment',environmentId:provenance.environmentId || '$environment',colliderIndex:provenance.colliderIndex ?? null}
      : provenance?.kind==='object'
        ? {key,kind:'object',objectId:provenance.objectId,partName:provenance.partName || ROOT_PART,colliderIndex:provenance.colliderIndex ?? null}
        : {key,kind:'unknown',colliderHandle:this.backend.colliderKey(collider)};
    const poseHits=(pose)=>{
      const hits=new Map();
      for(const source of pose.colliders) {
        this.backend.intersectionsWithShape(this.world,source.position.toArray(),source.rotation,source.shapeRef,(other)=>{
          const provenance=this.provenanceOfCollider(other);
          if (provenance?.kind==='object' && (excluded.has(provenance.objectId) || excludedParts.has(`${provenance.objectId}:${provenance.partName || ROOT_PART}`))) return true;
          const key=keyOf(provenance,other);
          if (!hits.has(key)) hits.set(key,describe(provenance,other,key));
          return true;
        });
      }
      return hits;
    };
    this.backend.syncSceneQueries(this.world);
    const poses=[];
    for(let i=0;i<sampling.count;i++) {
      const alpha=i/(sampling.count-1);
      const coordinate=state.coordinate+(target-state.coordinate)*alpha;
      const pose=this.articulationColliderPoses(id,partName,coordinate);
      if (!pose.checked) return {checked:false,reason:pose.reason,source:'trajectory',id,partName};
      poses.push(pose);
    }
    const currentHits=poseHits(poses[0]);
    const targetHits=poseHits(poses.at(-1));
    const actionHits=new Map();
    const sampleConflicts=[];
    for(let sampleIndex=0;sampleIndex<poses.length;sampleIndex++) {
      const hits=poseHits(poses[sampleIndex]);
      if (hits.size) sampleConflicts.push({sampleIndex,coordinate:poses[sampleIndex].coordinate,blockers:[...hits.keys()]});
      for(const [key,value] of hits) if (!actionHits.has(key)) actionHits.set(key,value);
    }
    const introduced=(hits)=>[...hits.entries()].filter(([key])=>!currentHits.has(key)).map(([,value])=>value);
    const current=[...currentHits.values()];
    const targetAll=[...targetHits.values()];
    const actionAll=[...actionHits.values()];
    const introducedTarget=introduced(targetHits);
    const introducedAction=introduced(actionHits);
    return {
      checked:true,geometry:this.backend.evidenceGeometry('world-shape-query'),causal:false,
      frameAssumption:'other-world-colliders-static-during-hypothesis',
      id,partName,currentCoordinate:state.coordinate,target,
      excludedObjectIds:[...excluded].sort(),excludedParts:[...excludedParts].sort(),
      samples:{count:sampling.count,mode:fixedSamples?'fixed':'adaptive'},sampling,
      current:{blockers:current},targetPose:{blockers:targetAll,introducedBlockers:introducedTarget},
      actionEnvelope:{blockers:actionAll,introducedBlockers:introducedAction,sampleConflicts},
      targetIntroducesNoCollision:introducedTarget.length===0,
      actionIntroducesNoCollision:introducedAction.length===0
    };
  }

  articulationPairCounterfactualConvergence(originalId, originalPartName, originalTarget, blockerId, blockerPartName, blockerTarget, { multiplier = 2 } = {}) {
    const base=this.articulationPairCounterfactual(originalId,originalPartName,originalTarget,blockerId,blockerPartName,blockerTarget);
    if (!base.checked) return {checked:false,reason:base.reason || 'BASE_COUNTERFACTUAL_UNAVAILABLE',base};
    const denserCount=(count)=>Math.min(33,Math.max(count+2,Math.ceil(count*Math.max(1.25,multiplier))));
    const denseSamples={original:denserCount(base.samples.original),blocker:denserCount(base.samples.blocker)};
    const dense=this.articulationPairCounterfactual(originalId,originalPartName,originalTarget,blockerId,blockerPartName,blockerTarget,{samples:denseSamples});
    if (!dense.checked) return {checked:false,reason:dense.reason || 'DENSE_COUNTERFACTUAL_UNAVAILABLE',base,dense};
    const ratio=(value,total)=>total>0?value/total:0;
    const baseRatios={
      current:ratio(base.current.conflictSamples,base.samples.original),
      target:ratio(base.target.conflictSamples,base.samples.original),
      action:ratio(base.action.conflictSamplePairs,base.samples.original*base.samples.blocker)
    };
    const denseRatios={
      current:ratio(dense.current.conflictSamples,dense.samples.original),
      target:ratio(dense.target.conflictSamples,dense.samples.original),
      action:ratio(dense.action.conflictSamplePairs,dense.samples.original*dense.samples.blocker)
    };
    const drift={
      current:Math.abs(baseRatios.current-denseRatios.current),
      target:Math.abs(baseRatios.target-denseRatios.target),
      action:Math.abs(baseRatios.action-denseRatios.action)
    };
    const qualitative={
      targetSweepClear:base.targetSweepClear===dense.targetSweepClear,
      clearanceGain:(base.conflictReduction>0)===(dense.conflictReduction>0)
    };
    return {
      checked:true,causal:false,status:qualitative.targetSweepClear&&qualitative.clearanceGain?'stable':'unstable',
      base,dense,
      qualitative,
      ratios:{base:baseRatios,dense:denseRatios,drift},
      maxRatioDrift:Math.max(drift.current,drift.target,drift.action)
    };
  }

  // Resolve the few excluded actors once per synchronous query, including all
  // articulated parts. No cross-tick or handle-lifetime cache is needed.
  #colliderFilterExcluding(ids) {
    const keys=new Set();
    const add=body=>{for(const c of this.backend.colliders(body))keys.add(this.backend.colliderKey(c));};
    for(const id of ids){
      const entry=this.entries.get(id);
      if(!entry?.body)continue;
      add(entry.body);
      for(const part of entry.parts.values())if(part.body)add(part.body);
    }
    return keys.size ? collider=>!keys.has(this.backend.colliderKey(collider)) : undefined;
  }

  ownerOfBody(body) {
    const key=this.backend.bodyKey(body);
    for (const [id,entry] of this.entries) {
      if (this.backend.bodyKey(entry.body)===key) return {id,part:'$root'};
      for (const [part,value] of entry.parts) if (this.backend.bodyKey(value.body)===key) return {id,part};
    }
    return null;
  }

  raycast(origin, target, { excludeId = null, excludeIds = [] } = {}) {
    if (!this.backend.hasCapability('scene-query')) return null;
    const direction = [target[0] - origin[0], target[1] - origin[1], target[2] - origin[2]];
    const distance = Math.hypot(...direction);
    if (!Number.isFinite(distance) || distance < 1e-8 || !this.world) return null;
    const normalized = direction.map((value) => value / distance);
    const excluded = new Set([...(excludeId ? [excludeId] : []), ...excludeIds]);
    const filter=this.#colliderFilterExcluding(excluded);
    const hit=this.backend.raycast(this.world,origin,normalized,distance,{solid:true,predicate:filter});
    if(!hit) return null;
    const body=this.backend.colliderParent(hit.collider);
    const owner=body ? this.ownerOfBody(body) : null;
    return {
      id:owner?.id || null,
      part:owner?.part || null,
      environment:!owner,
      provenance:this.provenanceOfCollider(hit.collider),
      distance:hit.timeOfImpact,
      point:[
        origin[0] + normalized[0] * hit.timeOfImpact,
        origin[1] + normalized[1] * hit.timeOfImpact,
        origin[2] + normalized[2] * hit.timeOfImpact
      ]
    };
  }

  faceCharacter(id, direction) {
    const entry = this.entries.get(id);
    if (!entry) return false;
    const length = Math.hypot(direction[0], direction[2]);
    if (length < 1e-8) return false;
    const yaw = Math.atan2(-direction[0], -direction[2]);
    if (!entry.body) return this.setCharacterYaw(id, yaw);
    if (this.backend.bodyType(entry.body)!=='kinematic') return false;
    this.backend.setBodyPose(entry.body,{rotation:[0,Math.sin(yaw/2),0,Math.cos(yaw/2)],next:true});
    return true;
  }

  setCharacterYaw(id, yaw) {
    const entry = this.entries.get(id);
    if (!entry || !Number.isFinite(yaw)) return false;
    const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),yaw);
    if (entry.body) {
      if (this.backend.bodyType(entry.body)!=='kinematic') return false;
      this.backend.setBodyPose(entry.body,{rotation});
      this.backend.setBodyPose(entry.body,{rotation,next:true});
    }
    entry.root.quaternion.copy(rotation);
    entry.lastRotation.copy(rotation);
    entry.root.updateMatrixWorld(true);
    return true;
  }

  moveCharacter(id, desiredTranslation, { ignoreIds = [] } = {}) {
    if (!this.backend.hasCapability('character-controller')) {
      return { success:false, code:'PHYSICS_CAPABILITY_UNAVAILABLE', capability:'character-controller', movement:[0,0,0], grounded:false, collisions:[] };
    }
    const entry=this.entries.get(id);
    if(!entry?.body || !this.characterController) {
      return {success:false,code:'CHARACTER_BODY_UNAVAILABLE',movement:[0,0,0],grounded:false,collisions:[]};
    }
    const result=this.backend.moveCharacter(this.characterController,entry.body,desiredTranslation,{
      predicate:this.#colliderFilterExcluding(ignoreIds)
    });
    if(!result.success) return result;
    return {
      ...result,
      collisions:result.collisions.map(({colliderKey,toi,normal})=>({colliderHandle:colliderKey,toi,normal}))
    };
  }

  setArticulationTarget(id, partName, target) {
    const part = this.entries.get(id)?.parts.get(partName);
    if (!part || !Number.isFinite(target)) return false;
    if (!part.joint || !part.body) {
      if (!this.hasCapability('articulation-pose')) return false;
      const limits = part.spec.joint.limits || [];
      if (limits.length === 2 && (target < limits[0] || target > limits[1])) return false;
      const state = this.getArticulationState(id, partName);
      if (!state) return false;
      const axis = new THREE.Vector3(...state.localAxis).normalize();
      if (part.spec.joint.type === 'prismatic') {
        part.node.position.copy(part.restLocalPosition).addScaledVector(axis, target);
      } else if (part.spec.joint.type === 'revolute') {
        const rotation = new THREE.Quaternion().setFromAxisAngle(axis, target);
        part.node.quaternion.copy(part.restLocalRotation).premultiply(rotation).normalize();
      } else return false;
      part.node.updateMatrixWorld(true);
      part.lastLocalPosition.copy(part.node.position);
      part.lastLocalRotation.copy(part.node.quaternion);
      return true;
    }
    const motor=part.spec.joint.motor || {};
    const applied=this.backend.setJointTarget(part.joint,target,motor);
    if(!applied) return false;
    part.motorTarget=target;
    this.backend.wakeBody(part.body);
    return true;
  }

  holdArticulationCurrent(id, partName) {
    const part = this.entries.get(id)?.parts.get(partName);
    const state = this.getArticulationState(id,partName);
    if (!part || !state) return false;
    if (!part.joint || !part.body) return this.hasCapability('articulation-pose');
    const motor=part.spec.joint.motor || {};
    const applied=this.backend.setJointTarget(part.joint,state.coordinate,motor);
    if(!applied) return false;
    part.motorTarget=state.coordinate;
    this.backend.wakeBody(part.body);
    return true;
  }

  /** Read-only hypothetical collider descriptors, not a solver mutation. */
  nativeNavigationJointPose(id,partName,target){
    const entry=this.entries.get(id),part=entry?.parts.get(partName);
    const limits=part?.spec.joint?.limits;
    if(!entry?.nativeArticulation||!limits||!Number.isFinite(target)||target<limits[0]||target>limits[1])
      return {checked:false,reason:'NATIVE_NAVIGATION_JOINT_UNAVAILABLE'};
    // Navigation replacement currently owns one obstacle group, not an
    // entire subtree. Never advertise a partial parent-joint route proof.
    if(this.#articulationMovingParts(id,partName).length>1)return {checked:false,reason:'NATIVE_NAVIGATION_ASSEMBLY_REPLACEMENT_UNSUPPORTED'};
    const pose=this.articulationColliderPoses(id,partName,target);
    if(!pose.checked)return pose;
    const descriptors=pose.colliders.map(c=>navigationObstacleDescriptor(id,partName,c.index,c));
    if(!descriptors.length||descriptors.some(c=>!c))return {checked:false,reason:'NATIVE_NAVIGATION_COLLIDER_UNSUPPORTED'};
    return {checked:true,currentCoordinate:pose.currentCoordinate,descriptors};
  }

  getNavigationObstacles() {
    if (!this.backend.hasCapability('collision')) return {items:[],skipped:[{reason:'physics-capability-unavailable',capability:'collision'}]};
    this.backend.syncSceneQueries(this.world);
    const items = [];
    const skipped = [];
    const addBody=(objectId,partName,body,bodyType,navigationObstacle=true)=>{
      if(bodyType==='fixed' || navigationObstacle===false) return;
      for(const [i,collider] of this.backend.colliders(body).entries()) {
        const snapshot=this.backend.colliderSnapshot(collider);
        const {shape,position,rotation}=snapshot;
        const descriptor=navigationObstacleDescriptor(objectId,partName,i,{shape,position,rotation});
        if(descriptor)items.push(descriptor);
        else skipped.push({id:objectId+':'+partName+':'+i,objectId,part:partName,collider:i,reason:'unsupported-shape',shapeType:shape.kind});
      }
    };

    for (const [id, entry] of this.entries) {
      if (!entry.held) addBody(id, '$root', entry.body, entry.rootSpec.body || 'fixed', entry.rootSpec.navigationObstacle);
      for (const [partName, part] of entry.parts) addBody(id, partName, part.body, part.spec.physics?.body || 'dynamic');
    }
    return { items, skipped };
  }

  articulationContacts(id, partName, {includeDescendants=false}={}) {
    if(includeDescendants){const parts=this.#articulationMovingParts(id,partName);if(parts.length>1)return parts.flatMap(name=>this.articulationContacts(id,name));}
    if (!this.backend.hasCapability('collision')) return [];
    const entry=this.entries.get(id);
    const part=entry?.parts.get(partName);
    const body = partName === ROOT_PART ? entry?.body : part?.body;
    if (!entry || !body || !this.world) return [];
    const contacts=[];
    for(const [sourceIndex,source] of this.backend.colliders(body).entries()) {
      const sourceOwner=this.provenanceOfCollider(source) || {kind:'object',objectId:id,partName,colliderIndex:sourceIndex};
      for(const pair of this.backend.contactPairs(this.world,source)) {
        const target=this.provenanceOfCollider(pair.other);
        const external=!target || target.kind==='environment' || target.objectId!==id;
        contacts.push({
          source:sourceOwner,
          target:target || {kind:'unknown',colliderIndex:null},
          external,
          manifoldCount:pair.manifoldCount,
          contactCount:pair.contactCount,
          activeContactCount:pair.activeContactCount,
          minDistance:pair.minDistance,
          totalImpulse:Number.isFinite(pair.totalImpulse)?pair.totalImpulse:null,
          evidenceKind:pair.evidenceKind || 'contact',
          impulseAvailable:pair.impulseAvailable===true,
          normal:pair.normal
        });
      }
    }
    contacts.sort((a,b)=>{
      const ak=`${a.target.kind}:${a.target.objectId || a.target.environmentId || ''}:${a.target.partName || ''}:${a.target.colliderIndex ?? -1}:${a.source.colliderIndex}`;
      const bk=`${b.target.kind}:${b.target.objectId || b.target.environmentId || ''}:${b.target.partName || ''}:${b.target.colliderIndex ?? -1}:${b.source.colliderIndex}`;
      return ak.localeCompare(bk);
    });
    return contacts;
  }

  articulationPenetrations(id, partName, { refresh = false, includeDescendants = false } = {}) {
    if(includeDescendants){const parts=this.#articulationMovingParts(id,partName);if(parts.length>1){if(refresh)this.backend.syncSceneQueries(this.world);return parts.flatMap(name=>this.articulationPenetrations(id,name));}}
    if (!this.backend.hasCapability('collision')) return [];
    if(refresh) this.backend.syncSceneQueries(this.world);
    const entry=this.entries.get(id);
    const part=entry?.parts.get(partName);
    if(!entry || !part) return [];
    const owners=new Map([[this.backend.bodyKey(entry.body),'$root']]);
    for(const [name,value] of entry.parts) owners.set(this.backend.bodyKey(value.body),name);
    const hits=new Map();

    for(const [i,source] of this.backend.colliders(part.body).entries()) {
      for(const penetration of this.backend.penetrations(this.world,source)) {
        const otherBody=this.backend.colliderParent(penetration.other);
        if(!otherBody || this.backend.bodyKey(otherBody)===this.backend.bodyKey(part.body)) continue;
        const targetPart=owners.get(this.backend.bodyKey(otherBody)) || '$external';
        const targetColliders=this.backend.colliders(otherBody);
        const otherKey=this.backend.colliderKey(penetration.other);
        const targetIndex=targetColliders.findIndex((collider)=>this.backend.colliderKey(collider)===otherKey);
        const key=`${partName}[${i}]->${targetPart}[${targetIndex}]`;
        const depth=-penetration.distance;
        const previous=hits.get(key);
        if(!previous || depth>previous.depth) hits.set(key,{key,depth,sourcePart:partName,sourceCollider:i,targetPart,targetCollider:targetIndex});
      }
    }
    return [...hits.values()];
  }

  dispose() {
    this.solverBoosts?.clear();
    this.entries.clear();
    this.colliderProvenance.clear();
    this.colliderHandles.clear();
    this.colliderRuntime.clear();
    this.#watchedColliders = null;
    this.collisionPairs.clear();
    this.collisionEvents.length=0;
    this.collisionGroupBits.clear();
    if(this.world && this.characterController) this.backend.removeCharacterController(this.world,this.characterController);
    this.characterController = null;
    this.backend.dispose(this.world);
    this.world = null;
  }

  updateSolverTiers(active) {
    if (!this.solverEnabled || !this.backend.boostSolver || (!active && !this.solverBoosts)) return;
    const boosts = this.solverBoosts ??= new Map();
    for (const [id, restore] of boosts) {
      if (active?.has(id)) continue;
      restore();
      boosts.delete(id);
    }
    if (!active) return;
    for (const id of active) {
      const entry = this.entries.get(id);
      if (!entry?.body || entry.parts.size || boosts.has(id)) continue;
      const restore = this.backend.boostSolver(entry.body);
      if (restore) boosts.set(id, restore);
    }
  }

  step(dt, store, active = null) {
    this.updateSolverTiers(active);
    this.backend.step(this.world, dt);
    this.updateCollisionEvents();
    return this.writeback(store, active);
  }

  getCollisionEvents({ clear = true } = {}) {
    const events=this.collisionEvents.map((event)=>structuredClone(event));
    if(clear) this.collisionEvents.length=0;
    return events;
  }

  watchContacts(id, enabled) {
    for (const [key, source] of this.colliderProvenance) {
      if (source?.objectId === id) this.colliderRuntime.get(key).watched = enabled;
    }
    this.#watchedColliders = null;
  }

  updateCollisionEvents() {
    if(!this.world || !this.backend.hasCapability('collision')) return;
    // Membership changes only when collider configuration changes. Poses and
    // contact/intersection queries below still use the current physics frame.
    const watched=this.#watchedColliders ??= [...this.colliderRuntime.entries()].filter(([,runtime])=>runtime.sensor || runtime.collisionEvents || runtime.watched);
    if(!watched.length) { this.collisionPairs.clear(); return; }
    this.backend.syncSceneQueries(this.world);
    const current=new Map();
    const descriptor=(key)=>{
      const p=this.colliderProvenance.get(key);
      if(!p) return {kind:'unknown',colliderKey:key};
      if(p.kind==='environment') return {kind:'environment',environmentId:p.environmentId || '$environment',colliderIndex:p.colliderIndex ?? null};
      return {kind:'object',objectId:p.objectId,partName:p.partName || ROOT_PART,colliderIndex:p.colliderIndex ?? null};
    };
    const addPair=(leftKey,rightKey)=>{
      if(leftKey==null || rightKey==null || leftKey===rightKey) return;
      const a=leftKey<rightKey?leftKey:rightKey,b=leftKey<rightKey?rightKey:leftKey,key=String(a)+':'+String(b);
      if(current.has(key)) return;
      const ar=this.colliderRuntime.get(a),br=this.colliderRuntime.get(b);
      if(!this._collisionPairAllowed(ar,br)) return;
      current.set(key,{key,queued:Boolean(ar?.collisionEvents || br?.collisionEvents || ar?.sensor || br?.sensor),sensor:Boolean(ar?.sensor || br?.sensor),a:descriptor(a),b:descriptor(b)});
    };
    for(const [sourceKey,sourceRuntime] of watched) {
      const source=this.colliderHandles.get(sourceKey);
      if(!source) continue;
      if(sourceRuntime.sensor) {
        const snapshot=this.backend.colliderSnapshot(source);
        if(!snapshot) continue;
        this.backend.intersectionsWithShape(this.world,snapshot.position,snapshot.rotation,snapshot.shapeRef,(other)=>{
          const otherKey=this.backend.colliderKey(other);
          const otherBody=this.backend.colliderParent(other),sourceBody=this.backend.colliderParent(source);
          if(otherKey!==sourceKey && this.backend.bodyKey(otherBody)!==this.backend.bodyKey(sourceBody)) addPair(sourceKey,otherKey);
          return true;
        },{excludeCollider:source});
      } else {
        for(const pair of this.backend.contactPairs(this.world,source)) addPair(sourceKey,this.backend.colliderKey(pair.other));
      }
    }
    for(const [key,pair] of current) if(pair.queued && !this.collisionPairs.has(key)) this.collisionEvents.push({type:pair.sensor?'sensor-entered':'collision-started',a:pair.a,b:pair.b});
    for(const [key,pair] of this.collisionPairs) if(!current.has(key) && pair.queued) this.collisionEvents.push({type:pair.sensor?'sensor-exited':'collision-ended',a:pair.a,b:pair.b});
    this.collisionPairs=current;
  }

  writeback(store, active = null) {
    let changed = false;
    if (!this.solverEnabled) {
      for (const [id, entry] of this.entries) {
        const record = store.has(id) ? store.get(id) : null;
        if (!record) continue;
        record.object.updateMatrixWorld(true);
        const p = new THREE.Vector3();
        const q = new THREE.Quaternion();
        record.object.getWorldPosition(p);
        record.object.getWorldQuaternion(q);
        if (p.distanceToSquared(entry.lastPosition) > 1e-10 || 1 - Math.abs(q.dot(entry.lastRotation)) > 1e-10) changed = true;
        entry.lastPosition.copy(p);
        entry.lastRotation.copy(q);
        for (const part of entry.parts.values()) {
          if (part.node.position.distanceToSquared(part.lastLocalPosition) > 1e-10 || 1 - Math.abs(part.node.quaternion.dot(part.lastLocalRotation)) > 1e-10) changed = true;
          part.lastLocalPosition.copy(part.node.position);
          part.lastLocalRotation.copy(part.node.quaternion);
        }
      }
      return changed;
    }

    for (const [id, entry] of this.entries) {
      const record = store.has(id) ? store.get(id) : null;
      if (!record) continue;

      if (this.backend.bodyType(entry.body)!=='fixed') {
        const pose=this.backend.bodyPose(entry.body);
        const p={x:pose.position[0],y:pose.position[1],z:pose.position[2]};
        const q={x:pose.rotation[0],y:pose.rotation[1],z:pose.rotation[2],w:pose.rotation[3]};
        const dx=p.x-entry.lastPosition.x;
        const dy=p.y-entry.lastPosition.y;
        const dz=p.z-entry.lastPosition.z;
        const rotationDot=Math.abs(
          entry.lastRotation.x*q.x+entry.lastRotation.y*q.y+
          entry.lastRotation.z*q.z+entry.lastRotation.w*q.w
        );
        // Keep the solver and collision events live. Only skip redundant
        // scene writes after the final sleeping pose has been published.
        if (active && !active.has(id) && !entry.parts.size && !dx && !dy && !dz &&
            entry.lastRotation.x===q.x && entry.lastRotation.y===q.y &&
            entry.lastRotation.z===q.z && entry.lastRotation.w===q.w && this.backend.bodyMotion(entry.body)?.sleeping) continue;
        if(dx*dx+dy*dy+dz*dz>1e-10 || 1-rotationDot>1e-10) changed=true;
        const object = record.object;
        this.rootWorldPosition.set(p.x, p.y, p.z);
        this.rootRotation.set(q.x, q.y, q.z, q.w);
        if (object.parent) {
          object.parent.updateWorldMatrix(true, false);
          object.position.copy(object.parent.worldToLocal(this.rootWorldPosition));
          object.parent.getWorldQuaternion(this.parentWorldRotation);
          object.quaternion.copy(this.parentWorldRotation.invert()).multiply(this.rootRotation);
        } else {
          object.position.copy(this.rootWorldPosition);
          object.quaternion.copy(this.rootRotation);
        }
        object.updateMatrixWorld(true);
        entry.lastPosition.set(p.x,p.y,p.z);
        entry.lastRotation.set(q.x,q.y,q.z,q.w);
      }

      for (const part of entry.parts.values()) {
        const pose=this.backend.bodyPose(part.body);
        const p={x:pose.position[0],y:pose.position[1],z:pose.position[2]};
        const q={x:pose.rotation[0],y:pose.rotation[1],z:pose.rotation[2],w:pose.rotation[3]};
        this.partWorldRotation.set(q.x,q.y,q.z,q.w);
        this.partWorldPosition.set(p.x,p.y,p.z);
        const parentNode = part.node.parent;
        if (parentNode) {
          parentNode.updateWorldMatrix(true, false);
          parentNode.getWorldPosition(this.parentWorldPosition);
          parentNode.getWorldQuaternion(this.parentWorldRotation);
          this.inverseParentWorldRotation.copy(this.parentWorldRotation).invert();
          this.partLocalRotation.copy(this.inverseParentWorldRotation).multiply(this.partWorldRotation);
          this.partLocalPosition.copy(this.partWorldPosition).sub(this.parentWorldPosition).applyQuaternion(this.inverseParentWorldRotation);
        } else {
          this.partLocalRotation.copy(this.partWorldRotation);
          this.partLocalPosition.copy(this.partWorldPosition);
        }
        if (1 - Math.abs(part.lastLocalRotation.dot(this.partLocalRotation)) > 1e-10 || part.lastLocalPosition.distanceToSquared(this.partLocalPosition) > 1e-10) changed = true;
        part.node.quaternion.copy(this.partLocalRotation);
        part.node.position.copy(this.partLocalPosition);
        part.node.updateMatrixWorld(false);
        part.lastLocalRotation.copy(this.partLocalRotation);
        part.lastLocalPosition.copy(this.partLocalPosition);
      }
    }
    return changed;
  }
}
