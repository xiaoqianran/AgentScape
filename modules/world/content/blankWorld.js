import * as THREE from 'three';
import {blankWorldData} from './blankWorldData.js';

// A minimal physical environment: no architecture or pre-existing furniture.
// Furniture and the Agent are spawned separately through the world bootstrap API.
export function createBlankWorld({ id = 'blank-world' } = {}) {
  const root = new THREE.Group();
  root.name = 'BlankWorld';
  root.userData.environment = id;

  const floor = new THREE.Mesh(
    new THREE.BoxGeometry(24, 0.24, 24),
    new THREE.MeshStandardMaterial({ color:0x899d8c, roughness:0.92 })
  );
  floor.name = 'Ground';
  floor.position.y = -0.12;
  floor.receiveShadow = true;
  root.add(floor);

  root.add(new THREE.HemisphereLight(0xffffff, 0x626b76, 2));
  const sun = new THREE.DirectionalLight(0xffffff, 2.4);
  sun.position.set(-6, 12, 8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left:-14, right:14, top:14, bottom:-14, near:0.5, far:32 });
  root.add(sun);

  return blankWorldData(id,root,floor);
}
