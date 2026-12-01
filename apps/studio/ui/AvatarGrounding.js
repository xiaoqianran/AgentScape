import * as THREE from 'three';

// Keep the collision root independent of animation. Each sole marker is stored
// in its own foot/toe bone's local space, calibrated against the rest mesh floor.
export function createAvatarGrounding(vrm, parent, height = 1.7) {
  const model = vrm.scene;
  model.updateWorldMatrix(true, true);
  const bounds = new THREE.Box3().setFromObject(model, true);
  const size = bounds.max.y - bounds.min.y;
  if (!Number.isFinite(size) || size <= 0) throw new Error('Invalid VRM bounds');
  const markers = ['leftFoot','leftToes','rightFoot','rightToes'].flatMap(name => {
    const bone = vrm.humanoid.getRawBoneNode(name);
    if (!bone) return [];
    const point = bone.getWorldPosition(new THREE.Vector3()); point.y = bounds.min.y;
    return [{bone, local:bone.worldToLocal(point)}];
  });
  if (markers.length < 2) throw new Error('Missing foot grounding markers');
  const pivot = new THREE.Group();
  pivot.name = 'PlayerVisual';
  pivot.rotation.y = Math.PI; // VRM +Z forward; controller -Z forward.
  const scale = height / size;
  model.scale.multiplyScalar(scale);
  model.position.set(-(bounds.min.x+bounds.max.x)*scale/2,-bounds.min.y*scale,-(bounds.min.z+bounds.max.z)*scale/2);
  pivot.add(model); parent.add(pivot);
  const point = new THREE.Vector3();
  const parentPoint = new THREE.Vector3();
  function supportY() {
    pivot.updateWorldMatrix(true,true);
    parent.getWorldPosition(parentPoint);
    let low=Infinity;
    for (const {bone,local} of markers) low=Math.min(low,bone.localToWorld(point.copy(local)).y-parentPoint.y);
    return low;
  }
  function update() {
    const low=supportY();
    if (!Number.isFinite(low)) throw new Error('Invalid animated foot height');
    // This changes the skin only, never the physics/camera root.
    pivot.position.y -= low;
    pivot.updateMatrixWorld(true);
    return supportY();
  }
  return { pivot, update, supportY };
}
