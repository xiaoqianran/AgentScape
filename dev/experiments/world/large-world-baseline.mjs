import * as THREE from 'three';
import { VisualChunkStream } from '../../../modules/rendering/spatial/VisualChunkStream.js';
import { summarizeDurations } from '../../scripts/benchmark-samples.mjs';

async function measure() {
  const renderer = new THREE.WebGLRenderer({ canvas: document.querySelector('canvas') });
  const scene = new THREE.Scene();
  const geometry = new THREE.ConeGeometry(0.4, 2, 5);
  const material = new THREE.MeshBasicMaterial({ color: 0x89af98 });
  const chunks = 64;
  const instances = 100000;
  const mode = new URLSearchParams(location.search).get('mode');
  const streamed = mode === 'stream' || mode === 'retain';
  const nextSeed = seed => (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  const tiles = [];
  let seed = 1;
  for (let id = 0; id < chunks; id++) {
    const count = Math.floor((id + 1) * instances / chunks) - Math.floor(id * instances / chunks);
    tiles.push({ id, count, seed, x: (id % 8 - 4) * 32, z: (Math.floor(id / 8) - 4) * 32 });
    for (let i = 0; i < 2 * count; i++) seed = nextSeed(seed);
  }
  function buildTile(id) {
    const tile = tiles[id];
    let state = tile.seed;
    function random() {
      state = nextSeed(state);
      return state / 4294967296;
    }
    const mesh = new THREE.InstancedMesh(geometry, material, tile.count);
    mesh.position.set(tile.x, 0, tile.z);
    const matrix = new THREE.Matrix4();
    for (let i = 0; i < tile.count; i++) {
      mesh.setMatrixAt(i, matrix.makeTranslation(random() * 32, 1, random() * 32));
    }
    mesh.computeBoundingSphere();
    return mesh;
  }
  let loaded = 0;
  let released = 0;
  let loadError;
  const stream = streamed && new VisualChunkStream({ parent: scene,
    load(id) { const mesh = buildTile(id); loaded++; return mesh; },
    release(mesh) { mesh.dispose(); released++; },
    onError(id, error) { loadError = error; }
  });
  try {
    renderer.setSize(1920, 1080, false);
    if (!streamed) for (const tile of tiles) scene.add(buildTile(tile.id));
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 250);
    const frameMs = [];
    const renderCallMs = [];
    const drawCalls = [];
    const residentCounts = [];
    let previous;
    for (let frame = -30; frame <= 120; frame++) {
      const now = await new Promise(requestAnimationFrame);
      const angle = Math.max(0, frame) * Math.PI / 60;
      camera.position.set(85 * Math.cos(angle), 18, 85 * Math.sin(angle));
      if (streamed) {
        if (loadError) throw loadError;
        const distance = tile => Math.hypot(tile.x + 16 - camera.position.x, tile.z + 16 - camera.position.z);
        const nearby = tiles.filter(tile => distance(tile) <= 96).sort((a, b) => distance(a) - distance(b));
        const retainKeys = mode === 'retain' ? tiles.filter(tile => distance(tile) <= 112).map(tile => tile.id) : [];
        stream.update(nearby.map(tile => tile.id), retainKeys);
        await Promise.resolve();
        if (loadError) throw loadError;
      }
      camera.lookAt(0, 0, 0);
      const start = performance.now();
      renderer.render(scene, camera);
      if (frame > 0) {
        renderCallMs.push(performance.now() - start);
        frameMs.push(now - previous);
        residentCounts.push(scene.children.length);
        drawCalls.push(renderer.info.render.calls);
      }
      previous = now;
    }
    const gl = renderer.getContext();
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    return { scope: 'Static instanced vegetation, WebGL2', three: THREE.REVISION,
      browser: navigator.userAgent, gpu: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : null,
      resolution: [gl.drawingBufferWidth, gl.drawingBufferHeight], seed: 1, chunks, instances,
      mode: streamed ? mode : 'all', residentChunks: [Math.min(...residentCounts), Math.max(...residentCounts)],
      loadedChunks: streamed ? loaded : chunks, releasedDuringRun: released,
      samples: frameMs.length, frameMs: summarizeDurations(frameMs),
      renderCallMs: summarizeDurations(renderCallMs), drawCalls: [Math.min(...drawCalls), Math.max(...drawCalls)] };
  } finally {
    if (streamed) stream.dispose();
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
