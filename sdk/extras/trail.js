import { Mesh, Vector2, Vector3, Matrix4 } from 'three';
import { MeshLineGeometry, MeshLineMaterial } from 'meshline/dist/index.js';
import { runCleanups } from './lifecycle.js';

/** Time-limited world samples, displayed relative to the current trail transform. */
export function createTrail({ target, lifetime = 0.6, capacity = 128, color = 0x66ccff, width = 0.04 }) {
  if (!target?.isObject3D || !Number.isInteger(capacity) || capacity < 2 || capacity > 32768 ||
      !Number.isFinite(lifetime) || lifetime <= 0 || !Number.isFinite(width) || width <= 0)
    throw new RangeError('INVALID_TRAIL_OPTIONS');
  const points = Array.from({length:capacity}, () => new Vector3());
  const times = new Float64Array(capacity);
  const inverse = new Matrix4(), sample = new Vector3(), local = new Vector3();
  const localSamples = new Float32Array(capacity*3);
  const geometry = new MeshLineGeometry();
  geometry.setPoints(new Float32Array(capacity * 3));
  const material = new MeshLineMaterial({color, lineWidth:width, resolution:new Vector2(1,1)});
  const object = new Mesh(geometry, material);
  object.visible = false;
  object.frustumCulled = false;
  object.raycast = () => {};
  object.onBeforeRender = renderer => renderer.getDrawingBufferSize(material.resolution);
  let count = 0, head = 0, time = 0, closed = false;
  function update(seconds) {
    if (closed) return false;
    if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError('INVALID_DELTA_SECONDS');
    if (seconds === 0) return object.visible;
    object.updateWorldMatrix(true, false);
    const determinant = object.matrixWorld.determinant();
    if (!Number.isFinite(determinant) || determinant === 0) throw new Error('TRAIL_SINGULAR_TRANSFORM');
    inverse.copy(object.matrixWorld).invert();
    target.getWorldPosition(sample);
    if (![sample.x,sample.y,sample.z,time+seconds].every(Number.isFinite)) throw new RangeError('TRAIL_NONFINITE_SAMPLE');
    const nextTime=time+seconds;
    let nextHead=head, nextCount=count;
    while (nextCount && nextTime-times[nextHead]>=lifetime) {
      nextHead=(nextHead+1)%capacity;
      nextCount--;
    }
    const last=(nextHead+nextCount+capacity-1)%capacity;
    const append=!nextCount || !points[last].equals(sample);
    const slot=append ? (nextHead+nextCount)%capacity : last;
    if (append) {
      if (nextCount===capacity) nextHead=(nextHead+1)%capacity;
      else nextCount++;
    }
    // Validate the *entire* local history before advancing time or writing
    // GPU attributes. A bad parent transform or sample cannot poison the ring.
    for (let i=0;i<nextCount;i++) {
      const index=(nextHead+i)%capacity;
      local.copy(append && index===slot ? sample : points[index]).applyMatrix4(inverse);
      local.toArray(localSamples,i*3);
      if (!Number.isFinite(localSamples[i*3]) || !Number.isFinite(localSamples[i*3+1]) ||
          !Number.isFinite(localSamples[i*3+2])) throw new RangeError('TRAIL_NONFINITE_SAMPLE');
    }
    if (append) points[slot].copy(sample);
    times[slot]=nextTime;
    time=nextTime; head=nextHead; count=nextCount;
    object.visible=count>1;
    if (!object.visible) return false;
    // MeshLine uses two vertices per point. Rewrite in place, never reallocate on expiry.
    const {position, previous, next} = geometry.attributes;
    for (let i = 0; i < count; i++) {
      sample.fromArray(localSamples,i*3);
      for (let j = i*2; j < i*2+2; j++) {
        position.setXYZ(j, sample.x, sample.y, sample.z);
        if (i > 0) next.setXYZ(j-2, sample.x, sample.y, sample.z);
        if (i < count-1) previous.setXYZ(j+2, sample.x, sample.y, sample.z);
        if (!i) previous.setXYZ(j, sample.x, sample.y, sample.z);
        if (i === count-1) next.setXYZ(j, sample.x, sample.y, sample.z);
      }
    }
    position.needsUpdate = previous.needsUpdate = next.needsUpdate = true;
    geometry.setDrawRange(0, (count-1)*6);
    return true;
  }
  return { object, update, dispose() {
    if (closed) return;
    closed = true;
    const errors=runCleanups([()=>object.removeFromParent(),()=>geometry.dispose(),()=>material.dispose()]);
    if (errors.length) throw new AggregateError(errors,'TRAIL_CLEANUP_FAILED');
  }};
}
