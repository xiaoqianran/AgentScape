/**
 * 16 · Same-scene WebGPU vs WebGL2 comparison.
 *
 * Runs in a browser. Both backends render an identical deterministic scene with
 * the production createRenderer contract, then compare pixels, draw counts and
 * synchronized frame times.
 */
import * as THREE from 'three';
import { createRenderer, disposeOwnedRenderer } from '../../../modules/rendering/createRenderer.js';

const DEFAULT_THRESHOLDS = Object.freeze({
  maxMeanAbsDiff: 8,
  maxPixelsOver16Fraction: 0.1,
  minLuminanceStdDev: 2
});
const round = (value, digits = 4) => Number(value.toFixed(digits));

function buildScene() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x101820);

  scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 3.2);
  sun.position.set(5, 8, 6);
  scene.add(sun);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 24),
    new THREE.MeshStandardMaterial({ color: 0x2a3340, roughness: 0.92, metalness: 0.02 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -1;
  scene.add(ground);

  const objects = [
    ['box', new THREE.BoxGeometry(1.6, 1.6, 1.6), 0xe05a4f, [-2.2, -0.2, 0], [0.25, 0.45, 0]],
    ['sphere', new THREE.SphereGeometry(1, 32, 20), 0x4f9fe0, [0, 0, 0], [0, 0, 0]],
    ['torus', new THREE.TorusKnotGeometry(0.75, 0.24, 96, 16), 0xe7c15a, [2.2, -0.1, 0.2], [0.4, 0.2, 0]],
    ['prism', new THREE.CylinderGeometry(0.75, 0.95, 1.8, 24), 0x6fcf8a, [-4.4, -0.1, -1.2], [0, 0.3, 0]]
  ];
  const geometries = [ground.geometry];
  const materials = [ground.material];
  for (const [name, geometry, color, position, rotation] of objects) {
    const material = new THREE.MeshStandardMaterial({ color, roughness: 0.42, metalness: 0.18 });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.position.fromArray(position);
    mesh.rotation.set(...rotation);
    scene.add(mesh);
    geometries.push(geometry);
    materials.push(material);
  }

  const instancedGeometry = new THREE.BoxGeometry(0.35, 0.35, 0.35);
  const instancedMaterial = new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.1 });
  const instances = new THREE.InstancedMesh(instancedGeometry, instancedMaterial, 64);
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  for (let i = 0; i < 64; i += 1) {
    const x = (i % 8) * 0.6 - 2.1;
    const z = Math.floor(i / 8) * 0.6 - 2.1;
    const y = 1.6 + ((i * 7) % 5) * 0.16;
    matrix.makeRotationY(i * 0.17);
    matrix.setPosition(x, y, z - 3.2);
    instances.setMatrixAt(i, matrix);
    instances.setColorAt(i, color.setHSL((i % 16) / 16, 0.55, 0.55));
  }
  instances.instanceMatrix.needsUpdate = true;
  instances.instanceColor.needsUpdate = true;
  scene.add(instances);
  geometries.push(instancedGeometry);
  materials.push(instancedMaterial);

  const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
  camera.position.set(6.2, 4.4, 8.6);
  camera.lookAt(0, 0.6, -0.8);
  camera.updateMatrixWorld(true);

  return {
    scene,
    camera,
    dispose() {
      instances.dispose();
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
    }
  };
}

async function captureCanvas(canvas, width, height) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('CANVAS_CAPTURE_FAILED');
  const bitmap = await createImageBitmap(blob);
  const copy = document.createElement('canvas');
  copy.width = width;
  copy.height = height;
  const context = copy.getContext('2d', { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return context.getImageData(0, 0, width, height).data;
}

function summarize(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (fraction) => sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)];
  return {
    samples: values.length,
    meanMs: values.length ? round(values.reduce((sum, value) => sum + value, 0) / values.length) : null,
    p50Ms: pick(0.5),
    p95Ms: pick(0.95),
    minMs: sorted[0],
    maxMs: sorted.at(-1)
  };
}

