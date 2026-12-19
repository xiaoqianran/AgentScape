/**
 * 02 · Euler angles vs quaternions.
 *
 * Usage: node dev/experiments/threejs/001-euler-quaternion.mjs
 * Exit code is non-zero when any check fails.
 */
import * as THREE from 'three';

const deg = (value) => value * Math.PI / 180;
const toDeg = (value) => value * 180 / Math.PI;
const round = (value, digits = 6) => Number(value.toFixed(digits));
const eulerQuaternion = (x, y, z, order = 'XYZ') =>
  new THREE.Quaternion().setFromEuler(new THREE.Euler(deg(x), deg(y), deg(z), order));
const angularDifference = (a, b) => toDeg(a.angleTo(b));

const results = {};

// 1. Euler order changes the resulting orientation.
{
  const xyz = eulerQuaternion(90, 60, 30, 'XYZ');
  const zyx = eulerQuaternion(90, 60, 30, 'ZYX');
  const difference = angularDifference(xyz, zyx);
  results.eulerOrder = {
    xyz: xyz.toArray().map((value) => round(value)),
    zyx: zyx.toArray().map((value) => round(value)),
    angularDifferenceDegrees: round(difference, 3),
    orderMatters: difference > 10
  };
}

// 2. Gimbal lock: at pitch +90° the XYZ representation loses one degree of freedom.
{
  const yaw = 90;
  const reference = eulerQuaternion(0, yaw, 0, 'XYZ');
  let matched = null;
  for (let x = -180; x <= 180 && !matched; x += 5) {
    for (let z = -180; z <= 180; z += 5) {
      if (x === 0 && z === 0) continue;
      const candidate = eulerQuaternion(x, yaw, z, 'XYZ');
      if (angularDifference(reference, candidate) < 1e-4) {
        matched = { x, z, sameOrientation: true };
        break;
      }
    }
  }
  results.gimbalLock = {
    pitchDegrees: yaw,
    reference: [0, yaw, 0],
    matched,
    lostDegreeOfFreedom: Boolean(matched)
  };
}

// 3. Quaternion slerp takes the shortest arc; naive Euler interpolation does not.
{
  const start = new THREE.Quaternion();
  const end = eulerQuaternion(0, 270, 0);
  const equivalentEnd = eulerQuaternion(0, -90, 0);
  const slerpMid = start.clone().slerp(end, 0.5);
  const eulerMid = eulerQuaternion(0, 135, 0);
  const midpointDifference = angularDifference(slerpMid, eulerMid);
  results.shortestPath = {
    startToEndDegrees: round(angularDifference(start, end), 3),
    endpointRepresentationsEquivalent: angularDifference(end, equivalentEnd) < 1e-5,
    slerpMidToStartDegrees: round(angularDifference(slerpMid, start), 3),
    naiveEulerMidToSlerpMidDegrees: round(midpointDifference, 3),
    slerpAvoidedLongArc: midpointDifference > 90
  };
}

// 4. Parent * local composition is not commutative.
{
  const parent = eulerQuaternion(0, 90, 0);
  const local = eulerQuaternion(90, 0, 0);
  const parentThenLocal = parent.clone().multiply(local);
  const localThenParent = local.clone().multiply(parent);
  const forward = new THREE.Vector3(0, 0, -1);
  const a = forward.clone().applyQuaternion(parentThenLocal).toArray().map((value) => round(value));
  const b = forward.clone().applyQuaternion(localThenParent).toArray().map((value) => round(value));
  const difference = angularDifference(parentThenLocal, localThenParent);
  results.compositionOrder = {
    parentThenLocal,
    localThenParent,
    angularDifferenceDegrees: round(difference, 3),
    forwardParentThenLocal: a,
    forwardLocalThenParent: b,
    nonCommutative: difference > 10
  };
}

// 5. Repeated quaternion multiplication drifts from unit length unless normalized.
{
  const step = eulerQuaternion(1, 2, 3);
  let q = new THREE.Quaternion();
  for (let i = 0; i < 10000; i += 1) q.multiply(step);
  const lengthBefore = q.length();
  q.normalize();
  const lengthAfter = q.length();
  results.normalization = {
    operations: 10000,
    lengthBeforeNormalize: lengthBefore,
    drift: Math.abs(lengthBefore - 1),
    lengthAfterNormalize: lengthAfter,
    normalizedError: Math.abs(lengthAfter - 1)
  };
}

const checks = {
  eulerOrderMatters: results.eulerOrder.orderMatters,
  gimbalLockObserved: results.gimbalLock.lostDegreeOfFreedom,
  equivalentEndpoint: results.shortestPath.endpointRepresentationsEquivalent,
  slerpTakesShortestArc: results.shortestPath.slerpAvoidedLongArc,
  compositionAffectsForward: results.compositionOrder.nonCommutative,
  normalizedUnitLength: results.normalization.normalizedError < 1e-12
};

const report = { experiment: 'euler-vs-quaternion', checks, results };
console.log(JSON.stringify(report, null, 2));
if (Object.values(checks).some((value) => value !== true)) process.exitCode = 1;
