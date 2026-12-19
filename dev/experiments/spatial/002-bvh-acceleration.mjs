/**
 * 09 · BVH acceleration for repeated raycasts.
 *
 * Builds the same dense scene twice: one plain Three.js mesh tree and one with
 * object-scoped three-mesh-bvh acceleration. Compares hit results, measures
 * repeated raycast cost, checks transformed bounds, and verifies release.
 *
 * Usage: node dev/experiments/spatial/002-bvh-acceleration.mjs
 */
import * as THREE from 'three';
import {
  ensureBoundsTrees,
  disposeBoundsTrees,
  bvhRuntimeStatus
} from '../../../modules/rendering/spatial/ThreeBvhRuntime.js';

const RAYS_W = 32;
const RAYS_H = 24;
const round = (value, digits = 3) => Number(value.toFixed(digits));
const prototypeRaycast = THREE.Mesh.prototype.raycast;

const geometries = [];
const materials = [];
const meshes = [];

function buildGroup() {
  const group = new THREE.Group();
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 4; column += 1) {
      const geometry = new THREE.SphereGeometry(0.45, 48, 32);
      const material = new THREE.MeshBasicMaterial({ color: 0x4f9fe0 });
      geometries.push(geometry);
      materials.push(material);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = 'sphere-' + row + '-' + column;
      mesh.position.set((column - 1.5) * 1.15, 0.7 + row * 1.05, -row * 0.3);
      mesh.rotation.set(row * 0.17, column * 0.23, 0);
      group.add(mesh);
      meshes.push(mesh);
    }
  }
  const knotGeometry = new THREE.TorusKnotGeometry(1.1, 0.32, 180, 32);
  const knotMaterial = new THREE.MeshBasicMaterial({ color: 0xe7c15a });
  geometries.push(knotGeometry);
  materials.push(knotMaterial);
  const knot = new THREE.Mesh(knotGeometry, knotMaterial);
  knot.name = 'knot';
  knot.position.set(0, 1.5, 0.8);
  knot.rotation.set(0.2, 0.5, 0);
  group.add(knot);
  group.updateMatrixWorld(true);
  return group;
}

function buildReferenceGroup(acceleratedGroup) {
  const group = new THREE.Group();
  for (const source of acceleratedGroup.children) {
    const mesh = new THREE.Mesh(source.geometry, source.material);
    mesh.name = source.name;
    mesh.position.copy(source.position);
    mesh.rotation.copy(source.rotation);
    group.add(mesh);
  }
  group.updateMatrixWorld(true);
  return group;
}

const scene = new THREE.Scene();
const accelerated = buildGroup();
const plain = buildReferenceGroup(accelerated);
scene.add(accelerated, plain);

const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
camera.position.set(0, 2.4, 7.5);
camera.lookAt(0, 1.6, -0.3);
camera.updateMatrixWorld(true);

const raycaster = new THREE.Raycaster();
const rayDefinitions = [];
for (let y = 0; y < RAYS_H; y += 1) {
  for (let x = 0; x < RAYS_W; x += 1) {
    const ndc = new THREE.Vector2(
      ((x + 0.5) / RAYS_W) * 1.3 - 0.65,
      ((y + 0.5) / RAYS_H) * 1.1 - 0.55
    );
    raycaster.setFromCamera(ndc, camera);
    rayDefinitions.push({
      origin: raycaster.ray.origin.clone(),
      direction: raycaster.ray.direction.clone()
    });
  }
}

function castAll(root) {
  const hits = [];
  for (const ray of rayDefinitions) {
    raycaster.set(ray.origin, ray.direction);
    raycaster.far = Infinity;
    const hit = raycaster.intersectObjects([root], true)[0];
    hits.push(hit ? {
      id: hit.object.name,
      distance: hit.distance,
      point: hit.point.toArray()
    } : null);
  }
  return hits;
}

function measure(root, { warmup = 12 } = {}) {
  for (let i = 0; i < Math.min(warmup, rayDefinitions.length); i += 1) {
    raycaster.set(rayDefinitions[i].origin, rayDefinitions[i].direction);
    raycaster.intersectObjects([root], true);
  }
  const started = performance.now();
  const hits = castAll(root);
  return { elapsedMs: performance.now() - started, hits };
}

