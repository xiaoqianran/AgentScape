// Local entity poses are plain values. Save files and views receive detached arrays.
export function readTransform(record) {
  const {transform} = record;
  if (transform) return { position:[...transform.position], quaternion:[...transform.quaternion], scale:[...transform.scale] };
  const {object} = record;
  return { position:object.position.toArray(), quaternion:object.quaternion.toArray(), scale:object.scale.toArray() };
}

export function scenePose(record) {
  const {position,quaternion,scale}=readTransform(record);
  return {position,quaternion,scale:scale[0]};
}

export function commitPose(record, p, q, scale) {
  const t = record.transform;
  if (!t) return; // external legacy adapters
  if (t.position[0]===p.x && t.position[1]===p.y && t.position[2]===p.z &&
      t.quaternion[0]===q.x && t.quaternion[1]===q.y && t.quaternion[2]===q.z && t.quaternion[3]===q.w &&
      t.scale[0]===scale.x && t.scale[1]===scale.y && t.scale[2]===scale.z) return;
  p.toArray(t.position); q.toArray(t.quaternion); scale.toArray(t.scale);
  record.markVisualChange?.();
}

// Quaternion math for simulation code that has no graphics dependency.
export function rotateVector([x,y,z], [a,b,c,w]) {
  const u=2*(b*z-c*y),v=2*(c*x-a*z),t=2*(a*y-b*x);
  return [x+w*u+b*t-c*v,y+w*v+c*u-a*t,z+w*t+a*v-b*u];
}
export const dotVector = (a,b) => a.reduce((sum,v,i)=>sum+v*b[i],0);
export const subtractVector = (a,b) => a.map((v,i)=>v-b[i]);
export const addScaledVector = (a,b,s=1) => a.map((v,i)=>v+b[i]*s);
export const distanceVector = (a,b) => Math.hypot(...subtractVector(a,b));
export function normalizeVector(v) {
  const n=Math.hypot(...v);
  return n?v.map(x=>x/n):v.length===4?[0,0,0,1]:v.map(()=>0);
}
export const inverseQuaternion = ([x,y,z,w]) => [-x,-y,-z,w];
export function multiplyQuaternion([a,b,c,d],[x,y,z,w]) {
  return [a*w+d*x+b*z-c*y,b*w+d*y+c*x-a*z,c*w+d*z+a*y-b*x,d*w-a*x-b*y-c*z];
}
export function axisQuaternion(axis,angle) {
  return [...axis.map(v=>v*Math.sin(angle/2)),Math.cos(angle/2)];
}
export const quaternionAngle = (a,b) => 2*Math.acos(Math.min(1,Math.abs(dotVector(a,b))));
export function quaternionYaw([x,y,z,w]) {
  return Math.abs(2*(y*z-w*x))<.9999999
    ? Math.atan2(2*(x*z+w*y),1-2*(x*x+y*y))
    : Math.atan2(2*(w*y-x*z),1-2*(y*y+z*z));
}
// Plain broad-phase bounds. The xyz fields also allow legacy visual boxes to
// consume the value without constructing a render-engine object.
export const boundsBox = (min,max) => ({
  min:{x:min[0],y:min[1],z:min[2]},max:{x:max[0],y:max[1],z:max[2]}
});
export function slerpQuaternion(from,to,t) {
  const normalize=q=>{const n=Math.hypot(...q);return q.map(v=>v/n);};
  const a=normalize(from), b=normalize(to);
  let dot=a.reduce((s,v,i)=>s+v*b[i],0);
  if(dot<0){dot=-dot;for(let i=0;i<4;i++)b[i]=-b[i];}
  if(dot>.9995)return normalize(a.map((v,i)=>v+(b[i]-v)*t));
  const angle=Math.acos(Math.min(1,dot)), s=Math.sin(angle);
  return a.map((v,i)=>(v*Math.sin((1-t)*angle)+b[i]*Math.sin(t*angle))/s);
}

const SCALE_EPSILON = 1e-6;
export const MIN_UNIFORM_SCALE = 0.05;
export const MAX_UNIFORM_SCALE = 20;

const scaled = (values, factor) => Array.isArray(values) ? values.map((value) => value * factor) : values;

export function uniformScaleValue(value, fallback = 1) {
  const values = typeof value === 'number' ? [value, value, value] : value;
  if (!Array.isArray(values) || values.length !== 3 || !values.every(Number.isFinite)) {
    const error = new TypeError('Object scale must be a finite uniform number or vec3');
    error.code = 'OBJECT_SCALE_INVALID';
    throw error;
  }
  const [x, y, z] = values;
  if (Math.max(Math.abs(x - y), Math.abs(x - z), Math.abs(y - z)) > SCALE_EPSILON) {
    const error = new Error('AgentScape currently supports uniform object scaling only');
    error.code = 'OBJECT_SCALE_NON_UNIFORM_UNSUPPORTED';
    throw error;
  }
  const scale = (x + y + z) / 3;
  if (!Number.isFinite(scale) || scale < MIN_UNIFORM_SCALE || scale > MAX_UNIFORM_SCALE) {
    const error = new RangeError(`Object scale must be within ${MIN_UNIFORM_SCALE}..${MAX_UNIFORM_SCALE}`);
    error.code = 'OBJECT_SCALE_OUT_OF_RANGE';
    throw error;
  }
  return Number.isFinite(scale) ? scale : fallback;
}

function scaleCollider(collider, factor) {
  const result = structuredClone(collider);
  if (Array.isArray(result.translation)) result.translation = scaled(result.translation, factor);
  if (result.shape === 'box' && Array.isArray(result.halfExtents)) result.halfExtents = scaled(result.halfExtents, factor);
  if (['cylinder', 'capsule'].includes(result.shape)) {
    if (Number.isFinite(result.radius)) result.radius *= factor;
    if (Number.isFinite(result.halfHeight)) result.halfHeight *= factor;
  }
  if (result.shape === 'convexHull' && Array.isArray(result.vertices)) result.vertices = scaled(result.vertices, factor);
  return result;
}

export function physicsManifestForUniformScale(manifest, scaleValue) {
  const factor = uniformScaleValue(scaleValue);
  const result = structuredClone(manifest);
  if (Math.abs(factor - 1) <= SCALE_EPSILON) return result;

  const articulatedParts = Object.values(result.parts || {}).filter((part) => part?.joint || part?.physics?.colliders?.length);
  if (articulatedParts.length) {
    const error = new Error(`Uniform scale is not yet supported for articulated asset: ${result.id || 'unknown'}`);
    error.code = 'OBJECT_SCALE_ARTICULATED_UNSUPPORTED';
    throw error;
  }

  if (result.physics) {
    result.physics.colliders = (result.physics.colliders || []).map((collider) => scaleCollider(collider, factor));
    if (Number.isFinite(result.physics.mass)) result.physics.mass *= factor ** 3;
  }
  return result;
}

export function scalesEqual(a, b) {
  return Math.abs(Number(a) - Number(b)) <= SCALE_EPSILON;
}
