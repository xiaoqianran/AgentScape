import * as THREE from 'three';

export function makeWorkbench(scene) {
  const box = (name, size, position, color) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshStandardMaterial({ color }));
    mesh.name = name;
    mesh.position.set(...position);
    scene.add(mesh);
    return mesh;
  };
  return {
    floor: box('Workshop floor', [20, .2, 20], [0, -.1, 0], 0x63737d),
    parcel: box('Parcel', [.26, .26, .26], [.72, .13, 0], 0xf28946),
    bench: box('Packing bench', [1.1, .8, 1.1], [3.1, .4, 0], 0x2b8c79),
  };
}
