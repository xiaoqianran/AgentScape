/**
 * 14 · Frustum and occlusion culling reference experiment.
 *
 * Uses CPU raycasting to build a deterministic depth buffer for a small scene,
 * then evaluates the same conservative Hi-Z rule used by the GPU path. A target
 * may only be culled when no sample ray can see it.
 *
 * Usage: node dev/experiments/rendering/001-frustum-occlusion.mjs
 * Exit code is non-zero when any required check fails.
 */
import * as THREE from 'three';
import {
  buildDepthPyramid,
  depthPyramidLayout,
  isDepthRectOccluded
} from '../../../modules/rendering/HiZOcclusion.js';

const WIDTH = 240;
const HEIGHT = 135;
const round = (value, digits = 4) => Number(value.toFixed(digits));

function addBox(scene, meshes, id, position, halfExtents, color) {
  const geometry = new THREE.BoxGeometry(halfExtents[0] * 2, halfExtents[1] * 2, halfExtents[2] * 2);
  const material = new THREE.MeshBasicMaterial({ color });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = id;
  mesh.position.fromArray(position);
  mesh.updateMatrixWorld(true);
  scene.add(mesh);
  meshes.push(mesh);
  return mesh;
}

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, WIDTH / HEIGHT, 0.1, 100);
camera.position.set(0, 1.5, 10);
camera.lookAt(0, 1.5, 0);
camera.coordinateSystem = THREE.WebGPUCoordinateSystem;
camera.updateProjectionMatrix();
camera.updateMatrixWorld(true);

const meshes = [];
const occluder = addBox(scene, meshes, 'wall', [0, 1.5, 2], [2, 1.5, 0.1], 0x445566);
const targets = [
  addBox(scene, meshes, 'hidden-center', [0, 1.5, -2], [0.4, 0.4, 0.4], 0xff5555),
  addBox(scene, meshes, 'hidden-offset', [0.8, 1.0, -3], [0.3, 0.3, 0.3], 0xff8844),
  addBox(scene, meshes, 'visible-right', [3.5, 1.5, -1], [0.4, 0.4, 0.4], 0x55cc55),
  addBox(scene, meshes, 'visible-left', [-3.2, 1.0, -1], [0.4, 0.4, 0.4], 0x55aaff),
  addBox(scene, meshes, 'visible-front', [-2.2, 1.0, 6], [0.35, 0.35, 0.35], 0xffff55),
  addBox(scene, meshes, 'partial-edge', [3.4, 1.5, -2], [0.6, 0.6, 0.6], 0xcc66ff),
  addBox(scene, meshes, 'offscreen', [50, 1.5, 0], [0.4, 0.4, 0.4], 0x888888)
];

const clip = new THREE.Matrix4()
  .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
const frustum = new THREE.Frustum().setFromProjectionMatrix(
  clip,
  camera.coordinateSystem,
  camera.reversedDepth
);

const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const depth = new Float32Array(WIDTH * HEIGHT).fill(1);
const depthHits = new Map();
const started = performance.now();
for (let y = 0; y < HEIGHT; y += 1) {
  for (let x = 0; x < WIDTH; x += 1) {
    ndc.set(((x + 0.5) / WIDTH) * 2 - 1, 1 - ((y + 0.5) / HEIGHT) * 2);
    raycaster.setFromCamera(ndc, camera);
    const hit = raycaster.intersectObjects(meshes, false)[0];
    if (!hit) continue;
    const point = new THREE.Vector4(hit.point.x, hit.point.y, hit.point.z, 1).applyMatrix4(clip);
    const value = point.z / point.w;
    if (!Number.isFinite(value)) continue;
    depth[y * WIDTH + x] = THREE.MathUtils.clamp(value, 0, 1);
    depthHits.set(hit.object.name, (depthHits.get(hit.object.name) || 0) + 1);
  }
}
const rasterMs = performance.now() - started;
const pyramid = buildDepthPyramid(depth, WIDTH, HEIGHT);
const layout = depthPyramidLayout(WIDTH, HEIGHT);

function sampleVisibility(mesh) {
  const box = new THREE.Box3().setFromObject(mesh);
  const samples = [];
  for (let ix = 0; ix < 3; ix += 1) {
    for (let iy = 0; iy < 3; iy += 1) {
      for (let iz = 0; iz < 3; iz += 1) {
        const point = new THREE.Vector3(
          THREE.MathUtils.lerp(box.min.x, box.max.x, ix / 2),
          THREE.MathUtils.lerp(box.min.y, box.max.y, iy / 2),
          THREE.MathUtils.lerp(box.min.z, box.max.z, iz / 2)
        );
        const direction = point.clone().sub(camera.position);
        const distance = direction.length();
        if (distance < 1e-5) continue;
        raycaster.set(camera.position, direction.divideScalar(distance));
        raycaster.far = distance + 1e-4;
        const hit = raycaster.intersectObjects(meshes, false)[0];
        if (hit?.object === mesh) samples.push(point);
      }
    }
    if (samples.length) break;
  }
  raycaster.far = Infinity;
  return { visible: samples.length > 0, sampleCount: 27, visibleSamples: samples.length };
}

