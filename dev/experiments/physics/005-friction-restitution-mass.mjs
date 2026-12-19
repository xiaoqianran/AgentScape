/**
 * 06 · Friction, restitution and mass behavior comparison.
 *
 * Measures slide distance across friction values, bounce height across
 * restitution values, and velocity response to the same impulse across masses
 * on Rapier and Jolt.
 *
 * Usage: node dev/experiments/physics/005-friction-restitution-mass.mjs
 */
import * as THREE from 'three';
import { PhysicsScenarioContext } from '../../../apps/observatory/labs/physics/PhysicsScenarioContext.js';
import { createPhysicsBackend } from '../../../apps/observatory/labs/physics/backends.js';

const BACKENDS = ['rapier', 'jolt'];
const FIXED_DT = 1 / 60;
const round = (value, digits = 4) => Number(value.toFixed(digits));

async function withContext(backendId, fn) {
  const ctx = new PhysicsScenarioContext({
    scene: new THREE.Scene(),
    backend: await createPhysicsBackend(backendId)
  });
  await ctx.init();
  try {
    return await fn(ctx);
  } finally {
    ctx.dispose();
  }
}

async function frictionCase(backendId, friction) {
  return withContext(backendId, (ctx) => {
    ctx.addBox({
      id: 'floor', type: 'fixed', position: [0, -0.5, 0], halfExtents: [20, 0.5, 20],
      friction, restitution: 0
    });
    ctx.addBox({
      id: 'block', type: 'dynamic', position: [0, 0.25, 0], halfExtents: [0.25, 0.25, 0.25],
      mass: 1, friction, restitution: 0, linearDamping: 0, angularDamping: 0, gravityScale: 1, canSleep: false
    });
    ctx.physics.setMotion('block', { linearVelocity: [4, 0, 0], angularVelocity: [0, 0, 0] });
    const startX = ctx.position('block')[0];
    for (let step = 0; step < 180; step += 1) ctx.step(FIXED_DT);
    const end = ctx.position('block');
    return {
      backend: backendId,
      friction,
      initialVelocity: 4,
      steps: 180,
      displacementX: round(end[0] - startX),
      finalVelocityX: round(ctx.motion('block').linearVelocity[0])
    };
  });
}

async function restitutionCase(backendId, restitution) {
  return withContext(backendId, (ctx) => {
    ctx.addBox({
      id: 'floor', type: 'fixed', position: [0, -0.5, 0], halfExtents: [5, 0.5, 5],
      friction: 0, restitution
    });
    ctx.addBox({
      id: 'ball', type: 'dynamic', position: [0, 2.5, 0], halfExtents: [0.25, 0.25, 0.25],
      mass: 1, friction: 0, restitution, linearDamping: 0, angularDamping: 0, gravityScale: 1, canSleep: false
    });
    const heights = [];
    let contacted = false;
    for (let step = 0; step < 300; step += 1) {
      ctx.step(FIXED_DT);
      const y = ctx.position('ball')[1];
      heights.push(y);
      if (y < 0.35) contacted = true;
    }
    let bounceApexY = null;
    if (contacted) {
      const contactStep = heights.findIndex((y) => y < 0.35);
      bounceApexY = Math.max(...heights.slice(contactStep));
    }
    return {
      backend: backendId,
      restitution,
      dropCenterY: 2.5,
      restCenterY: 0.25,
      contactReached: contacted,
      bounceApexCenterY: bounceApexY == null ? null : round(bounceApexY),
      bounceRiseAboveRest: bounceApexY == null ? null : round(bounceApexY - 0.25)
    };
  });
}

async function massCase(backendId, mass) {
  return withContext(backendId, (ctx) => {
    ctx.addBox({
      id: 'mass', type: 'dynamic', position: [0, 1, 0], halfExtents: [0.25, 0.25, 0.25],
      mass, friction: 0, restitution: 0, linearDamping: 0, angularDamping: 0,
      gravityScale: 0, canSleep: false
    });
    ctx.physics.setMotion('mass', { linearVelocity: [0, 0, 0], angularVelocity: [0, 0, 0] });
    const impulse = 4;
    ctx.physics.applyImpulse('mass', [impulse, 0, 0]);
    const velocityImmediate = ctx.motion('mass').linearVelocity[0];
    ctx.step(FIXED_DT);
    const velocityAfterStep = ctx.motion('mass').linearVelocity[0];
    return {
      backend: backendId,
      mass,
      impulse,
      velocityImmediate: round(velocityImmediate),
      velocityAfterStep: round(velocityAfterStep),
      expectedVelocity: round(impulse / mass)
    };
  });
}

const friction = [];
const restitution = [];
const mass = [];
for (const backendId of BACKENDS) {
  for (const value of [0, 0.2, 0.5, 0.9]) friction.push(await frictionCase(backendId, value));
  for (const value of [0.2, 0.8]) restitution.push(await restitutionCase(backendId, value));
  for (const value of [1, 4]) mass.push(await massCase(backendId, value));
}

const lookup = (rows, backend, key, value) => rows.find((row) => row.backend === backend && row[key] === value);
const checks = {};
for (const backendId of BACKENDS) {
  const fr = [0, 0.2, 0.5, 0.9].map((value) => lookup(friction, backendId, 'friction', value));
  checks[backendId + 'FrictionMonotonic'] = fr[0].displacementX > fr[1].displacementX
    && fr[1].displacementX > fr[2].displacementX
    && fr[2].displacementX >= fr[3].displacementX - 0.02;
  const low = lookup(restitution, backendId, 'restitution', 0.2);
  const high = lookup(restitution, backendId, 'restitution', 0.8);
  checks[backendId + 'RestitutionIncreasesBounce'] = high.bounceRiseAboveRest > low.bounceRiseAboveRest + 0.2;
  const m1 = lookup(mass, backendId, 'mass', 1);
  const m4 = lookup(mass, backendId, 'mass', 4);
  checks[backendId + 'ImpulseVelocityRatio'] = Math.abs(m1.velocityAfterStep / m4.velocityAfterStep - 4) < 0.05;
  checks[backendId + 'MassMatchesImpulse'] = Math.abs(m1.velocityImmediate - 4) < 0.05
    && Math.abs(m4.velocityImmediate - 1) < 0.05;
}

const report = { experiment: 'friction-restitution-mass', checks, friction, restitution, mass };
console.log(JSON.stringify(report, null, 2));
if (Object.values(checks).some((value) => value !== true)) process.exitCode = 1;