function hitsMatch(a, b) {
  if (a.length !== b.length) return { match: false, firstMismatch: { index: -1, reason: 'length' } };
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i];
    const right = b[i];
    if (!left || !right) {
      if (left === right) continue;
      return { match: false, firstMismatch: { index: i, left, right } };
    }
    if (left.id !== right.id || Math.abs(left.distance - right.distance) > 1e-5) {
      return { match: false, firstMismatch: { index: i, left, right } };
    }
    for (let axis = 0; axis < 3; axis += 1) {
      if (Math.abs(left.point[axis] - right.point[axis]) > 1e-5) {
        return { match: false, firstMismatch: { index: i, axis, left, right } };
      }
    }
  }
  return { match: true, firstMismatch: null };
}

const triangleCount = geometries.reduce((sum, geometry) => sum + (geometry.index?.count ?? 0) / 3, 0);
const baseStatic = measure(plain);
const beforeStatus = bvhRuntimeStatus();
const buildStarted = performance.now();
const ensureResult = ensureBoundsTrees(accelerated);
const buildMs = performance.now() - buildStarted;
const afterStatus = bvhRuntimeStatus();
const acceleratedStatic = measure(accelerated);
const staticComparison = hitsMatch(baseStatic.hits, acceleratedStatic.hits);

accelerated.rotation.y = 0.62;
accelerated.position.set(0.8, 0.2, 0.1);
accelerated.updateMatrixWorld(true);
plain.rotation.copy(accelerated.rotation);
plain.position.copy(accelerated.position);
plain.updateMatrixWorld(true);
const transformedAccelerated = measure(accelerated, { warmup: 0 });
const transformedPlain = measure(plain, { warmup: 0 });
const transformedComparison = hitsMatch(transformedPlain.hits, transformedAccelerated.hits);

const hitCount = acceleratedStatic.hits.filter(Boolean).length;
const disposeResult = disposeBoundsTrees(accelerated);
const afterDisposeStatus = bvhRuntimeStatus();
const restoredRaycast = accelerated.children.every((mesh) => mesh.raycast === prototypeRaycast);
const boundsTreeReleased = geometries.every((geometry) => !geometry.boundsTree);

const checks = {
  geometryDenseEnough: triangleCount >= 30000,
  bvhStaysObjectScoped: beforeStatus.installed === false
    && afterStatus.installed === false
    && afterStatus.scope === 'object-instance'
    && ensureResult.acceleratedCount === accelerated.children.length
    && THREE.Mesh.prototype.raycast === prototypeRaycast,
  staticHitsMatch: staticComparison.match,
  transformedHitsMatch: transformedComparison.match,
  bvhIsFaster: acceleratedStatic.elapsedMs < baseStatic.elapsedMs,
  significantSpeedup: baseStatic.elapsedMs / Math.max(acceleratedStatic.elapsedMs, 0.001) >= 1.5,
  releaseRestoresOwnership: disposeResult.disposedCount === geometries.length
    && disposeResult.restoredCount === accelerated.children.length
    && restoredRaycast
    && boundsTreeReleased
    && afterDisposeStatus.acceleratedObjectCount === 0
};

const report = {
  experiment: 'bvh-acceleration',
  rays: rayDefinitions.length,
  triangles: triangleCount,
  hitRays: hitCount,
  timingsMs: {
    bvhBuildMs: round(buildMs),
    plainRaycastMs: round(baseStatic.elapsedMs),
    bvhRaycastMs: round(acceleratedStatic.elapsedMs),
    speedup: round(baseStatic.elapsedMs / Math.max(acceleratedStatic.elapsedMs, 0.001), 2),
    transformedPlainRaycastMs: round(transformedPlain.elapsedMs),
    transformedBvhRaycastMs: round(transformedAccelerated.elapsedMs)
  },
  bvhStatus: { before: beforeStatus, after: afterStatus, afterDispose: afterDisposeStatus },
  ensureResult,
  disposeResult,
  staticComparison,
  transformedComparison,
  checks
};
console.log(JSON.stringify(report, null, 2));
for (const geometry of geometries) geometry.dispose();
for (const material of materials) material.dispose();
if (Object.values(checks).some((value) => value !== true)) process.exitCode = 1;