function pixelStats(pixels) {
  let sum = 0;
  let sumSquares = 0;
  for (let index = 0; index < pixels.length; index += 4) {
    const luminance = 0.2126 * pixels[index] + 0.7152 * pixels[index + 1] + 0.0722 * pixels[index + 2];
    sum += luminance;
    sumSquares += luminance * luminance;
  }
  const count = pixels.length / 4;
  const mean = sum / count;
  return {
    meanLuminance: round(mean, 2),
    luminanceStdDev: round(Math.sqrt(Math.max(0, sumSquares / count - mean * mean)), 2)
  };
}

function comparePixels(a, b) {
  let sum = 0;
  let max = 0;
  let over8 = 0;
  let over16 = 0;
  const count = a.length / 4;
  for (let index = 0; index < a.length; index += 4) {
    const diff = Math.max(
      Math.abs(a[index] - b[index]),
      Math.abs(a[index + 1] - b[index + 1]),
      Math.abs(a[index + 2] - b[index + 2])
    );
    sum += diff;
    if (diff > max) max = diff;
    if (diff > 8) over8 += 1;
    if (diff > 16) over16 += 1;
  }
  return {
    meanAbsDiff: round(sum / count, 3),
    maxAbsDiff: max,
    pixelsOver8: over8,
    pixelsOver16: over16,
    fractionOver8: round(over8 / count, 5),
    fractionOver16: round(over16 / count, 5)
  };
}