function evaluateTarget(mesh) {
  const box = new THREE.Box3().setFromObject(mesh);
  const frustumVisible = frustum.intersectsBox(box);
  const reference = frustumVisible ? sampleVisibility(mesh) : { visible:false, sampleCount:27, visibleSamples:0 };
  let occlusionCulled = false;
  let frustumCulled = !frustumVisible;
  let nearest = null;
  let rect = null;
  let valid = false;
  if (frustumVisible) {
    const min = box.min;
    const max = box.max;
    let lowX = Infinity;
    let lowY = Infinity;
    let highX = -Infinity;
    let highY = -Infinity;
    nearest = 1;
    valid = true;
    for (let i = 0; i < 8; i += 1) {
      const x = i & 1 ? max.x : min.x;
      const y = i & 2 ? max.y : min.y;
      const z = i & 4 ? max.z : min.z;
      const point = new THREE.Vector4(x, y, z, 1).applyMatrix4(clip);
      if (point.w <= 1e-5) { valid = false; break; }
      const nx = point.x / point.w;
      const ny = point.y / point.w;
      const nz = point.z / point.w;
      if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz) || nz < 0 || nz > 1) {
        valid = false;
        break;
      }
      const px = (nx * 0.5 + 0.5) * WIDTH;
      const py = (0.5 - ny * 0.5) * HEIGHT;
      lowX = Math.min(lowX, px);
      highX = Math.max(highX, px);
      lowY = Math.min(lowY, py);
      highY = Math.max(highY, py);
      nearest = Math.min(nearest, nz);
    }
    if (valid) {
      rect = [lowX, lowY, highX, highY];
      occlusionCulled = isDepthRectOccluded(pyramid, rect, nearest);
    }
  }
  const culled = frustumCulled || occlusionCulled;
  const falseCull = culled && reference.visible;
  const missedCull = !culled && !reference.visible;
  return {
    id: mesh.name,
    referenceVisible: reference.visible,
    visibleSamples: reference.visibleSamples,
    frustumVisible,
    frustumCulled,
    occlusionCulled,
    culled,
    culledBy: frustumCulled ? 'frustum' : occlusionCulled ? 'hi-z' : null,
    falseCull,
    missedCull,
    projectedRect: rect?.map((value) => round(value, 2)) ?? null,
    nearestDepth: nearest == null ? null : round(nearest, 6),
    depthHits: depthHits.get(mesh.name) || 0
  };
}

const targetRows = targets.map(evaluateTarget);
const byId = Object.fromEntries(targetRows.map((row) => [row.id, row]));
const checks = {
  noFalseCulls: targetRows.every((row) => !row.falseCull),
  hidesCenterBehindWall: byId['hidden-center'].occlusionCulled === true,
  hidesOffsetBehindWall: byId['hidden-offset'].occlusionCulled === true,
  keepsVisibleRight: byId['visible-right'].culled === false && byId['visible-right'].referenceVisible,
  keepsVisibleLeft: byId['visible-left'].culled === false && byId['visible-left'].referenceVisible,
  keepsVisibleFront: byId['visible-front'].culled === false && byId['visible-front'].referenceVisible,
  keepsPartialEdge: byId['partial-edge'].culled === false && byId['partial-edge'].referenceVisible,
  frustumCullsOffscreen: byId['offscreen'].frustumCulled === true
};
const report = {
  experiment: 'frustum-and-conservative-hiz-occlusion',
  resolution: { width: WIDTH, height: HEIGHT },
  camera: { position: camera.position.toArray(), fov: camera.fov },
  occluder: { id: occluder.name, position: occluder.position.toArray() },
  depthPyramid: {
    levels: layout.levels.length,
    samples: layout.count,
    overheadRatio: round(layout.count / (WIDTH * HEIGHT), 4)
  },
  rasterMs: round(rasterMs, 3),
  checks,
  summary: {
    targets: targetRows.length,
    culled: targetRows.filter((row) => row.culled).length,
    falseCulls: targetRows.filter((row) => row.falseCull).length,
    missedCulls: targetRows.filter((row) => row.missedCull).length
  },
  targets: targetRows
};
console.log(JSON.stringify(report, null, 2));
if (Object.values(checks).some((value) => value !== true)) process.exitCode = 1;
