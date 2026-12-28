export const PHYSICS_BACKEND_CAPABILITIES = Object.freeze([
  'rigid-body','articulated-body','character-controller','collision','joints','scene-query'
]);

// A ray's maximum range is a world-space distance, independent of direction magnitude.
export function normalizedRay(origin,direction,maxDistance) {
  const tuple=value=>Array.isArray(value)||ArrayBuffer.isView(value)?Array.from(value):[value?.x,value?.y,value?.z];
  const start=tuple(origin),vector=tuple(direction);
  if(start.length!==3||vector.length!==3||!start.every(Number.isFinite)||!vector.every(Number.isFinite)||!Number.isFinite(maxDistance)||maxDistance<=0)return null;
  const length=Math.hypot(...vector);
  if(!Number.isFinite(length)||length<=1e-12)return null;
  return {origin:start,direction:vector.map(component=>component/length)};
}

// Guard direct backend calls before passing invalid geometry into native WASM.
export function validateColliderGeometry(spec,{trimesh=false}={}) {
  const tuple=(value,length)=>value?.length===length&&Array.from(value).every(Number.isFinite);
  const positive=value=>Number.isFinite(value)&&value>0;
  const vertices=spec?.vertices;
  if(spec?.translation!=null&&!tuple(spec.translation,3))throw new TypeError('Collider translation must be finite [3]');
  if(spec?.rotation!=null&&!tuple(spec.rotation,4))throw new TypeError('Collider rotation must be finite [4]');
  switch(spec?.shape){
    case 'box': if(tuple(spec.halfExtents,3)&&Array.from(spec.halfExtents).every(positive))return;break;
    case 'cylinder': case 'capsule': if(positive(spec.halfHeight)&&positive(spec.radius))return;break;
    case 'convexHull': if(vertices?.length>=12&&vertices.length%3===0&&Array.from(vertices).every(Number.isFinite))return;break;
    case 'trimesh': {
      if(!trimesh)break;
      const indices=spec.indices;
      if(vertices?.length>=9&&vertices.length%3===0&&Array.from(vertices).every(Number.isFinite)&&indices?.length>=3&&indices.length%3===0&&Array.from(indices).every(index=>Number.isInteger(index)&&index>=0&&index<vertices.length/3))return;
      break;
    }
  }
  throw new TypeError(`Invalid or unsupported collider shape: ${spec?.shape}`);
}

const missing=(identity,method)=>{ throw new Error(`Physics backend ${identity} ${method}() must be implemented`); };

export class PhysicsBackend {
  constructor(identity, capabilities = [], { executionModes=['realtime'], qualities={} } = {}) {
    if (!identity) throw new TypeError('PhysicsBackend identity is required');
    this.identity = identity;
    this.capabilities = Object.freeze([...new Set(capabilities)]);
    this.executionModes = Object.freeze([...new Set(executionModes)]);
    this.qualities = Object.freeze({ realtime:qualities.realtime===true, deterministic:qualities.deterministic===true });
  }
  hasCapability(capability) { return this.capabilities.includes(capability); }
  supportsExecutionMode(mode) { return this.executionModes.includes(mode); }
  async init() { missing(this.identity,'init'); }
  createWorld() { missing(this.identity,'createWorld'); }
  step() { missing(this.identity,'step'); }
  dispose() { missing(this.identity,'dispose'); }

  // Deep runtime contract. Handles returned here are opaque to PhysicsSystem.
  createBody() { missing(this.identity,'createBody'); }
  removeBody() { missing(this.identity,'removeBody'); }
  createColliders() { missing(this.identity,'createColliders'); }
  colliders() { missing(this.identity,'colliders'); }
  bodyKey() { missing(this.identity,'bodyKey'); }
  colliderKey() { missing(this.identity,'colliderKey'); }
  colliderParent() { missing(this.identity,'colliderParent'); }
  colliderSnapshot() { missing(this.identity,'colliderSnapshot'); }
  bodyType() { missing(this.identity,'bodyType'); }
  setBodyType() { missing(this.identity,'setBodyType'); }
  bodyPose() { missing(this.identity,'bodyPose'); }
  setBodyPose() { missing(this.identity,'setBodyPose'); }
  translateBody() { missing(this.identity,'translateBody'); }
  clearBodyMotion() { missing(this.identity,'clearBodyMotion'); }
  // Optional per-body precision tier. Return a restoration callback when supported.
  boostSolver(_body) { return null; }
  bodyMotion() { missing(this.identity,'bodyMotion'); }
  setBodyMotion() { missing(this.identity,'setBodyMotion'); }
  applyImpulse() { missing(this.identity,'applyImpulse'); }
  applyForce() { missing(this.identity,'applyForce'); }
  applyTorque() { missing(this.identity,'applyTorque'); }
  setBodyMaterial() { missing(this.identity,'setBodyMaterial'); }
  setBodyDynamics() { missing(this.identity,'setBodyDynamics'); }
  setBodyCcd() { missing(this.identity,'setBodyCcd'); }
  setBodySensor() { missing(this.identity,'setBodySensor'); }
  setBodyCollisionFilter() { missing(this.identity,'setBodyCollisionFilter'); }
  sleepBody() { missing(this.identity,'sleepBody'); }
  wakeBody() { missing(this.identity,'wakeBody'); }
  createJoint() { missing(this.identity,'createJoint'); }
  setJointTarget() { missing(this.identity,'setJointTarget'); }

  createCharacterController() { missing(this.identity,'createCharacterController'); }
  removeCharacterController() { missing(this.identity,'removeCharacterController'); }
  cancelCharacterMovement() { missing(this.identity,'cancelCharacterMovement'); }
  moveCharacter() { missing(this.identity,'moveCharacter'); }

  syncSceneQueries() { missing(this.identity,'syncSceneQueries'); }
  createQueryShape() { missing(this.identity,'createQueryShape'); }
  disposeQueryShape() { missing(this.identity,'disposeQueryShape'); }
  intersectionsWithShape() { missing(this.identity,'intersectionsWithShape'); }
  castCollider() { missing(this.identity,'castCollider'); }
  raycast() { missing(this.identity,'raycast'); }
  contactPairs() { missing(this.identity,'contactPairs'); }
  penetrations() { missing(this.identity,'penetrations'); }
  // Optional scene query: null means unsupported; [] means a verified clear
  // source; an entry with distance:null means that pair could not be verified.
  layoutPenetrationEvidence(_world, _source, _predicate) { return null; }
  shapesIntersect() { missing(this.identity,'shapesIntersect'); }
  evidenceGeometry(kind) { return `${this.identity}-${kind}`; }

  // Optional observation contract. Backends may expose native debug geometry/metrics
  // without leaking solver-private world handles to callers such as Observatory.
  debugSnapshot(_world, _options = {}) {
    return { backend:this.identity, nativeGeometry:null, metrics:{} };
  }

}


export class TransformPhysicsBackend extends PhysicsBackend {
  constructor({ identity='transform' } = {}) {
    super(identity, [], {
      executionModes:['render-only'],
      qualities:{realtime:true,deterministic:true}
    });
  }
  async init() { return this; }
  createWorld() { return null; }
  step() { return false; }
  dispose() {}
}