function backendDescription(renderer, info) {
  if (info.backend === 'webgpu') {
    const adapter = renderer.backend?.device?.adapterInfo;
    return {
      adapter: adapter ? {
        vendor: adapter.vendor || null,
        architecture: adapter.architecture || null,
        device: adapter.device || null,
        description: adapter.description || null,
        fallback: Boolean(adapter.isFallbackAdapter)
      } : null,
      coordinateSystem: renderer.coordinateSystem
    };
  }
  const gl = renderer.backend?.gl || renderer.getContext?.();
  const extension = gl?.getExtension?.('WEBGL_debug_renderer_info');
  return {
    adapter: gl ? {
      vendor: extension ? gl.getParameter(extension.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
      renderer: extension ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
    } : null,
    coordinateSystem: renderer.coordinateSystem
  };
}

async function runBackend(mode, { host, width, height, frames }) {
  const canvas = document.createElement('canvas');
  canvas.dataset.backend = mode;
  canvas.width = width;
  canvas.height = height;
  canvas.style.width = width + 'px';
  canvas.style.height = height + 'px';
  host.appendChild(canvas);
  const built = buildScene();
  let created = null;
  let stage = 'create';
  try {
    created = await createRenderer({ mode, antialias: false, alpha: false, canvas });
    const { renderer, info } = created;
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    built.camera.aspect = width / height;
    built.camera.updateProjectionMatrix();

    stage = 'warmup';
    const wait = async () => {
      if (info.backend === 'webgpu') await renderer.backend.device.queue.onSubmittedWorkDone();
      else renderer.backend?.gl?.finish?.();
    };
    for (let i = 0; i < 4; i += 1) {
      renderer.render(built.scene, built.camera);
      await wait();
    }
    renderer.render(built.scene, built.camera);
    await wait();
    stage = 'capture';
    const pixels = await captureCanvas(canvas, width, height);
    const renderInfo = {
      calls: renderer.info?.render?.calls ?? null,
      triangles: renderer.info?.render?.triangles ?? null,
      points: renderer.info?.render?.points ?? null,
      lines: renderer.info?.render?.lines ?? null
    };

    stage = 'timing';
    const samples = [];
    for (let i = 0; i < frames; i += 1) {
      const started = performance.now();
      renderer.render(built.scene, built.camera);
      await wait();
      samples.push(performance.now() - started);
    }
    return {
      supported: true,
      info,
      description: backendDescription(renderer, info),
      pixels,
      pixelStats: pixelStats(pixels),
      renderInfo,
      timings: summarize(samples)
    };
  } catch (error) {
    return {
      supported: false,
      error: error?.message || String(error),
      errorStage: stage,
      code: error?.code || null
    };
  } finally {
    built.dispose();
    if (created) await disposeOwnedRenderer(created.renderer);
    canvas.remove();
  }
}

export async function runWebGpuWebGlComparison({
  container = document.body,
  width = 640,
  height = 360,
  frames = 12,
  thresholds = {}
} = {}) {
  if (!Number.isSafeInteger(width) || width < 64 || !Number.isSafeInteger(height) || height < 64) {
    throw new RangeError('WEBGPU_COMPARE_INVALID_DIMENSIONS');
  }
  if (!Number.isSafeInteger(frames) || frames < 1 || frames > 120) {
    throw new RangeError('WEBGPU_COMPARE_INVALID_FRAMES');
  }
  const limits = { ...DEFAULT_THRESHOLDS, ...thresholds };
  const host = typeof container === 'string' ? document.querySelector(container) : container;
  if (!host) throw new Error('WEBGPU_COMPARE_CONTAINER_MISSING');
  host.replaceChildren();

  const runs = {};
  for (const mode of ['webgpu', 'webgl2']) {
    runs[mode] = await runBackend(mode, { host, width, height, frames });
  }
  let auto = null;
  let autoRenderer = null;
  try {
    const canvas = document.createElement('canvas');
    const created = await createRenderer({ mode: 'auto', antialias: false, canvas });
    autoRenderer = created.renderer;
    auto = { info: created.info, description: backendDescription(created.renderer, created.info) };
  } catch (error) {
    auto = { unavailable: true, error: error?.message || String(error), code: error?.code || null };
  } finally {
    if (autoRenderer) await disposeOwnedRenderer(autoRenderer);
  }
  const webgpu = runs.webgpu;
  const webgl2 = runs.webgl2;
  const both = webgpu.supported && webgl2.supported;
  const comparison = both ? comparePixels(webgpu.pixels, webgl2.pixels) : null;
  const renderInfoMatches = both
    ? (webgpu.renderInfo.calls === webgl2.renderInfo.calls || webgpu.renderInfo.calls == null || webgl2.renderInfo.calls == null)
      && (webgpu.renderInfo.triangles === webgl2.renderInfo.triangles || webgpu.renderInfo.triangles == null || webgl2.renderInfo.triangles == null)
    : null;
  const checks = {
    webgpuAvailable: webgpu.supported === true,
    webgl2Available: webgl2.supported === true,
    autoModeReported: Boolean(auto?.info),
    autoSelectionConsistent: auto?.info
      ? (auto.info.backend === 'webgpu' && auto.info.fallback === false)
        || (auto.info.backend === 'webgl2' && auto.info.fallback === true)
      : true,
    bothNonBlank: both
      && webgpu.pixelStats.luminanceStdDev >= limits.minLuminanceStdDev
      && webgl2.pixelStats.luminanceStdDev >= limits.minLuminanceStdDev,
    pixelAgreement: both
      && comparison.meanAbsDiff <= limits.maxMeanAbsDiff
      && comparison.fractionOver16 <= limits.maxPixelsOver16Fraction,
    renderInfoMatches
  };
  const timingRatio = both && webgpu.timings.p50Ms > 0 && webgl2.timings.p50Ms > 0
    ? round(webgl2.timings.p50Ms / webgpu.timings.p50Ms, 3)
    : null;

  for (const run of Object.values(runs)) delete run.pixels;
  return {
    experiment: 'webgpu-vs-webgl2',
    resolution: { width, height },
    frames,
    thresholds: limits,
    auto,
    webgpu,
    webgl2,
    comparison,
    timingRatioWebglP50OverWebgpuP50: timingRatio,
    renderInfoMatches,
    checks
  };
}
