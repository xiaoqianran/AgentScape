import * as THREE from 'three';
import { CrowdRenderer } from '../../rendering/CrowdRenderer.js';
import { ensureBoundsTrees } from '../../rendering/spatial/ThreeBvhRuntime.js';
import { disposeObject3D } from '../../rendering/disposeObject3D.js';
import { ScenePresentation } from './ScenePresentation.js';

import { SpatialSystem } from './systems/SpatialSystem.js';
import { AudioSystem } from './systems/AudioSystem.js';
import { AnimationSystem } from './systems/AnimationSystem.js';
export { bindNativeHandle } from './ObjectStore.js';

// The compatibility host owns native asset instances used by Studio, picking and legacy physics.
export const threeSceneHost = {
  audio:THREE, prepare:ensureBoundsTrees, release:disposeObject3D,
  spatial:options=>new SpatialSystem(options),
  animation:options=>new AnimationSystem(options),
  createAudio:options=>new AudioSystem(options),
  boundsCenter:node=>new THREE.Box3().setFromObject(node).getCenter(new THREE.Vector3()).toArray(),
  createScene:()=>new THREE.Scene(),
  placeholder:()=>new THREE.Object3D(),
  presentation:(scene, notify)=>new ScenePresentation(scene, notify),
  crowd:(...args)=>new CrowdRenderer(...args),
  nativePosition:(scene,node)=>scene.worldToLocal(node.getWorldPosition(new THREE.Vector3())),
  rotation:degrees=>new THREE.Quaternion().setFromEuler(
    new THREE.Euler(...degrees.map(THREE.MathUtils.degToRad),'XYZ')).toArray()
};
