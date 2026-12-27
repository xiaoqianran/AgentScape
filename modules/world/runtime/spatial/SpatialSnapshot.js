import * as THREE from 'three';

// Multiplication can round a value onto a half step. Keep toFixed for those
// ties and for magnitudes where the scaled value loses sub-unit precision.
function millimetres(value) {
  if (value===0) return 0;
  const scaled=value*1000;
  if (Math.abs(scaled)<2**52 && Math.abs(scaled%1)!==0.5) return Math.round(scaled)/1000;
  return Number(value.toFixed(3));
}
const rounded = ({x,y,z}) => [millimetres(x),millimetres(y),millimetres(z)];

// Box3.updateWorldMatrix does not call SkinnedMesh.updateMatrixWorld's
// attached-bind inverse update. Before sampling a skin, synchronize its
// current pose exactly as rendering would, even in a headless world.
function refreshSkinnedBounds(object) {
  const skins = [];
  object.traverse(node => { if (node.isSkinnedMesh) skins.push(node); });
  if (!skins.length) return;
  object.updateWorldMatrix(true, false);
  object.updateMatrixWorld(true);
  // A trusted host may bind a mesh to a skeleton outside its own subtree.
  const externalBones = new Set();
  for (const skin of skins) for (const bone of skin.skeleton.bones) {
    let ancestor = bone;
    while (ancestor && ancestor !== object) ancestor = ancestor.parent;
    if (!ancestor) externalBones.add(bone);
  }
  for (const bone of externalBones) bone.updateWorldMatrix(true, false);
  // Local animated bounds belong to each SkinnedMesh, not its shared
  // BufferGeometry. A prior query/render may describe a different pose.
  for (const skin of skins) skin.computeBoundingBox();
}

export function spatialSnapshotEntry(id, object) {
  refreshSkinnedBounds(object);
  const box = new THREE.Box3().setFromObject(object);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  return {
    id,
    box,
    center,
    size,
    bounds: { id, min: rounded(box.min), max: rounded(box.max), center: rounded(center), size: rounded(size) }
  };
}

export function objectWorldPosition(object) {
  return object.getWorldPosition(new THREE.Vector3());
}

export function translateSpatialEntry(entry, delta) {
  const offset = delta?.isVector3 ? delta : new THREE.Vector3(...delta);
  const box = entry.box.clone().translate(offset);
  const center = entry.center.clone().add(offset);
  const size = entry.size.clone();
  return {
    id: entry.id,
    box,
    center,
    size,
    bounds: {
      id: entry.id,
      min: rounded(box.min),
      max: rounded(box.max),
      center: rounded(center),
      size: rounded(size)
    }
  };
}

export function spatialEntryAtRootPosition(entry, currentRootPosition, candidateRootPosition) {
  const current = currentRootPosition?.isVector3 ? currentRootPosition : new THREE.Vector3(...currentRootPosition);
  const candidate = candidateRootPosition?.isVector3 ? candidateRootPosition : new THREE.Vector3(...candidateRootPosition);
  return translateSpatialEntry(entry, candidate.clone().sub(current));
}

export {boxesOverlap} from './SpatialValues.js';
