import * as THREE from 'three';
import { summarizeDurations } from '../../scripts/benchmark-samples.mjs';

async function measure() {
  const renderer = new THREE.WebGLRenderer({ canvas: document.querySelector('canvas') });
  const scene = new THREE.Scene();
  const geometry = new THREE.ConeGeometry(0.4, 2, 5);
  const material = new THREE.MeshBasicMaterial({ color: 0x89af98 });
  const chunks = 64;
  const instances = 100000;
  let seed = 1;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  try {
    renderer.setSize(1920, 1080, false);
    const matrix = new THREE.Matrix4();
    for (let tile = 0; tile < chunks; tile++) {
      const count = Math.floor((tile + 1) * instances / chunks) - Math.floor(tile * instances / chunks);
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      mesh.position.set((tile % 8 - 4) * 32, 0, (Math.floor(tile / 8) - 4) * 32);
      for (let i = 0; i < count; i++) {
        mesh.setMatrixAt(i, matrix.makeTranslation(random() * 32, 1, random() * 32));
      }
      mesh.computeBoundingSphere();
      scene.add(mesh);
    }
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 250);
    const frameMs = [];
    const renderCallMs = [];
    const drawCalls = [];
    let previous;
    for (let frame = -30; frame <= 120; frame++) {
      const now = await new Promise(requestAnimationFrame);
      const angle = Math.max(0, frame) * Math.PI / 60;
      camera.position.set(85 * Math.cos(angle), 18, 85 * Math.sin(angle));
      camera.lookAt(0, 0, 0);
      const start = performance.now();
      renderer.render(scene, camera);
      if (frame > 0) {
        renderCallMs.push(performance.now() - start);
        frameMs.push(now - previous);
        drawCalls.push(renderer.info.render.calls);
      }
      previous = now;
    }
    const gl = renderer.getContext();
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    return { scope: 'Static instanced vegetation, WebGL2', three: THREE.REVISION,
      browser: navigator.userAgent, gpu: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : null,
      resolution: [gl.drawingBufferWidth, gl.drawingBufferHeight], seed: 1, chunks, instances,
      samples: frameMs.length, frameMs: summarizeDurations(frameMs),
      renderCallMs: summarizeDurations(renderCallMs), drawCalls: [Math.min(...drawCalls), Math.max(...drawCalls)] };
  } finally {
    for (const mesh of scene.children) mesh.dispose();
    geometry.dispose();
    material.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
const result = document.querySelector('#result');
try {
  result.textContent = JSON.stringify(await measure(), null, 2);
} catch (error) {
  result.textContent = String(error);
  throw error;
}
