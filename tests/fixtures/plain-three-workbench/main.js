import * as THREE from 'three';
import { makeWorkbench } from './workbench.js';

export function startWorkbench({ renderer = new THREE.WebGLRenderer({ antialias: true }), scheduler = globalThis } = {}) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xbacbd1);
  const camera = new THREE.PerspectiveCamera(55, 1, .1, 100);
  camera.position.set(5, 3, 6);
  camera.lookAt(1.4, .4, 0);
  scene.add(new THREE.HemisphereLight(0xf5fbff, 0x747676, 2));
  const pieces = makeWorkbench(scene);
  const resize = (width, height) => {
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
  };
  const render = () => {
    renderer.render(scene, camera);
    frame = scheduler.requestAnimationFrame(render);
  };
  let frame = scheduler.requestAnimationFrame(render);
  return {
    scene, camera, renderer, ...pieces, resize,
    stop() {
      scheduler.cancelAnimationFrame(frame);
      renderer.dispose();
    },
  };
}
