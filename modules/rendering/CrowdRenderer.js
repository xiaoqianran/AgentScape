import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

function robot() {
  const parts = [];
  const box = (size, offset, rgb) => {
    const geometry = new THREE.BoxGeometry(...size).translate(...offset);
    const colors = new Float32Array(geometry.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) colors.set(rgb, i);
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(geometry);
  };
  const orange = [.59,.29,.038], black = [.046,.046,.046], grey = [.37,.37,.33];
  box([.48,.57,.34], [0,.95,0], orange);
  box([.43,.38,.38], [0,1.47,0], orange);
  box([.36,.14,.04], [0,1.49,-.19], black);
  for (const side of [-1,1]) {
    box([.14,.57,.2], [side*.33,.92,0], grey);
    box([.18,.66,.26], [side*.14,.33,0], grey);
    box([.21,.13,.36], [side*.14,.07,-.04], black);
  }
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return merged;
}

// A solid world-space box must cover every corner of the proxy bounds.
// Only explicitly declared opaque occluders can hide a whole instance.
function hidden(bounds, eye, boxes) {
  const ray = new THREE.Ray(eye), target = new THREE.Vector3(), hit = new THREE.Vector3();
  return boxes.some(box => {
    if (box.containsPoint(eye) || box.intersectsBox(bounds)) return false;
    for (let i = 0; i < 8; i++) {
      target.set(i&1 ? bounds.min.x : bounds.max.x, i&2 ? bounds.min.y : bounds.max.y,
        i&4 ? bounds.min.z : bounds.max.z);
      ray.direction.subVectors(target, eye).normalize();
      if (!ray.intersectBox(box, hit) || eye.distanceToSquared(hit) >= eye.distanceToSquared(target)) return false;
    }
    return true;
  });
}

export class CrowdRenderer {
  constructor(store, capacity, { distance = 24, occluders = [] } = {}) {
    if (!Number.isFinite(distance) || distance <= 0 || !Array.isArray(occluders) ||
        !occluders.every(box => box?.isBox3)) throw new TypeError('Invalid crowd LOD settings');
    this.distance = distance;
    this.occluders = occluders;
    this.actors = new Map();
    this.strides = new Map();
    const track = (id, record) => {
      this.strides.delete(id);
      if (record?.assetId === 'agent' && record.manifest?.type === 'agent') this.actors.set(id, record);
      else this.actors.delete(id);
    };
    this.detach = store.observe(track);
    for (const [id,record] of store.entries()) track(id,record);
    this.batch = new THREE.InstancedMesh(robot(), new THREE.MeshStandardMaterial({ vertexColors:true }), capacity);
    this.batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.batch.frustumCulled = false;
    this.batch.geometry.computeBoundingBox();
    this.batch.raycast = () => {};
  }

  render(scene, camera, draw) {
    if (!this.actors.size || this.drawing) return draw();
    const batch = this.batch, originals = [];
    const eye = camera.getWorldPosition(new THREE.Vector3());
    const frustum = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      camera.coordinateSystem, camera.reversedDepth);
    const bounds = new THREE.Box3(), center = new THREE.Vector3();
    this.strides.clear();
    this.drawing = true;
    batch.count = 0;
    try {
      for (const [id,record] of this.actors) {
        const object = record.object;
        if (record.active === false || !object.visible || object.parent !== scene ||
            !camera.layers.test(object.layers) || !camera.layers.test(batch.layers)) continue;
        object.updateWorldMatrix(true, false);
        const distance = center.setFromMatrixPosition(object.matrixWorld).distanceTo(eye);
        if (distance < this.distance * .5) continue;
        this.strides.set(id, distance < this.distance ? 2 : 4);
        if (distance < this.distance || batch.count >= batch.instanceMatrix.count) continue;
        bounds.copy(batch.geometry.boundingBox).applyMatrix4(object.matrixWorld);
        originals.push(object);
        object.visible = false;
        if (!frustum.intersectsBox(bounds) || (camera.isPerspectiveCamera && this.occluders.length &&
            hidden(bounds, eye, this.occluders))) continue;
        batch.setMatrixAt(batch.count++, object.matrix);
      }
      if (batch.count) {
        batch.instanceMatrix.needsUpdate = true;
        scene.add(batch);
      }
      return draw();
    } finally {
      batch.removeFromParent();
      for (const object of originals) object.visible = true;
      this.drawing = false;
    }
  }

  dispose() {
    this.detach();
    this.actors.clear();
    this.strides.clear();
    this.batch.removeFromParent();
    this.batch.dispose();
    this.batch.geometry.dispose();
    this.batch.material.dispose();
  }
}
