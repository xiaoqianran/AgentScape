import { Mesh, Vector2, Vector3, Matrix4 } from 'three';
import { MeshLineGeometry, MeshLineMaterial } from 'meshline/dist/index.js';

/** Time-limited world samples, displayed relative to the current trail transform. */
export function createTrail({ target, lifetime = 0.6, capacity = 128, color = 0x66ccff, width = 0.04 }) {
  if (!target?.isObject3D || !Number.isInteger(capacity) || capacity < 2 || capacity > 32768 ||
      !Number.isFinite(lifetime) || lifetime <= 0 || !Number.isFinite(width) || width <= 0)
    throw new RangeError('INVALID_TRAIL_OPTIONS');
  const points = Array.from({length:capacity}, () => new Vector3());
  const times = new Float64Array(capacity);
  const inverse = new Matrix4(), sample = new Vector3();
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
    if (!object.matrixWorld.determinant()) throw new Error('TRAIL_SINGULAR_TRANSFORM');
    inverse.copy(object.matrixWorld).invert();
    target.getWorldPosition(sample);
    time += seconds;
    while (count && time - times[head] >= lifetime) {
      head = (head + 1) % capacity;
      count--;
    }
    const last = (head + count + capacity - 1) % capacity;
    if (!count || !points[last].equals(sample)) {
      const next = (head + count) % capacity;
      points[next].copy(sample);
      times[next] = time;
      if (count === capacity) head = (head + 1) % capacity;
      else count++;
    } else times[last] = time;
    object.visible = count > 1;
    if (!object.visible) return false;
    // MeshLine uses two vertices per point. Rewrite in place, never reallocate on expiry.
    const {position, previous, next} = geometry.attributes;
    for (let i = 0; i < count; i++) {
      sample.copy(points[(head+i)%capacity]).applyMatrix4(inverse);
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
    object.removeFromParent();
    geometry.dispose();
    material.dispose();
  }};
}
