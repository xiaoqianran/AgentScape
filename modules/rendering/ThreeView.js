import * as THREE from 'three';
import { CrowdRenderer } from './CrowdRenderer.js';
import { ensureBoundsTrees } from './spatial/ThreeBvhRuntime.js';
import { disposeObject3D } from './disposeObject3D.js';
import { ScenePresentation } from '../world/runtime/ScenePresentation.js';

import { SpatialSystem } from '../world/runtime/systems/SpatialSystem.js';
import { AudioSystem } from '../world/runtime/systems/AudioSystem.js';
import { AnimationSystem } from '../world/runtime/systems/AnimationSystem.js';
export { bindNativeHandle } from '../world/runtime/ObjectStore.js';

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

// A detached view owns its nodes, never the host's camera, scene or renderer.
export function createThreeView({scene, camera, renderer, instantiate, release=disposeObject3D, update}) {
  const nodes = new Map();
  function remove(id) {
    const entry=nodes.get(id);
    if (!entry) return;
    nodes.delete(id);
    entry.node.removeFromParent();
    release(entry.node);
  }
  return {
    sync({upsert, removed}) {
      for (const id of removed) remove(id);
      for (const row of upsert) {
        const {id,assetId,transform,active}=row;
        if (!active) { remove(id); continue; }
        if (nodes.get(id)?.assetId !== assetId) remove(id);
        if (!nodes.has(id)) {
          const node=instantiate(assetId,id);
          if (!node?.isObject3D || node.parent) throw new TypeError('Expected a detached Object3D');
          scene.add(node);
          nodes.set(id,{assetId,node});
        }
        const {node}=nodes.get(id);
        node.position.fromArray(transform.position);
        node.quaternion.fromArray(transform.quaternion);
        node.scale.fromArray(transform.scale);
        update?.(node,row);
      }
    },
    render:()=>renderer.render(scene,camera),
    dispose() { for (const id of nodes.keys()) remove(id); }
  };
}
