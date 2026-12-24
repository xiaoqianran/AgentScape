// Root/world-position queries over explicit Object3D membership. Sampling is
// opt-in: one refresh per chosen simulation phase, never an implicit scene scan.
import { Vector3 } from 'three';
import { requireSync } from './lifecycle.js';

export function createPointSnapshot(objects) {
  let members = [], sorted = [], byObject = new Map(), axis = 0, skipped = 0, closed = false, refreshing = false;
  const ensureOpen = () => { if (closed) throw new Error('POINT_SNAPSHOT_CLOSED'); };
  const finite = values => values.every(Number.isFinite);
  function refresh(next = members) {
    ensureOpen();
    if (refreshing) throw new Error('POINT_REFRESH_ACTIVE');
    refreshing = true;
    try { capture(next); } finally { refreshing = false; }
  }
  function capture(next) {
    const candidates = [...new Set(next)], sample = [], lookup = new Map();
    const temp = new Vector3(), min = [Infinity,Infinity,Infinity], max = [-Infinity,-Infinity,-Infinity];
    for (const object of candidates) {
      if (!object?.isObject3D || typeof object.getWorldPosition !== 'function') throw new TypeError('POINT_OBJECT_REQUIRED');
      object.getWorldPosition(temp);
      const point = [temp.x,temp.y,temp.z];
      if (!finite(point)) continue;
      const entry = { object, point, order: sample.length };
      sample.push(entry);
      lookup.set(object,entry);
      for (let i=0;i<3;i++) { min[i]=Math.min(min[i],point[i]); max[i]=Math.max(max[i],point[i]); }
    }
    const spread = max.map((value,i)=>value-min[i]);
    // The widest axis typically minimizes candidates; all-coincident points
    // remain a valid scan, and Infinity spread is safe for ordering finite keys.
    ensureOpen(); // overridden host sampling may have disposed this snapshot
    axis = spread.indexOf(Math.max(...spread));
    if (axis < 0) axis = 0;
    sorted = [...sample].sort((a,b)=>a.point[axis]-b.point[axis]);
    members = candidates;
    byObject = lookup;
    skipped = candidates.length-sample.length;
  }
  function center(origin) {
    const result = origin?.isObject3D ? byObject.get(origin)?.point :
      origin?.isVector3 ? [origin.x,origin.y,origin.z] : Array.isArray(origin) && origin.length===3 ? [...origin] : null;
    if (!result || !finite(result)) throw new RangeError('POINT_ORIGIN_UNAVAILABLE');
    return result;
  }
  function lowerBound(points, keyAxis, value, upper = false) {
    let left=0, right=points.length;
    while (left<right) {
      const middle=Math.floor((left+right)/2), key=points[middle].point[keyAxis];
      if (upper ? key<=value : key<value) left=middle+1;
      else right=middle;
    }
    return left;
  }
  const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
  const eligible = (entry,origin,exclude,filter) => entry.object!==origin && entry.object!==exclude && (!filter || requireSync(filter(entry.object), 'POINT_FILTER_MUST_BE_SYNCHRONOUS'));
  refresh(objects);
  return {
    get size() { return sorted.length; },
    get skipped() { return skipped; },
    refresh,
    within(origin, radius, {exclude,filter} = {}) {
      ensureOpen();
      if (!Number.isFinite(radius) || radius<0) throw new RangeError('POINT_RADIUS_INVALID');
      const p=center(origin), points=sorted, key=axis, result=[];
      // axis bounds with a conservative floating-point pad; final distance
      // remains authoritative and excludes the outward margin.
      const pad = Number.EPSILON * Math.max(Math.abs(p[key]),radius) * 2;
      const start=lowerBound(points,key,p[key]-radius-pad), end=lowerBound(points,key,p[key]+radius+pad,true);
      for (let i=start;i<end;i++) {
        const entry=points[i];
        if (eligible(entry,origin,exclude,filter) && distance(p,entry.point)<=radius) result.push(entry);
      }
      return result.sort((a,b)=>a.order-b.order).map(entry=>entry.object);
    },
    nearest(origin, {exclude,filter} = {}) {
      ensureOpen();
      const p=center(origin), points=sorted, key=axis;
      let right=lowerBound(points,key,p[key]), left=right-1, best=Infinity, match=null;
      while (left>=0 || right<points.length) {
        const a=left>=0 ? Math.abs(points[left].point[key]-p[key]) : Infinity;
        const b=right<points.length ? Math.abs(points[right].point[key]-p[key]) : Infinity;
        if (Math.min(a,b)>best) break;
        // Choose a real entry even if a floating-point difference overflowed.
        const entry=left>=0 && (right>=points.length || a<=b) ? points[left--] : points[right++];
        if (!eligible(entry,origin,exclude,filter)) continue;
        const d=distance(p,entry.point);
        if (Number.isFinite(d) && (d<best || (d===best && entry.order>(match?.order??-1)))) {
          match=entry; best=d;
        }
      }
      return match?.object??null;
    },
    dispose() { closed=true; members=[]; sorted=[]; byObject.clear(); skipped=0; }
  };
}
