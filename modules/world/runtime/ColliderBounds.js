import {addScaledVector,rotateVector} from './ObjectTransform.js';
const array3=v=>[v.x,v.y,v.z];
export const boxAabbHalfExtents = (half, q) => {
  const xx = 1 - 2 * (q.y * q.y + q.z * q.z), xy = 2 * (q.x * q.y - q.z * q.w), xz = 2 * (q.x * q.z + q.y * q.w);
  const yx = 2 * (q.x * q.y + q.z * q.w), yy = 1 - 2 * (q.x * q.x + q.z * q.z), yz = 2 * (q.y * q.z - q.x * q.w);
  const zx = 2 * (q.x * q.z - q.y * q.w), zy = 2 * (q.y * q.z + q.x * q.w), zz = 1 - 2 * (q.x * q.x + q.y * q.y);
  return [
    Math.abs(xx) * half.x + Math.abs(xy) * half.y + Math.abs(xz) * half.z,
    Math.abs(yx) * half.x + Math.abs(yy) * half.y + Math.abs(yz) * half.z,
    Math.abs(zx) * half.x + Math.abs(zy) * half.y + Math.abs(zz) * half.z
  ];
};
export const cylinderAabbHalfExtents = (radius, halfHeight, q) => {
  const axis = [2 * (q.x * q.y - q.z * q.w), 1 - 2 * (q.x * q.x + q.z * q.z), 2 * (q.y * q.z + q.x * q.w)];
  return axis.map((component) => radius * Math.sqrt(Math.max(0, 1 - component * component)) + halfHeight * Math.abs(component));
};
export const capsuleAabbHalfExtents = (radius, halfHeight, q) => {
  const axis = [2 * (q.x * q.y - q.z * q.w), 1 - 2 * (q.x * q.x + q.z * q.z), 2 * (q.y * q.z + q.x * q.w)];
  return axis.map((component) => radius + halfHeight * Math.abs(component));
};
export const convexAabb = (vertices, position, rotation) => {
  const q=[rotation.x,rotation.y,rotation.z,rotation.w];
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<vertices.length;i+=3){
    const v=addScaledVector(position,rotateVector([vertices[i],vertices[i+1],vertices[i+2]],q));
    for(let j=0;j<3;j++){ min[j]=Math.min(min[j],v[j]);max[j]=Math.max(max[j],v[j]); }
  }
  return {position:min.map((v,i)=>(v+max[i])*.5),halfExtents:max.map((v,i)=>(v-min[i])*.5)};
};

export function includeCollider(min,max,shape,position,rotation) {
      let half,center=array3(position);
      if(shape.kind==='box')half=boxAabbHalfExtents(shape.halfExtents,rotation);
      else if(shape.kind==='cylinder')half=cylinderAabbHalfExtents(shape.radius,shape.halfHeight,rotation);
      else if(shape.kind==='capsule')half=capsuleAabbHalfExtents(shape.radius,shape.halfHeight,rotation);
      else if(shape.kind==='convexHull'&&shape.vertices?.length){
        const box=convexAabb(shape.vertices,center,rotation);
        center=box.position;half=box.halfExtents;
      }else return false;
      if(![...center,...half].every(Number.isFinite))return false;
      for(let i=0;i<3;i++){min[i]=Math.min(min[i],center[i]-half[i]);max[i]=Math.max(max[i],center[i]+half[i]);}
  return true;
}
