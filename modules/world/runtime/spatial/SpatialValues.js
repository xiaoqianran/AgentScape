import {boundsBox,addScaledVector,rotateVector,normalizeVector,inverseQuaternion,subtractVector} from '../ObjectTransform.js';
export const xyz = p => Array.isArray(p) ? p : [p.x,p.y,p.z];
export const point = ([x,y,z]) => ({x,y,z});
export const distance2=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2+(a.z-b.z)**2;

// A manifest surface is a local horizontal rectangle, not a world-aligned box.
// Only upright (yaw) supports are admitted; a tilt needs a different settling
// model. The two axes are X/Z components of the authored local X and Z axes.
export const isUprightSupportRotation=q=>q?.length===4&&q.every(Number.isFinite)&&
  Math.abs(Math.hypot(...q)-1)<1e-4&&Math.hypot(q[0],q[2])<=1e-6;
export function supportSurfaceFromPose(targetId,surface,{position,quaternion,scale},makePoint=point){
  if(!isUprightSupportRotation(quaternion))return null;
  const [,y,,w]=quaternion,n=y*y+w*w,c=(w*w-y*y)/n,s=2*y*w/n;
  const center=addScaledVector(position,rotateVector(surface.localPosition.map((v,i)=>v*scale[i]),normalizeVector(quaternion)));
  const [width,depth]=surface.size??[1,1];
  return {targetId,id:surface.id,center:makePoint(center),size:[width*Math.abs(scale[0]),depth*Math.abs(scale[2])],axes:[[c,-s],[s,c]]};
}
const worldAxes=[[1,0],[0,1]];
// Project a conservative world AABB footprint into the authored support frame.
export function supportLocalHalfSize(surface,halfX,halfZ){
  return (surface.axes??worldAxes).map(([x,z])=>Math.abs(x)*halfX+Math.abs(z)*halfZ);
}
export function supportLocalOffset(surface,x,z){
  return (surface.axes??worldAxes).map(([u,v])=>x*u+z*v);
}
export function supportWorldOffset(surface,x,z){
  const [u,v]=surface.axes??worldAxes;
  return [u[0]*x+v[0]*z,u[1]*x+v[1]*z];
}
// Broad phase only; this envelope cannot certify a point is on the surface.
export function supportWorldHalfSize(surface,margin=0){
  const [u,v]=surface.axes??worldAxes;
  const x=surface.size[0]/2+margin,z=surface.size[1]/2+margin;
  return [Math.abs(u[0])*x+Math.abs(v[0])*z,Math.abs(u[1])*x+Math.abs(v[1])*z];
}
const axes=['x','y','z'];
export const containsBox=(a,b)=>axes.every(k=>a.min[k]<=b.min[k]&&a.max[k]>=b.max[k]);
// Conservatively prove the entire subject world AABB lies in the authored
// receptacle, not merely inside its rotated world envelope.
export function containsInReceptacle(box,definition,pose,tolerance=0){
  if(!pose.scale.every(s=>Number.isFinite(s)&&s>0))return false;
  const inverse=inverseQuaternion(pose.quaternion);
  for(let mask=0;mask<8;mask++){
    const vertex=axes.map((axis,i)=>box[(mask>>i)&1?'max':'min'][axis]);
    const relative=rotateVector(subtractVector(vertex,pose.position),inverse);
    if(relative.some((v,i)=>Math.abs(v/pose.scale[i]-definition.localPosition[i])>definition.size[i]/2+tolerance/pose.scale[i]))return false;
  }
  return true;
}
export const expanded=(b,n)=>boundsBox(xyz(b.min).map(v=>v-n),xyz(b.max).map(v=>v+n));
export const unionBox=(a,b)=>boundsBox(axes.map(k=>Math.min(a.min[k],b.min[k])),axes.map(k=>Math.max(a.max[k],b.max[k])));
export function entryFromBounds(id,min,max) {
  const center=min.map((v,i)=>(v+max[i])/2),size=min.map((v,i)=>max[i]-v);
  const round=v=>v.map(n=>Number(n.toFixed(3)));
  return {id,box:boundsBox(min,max),center:point(center),size:point(size),bounds:{id,min:round(min),max:round(max),center:round(center),size:round(size)}};
}
export function boxesOverlap(left, right, margin = 0) {
  const inset = Math.max(0, Number.isFinite(margin) ? margin : 0);
  const aminX = left.min.x + inset, aminY = left.min.y + inset, aminZ = left.min.z + inset;
  const amaxX = left.max.x - inset, amaxY = left.max.y - inset, amaxZ = left.max.z - inset;
  const bminX = right.min.x + inset, bminY = right.min.y + inset, bminZ = right.min.z + inset;
  const bmaxX = right.max.x - inset, bmaxY = right.max.y - inset, bmaxZ = right.max.z - inset;
  if (aminX > amaxX || aminY > amaxY || aminZ > amaxZ || bminX > bmaxX || bminY > bmaxY || bminZ > bmaxZ) return false;
  return aminX <= bmaxX && amaxX >= bminX && aminY <= bmaxY && amaxY >= bminY && aminZ <= bmaxZ && amaxZ >= bminZ;
}
