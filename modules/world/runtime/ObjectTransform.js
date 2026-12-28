// Local entity poses are plain values. Save files and views receive detached arrays.
// Host-owned native transforms and engine-owned plain poses meet only at this boundary.
export function poseArray(value) {return Array.isArray(value)?[...value]:value.toArray();}
export function localPoseOf(node) {
  const t=node.transform??node;
  return {position:poseArray(t.position),quaternion:poseArray(t.quaternion),scale:poseArray(t.scale)};
}
export function worldPoseOf(node) {
  if(node.getWorldPosition) return {
    position:node.getWorldPosition(node.position.clone()).toArray(),
    quaternion:node.getWorldQuaternion(node.quaternion.clone()).toArray(),
    scale:node.getWorldScale(node.scale.clone()).toArray()
  };
  const t=localPoseOf(node);
  if(!node.parent)return t;
  const p=worldPoseOf(node.parent);
  return {position:addScaledVector(p.position,rotateVector(t.position.map((n,i)=>n*p.scale[i]),p.quaternion)),
    quaternion:multiplyQuaternion(p.quaternion,t.quaternion),scale:t.scale.map((n,i)=>n*p.scale[i])};
}
export function fromWorldPose(node,position,quaternion) {
  if(!node.parent)return {position,quaternion};
  const parent=node.parent,p=worldPoseOf(parent),q=inverseQuaternion(p.quaternion);
  return {position:parent.worldToLocal?parent.worldToLocal(parent.position.clone().fromArray(position)).toArray():
    rotateVector(subtractVector(position,p.position),q).map((n,i)=>n/p.scale[i]),quaternion:multiplyQuaternion(q,quaternion)};
}
export function writeLocalPose(node,{position,quaternion,scale}) {
  const t=node.transform??node;
  for(const [key,val] of [['position',position],['quaternion',quaternion],['scale',scale]]){
    if(!val)continue;
    if(Array.isArray(t[key]))t[key]=[...val];else t[key].fromArray(val);
  }
  node.updateMatrixWorld?.(true);
}
export const partNode=(root,name)=>root.getObjectByName?.(name)??root.parts?.get(name);
export function readTransform(record) {
  const {transform} = record;
  if (transform) return { position:[...transform.position], quaternion:[...transform.quaternion], scale:[...transform.scale] };
  const {object} = record;
  return localPoseOf(object);
}

export function scenePose(record) {
  const {position,quaternion,scale}=readTransform(record);
  return {position,quaternion,scale:scale[0]};
}

const components=['x','y','z','w'];
const sameComponents=(values,source)=>values.every((v,i)=>v===(Array.isArray(source)?source[i]:source[components[i]]));

// The same local-to-world transform serves authored positions and legacy host bindings.
export function projectInteractionPoint(point,{position,quaternion,scale}) {
  const factor=uniformScaleValue(scale);
  return {position:addScaledVector(position,rotateVector(point.position.map(v=>v*factor),quaternion)),
    forward:rotateVector(point.forward,quaternion)};
}
export function resolveObjectInteractionPoint(record,physics,id,point) {
  if(record?.active===false||!record)return null;
  const position=physics?.getPosition(id), quaternion=physics?.getRotation(id);
  if(!position||!quaternion)return null;
  return projectInteractionPoint(point,{position,quaternion,scale:readTransform(record).scale});
}

export function commitPose(record, p, q, scale) {
  const t = record.transform;
  if (!t) return; // external legacy adapters
  if(sameComponents(t.position,p)&&sameComponents(t.quaternion,q)&&sameComponents(t.scale,scale))return;
  t.position=poseArray(p);t.quaternion=poseArray(q);t.scale=poseArray(scale);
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
// XYZ Euler angles, including the non-unique pole case, for inspection only.
export function quaternionEulerXYZ([x,y,z,w]) {
  const sinY=2*(x*z+w*y),pitch=Math.asin(Math.max(-1,Math.min(1,sinY)));
  if(Math.abs(sinY)>=.9999999)return [Math.atan2(2*(y*z+w*x),1-2*(x*x+z*z)),pitch,0];
  return [Math.atan2(2*(w*x-y*z),1-2*(x*x+y*y)),pitch,Math.atan2(2*(w*z-x*y),1-2*(y*y+z*z))];
}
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
import {MIN_UNIFORM_SCALE,MAX_UNIFORM_SCALE} from '../spec/SceneTransform.js';
export {MIN_UNIFORM_SCALE,MAX_UNIFORM_SCALE};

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
