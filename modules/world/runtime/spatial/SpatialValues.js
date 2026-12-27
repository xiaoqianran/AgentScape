import {boundsBox} from '../ObjectTransform.js';
export const xyz = p => Array.isArray(p) ? p : [p.x,p.y,p.z];
export const point = ([x,y,z]) => ({x,y,z});
export const distance2=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2+(a.z-b.z)**2;
const axes=['x','y','z'];
export const containsBox=(a,b)=>axes.every(k=>a.min[k]<=b.min[k]&&a.max[k]>=b.max[k]);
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
