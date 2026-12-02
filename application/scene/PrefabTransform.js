import {Quaternion,Vector3} from 'three';

// Identical transform composition for transactional instantiation and
// the Studio's non-authoritative preview.
export function composePrefabTransform(root,local){
  const rotation=new Quaternion(...root.quaternion).normalize();
  return {
    position:new Vector3(...local.position).multiplyScalar(root.scale).applyQuaternion(rotation).add(new Vector3(...root.position)).toArray(),
    quaternion:rotation.multiply(new Quaternion(...local.quaternion)).normalize().toArray(),
    scale:root.scale*local.scale
  };
}
