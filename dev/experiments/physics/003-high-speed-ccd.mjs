/**
 * 07 · High-speed collision and continuous collision detection (CCD).
 *
 * Runs identical thin-wall projectile scenes on Rapier and Jolt, with CCD
 * disabled and enabled, using the production PhysicsSystem through the
 * Observatory physics context.
 *
 * Usage: node dev/experiments/physics/003-high-speed-ccd.mjs
 * Exit code is non-zero when any required check fails.
 */
import * as THREE from 'three';
import { PhysicsScenarioContext } from '../../../apps/observatory/labs/physics/PhysicsScenarioContext.js';
import { createPhysicsBackend } from '../../../apps/observatory/labs/physics/backends.js';

const FIXED_DT = 1 / 60;
const PROJECTILE_HALF = 0.05;
const WALL_HALF_X = 0.02;
const WALL_X = 0;
const START_X = -1.5;
const CONTACT_X = WALL_X - WALL_HALF_X - PROJECTILE_HALF;
const STEPS = 12;
const SPEEDS = [60, 120, 240, 480];
const BACKENDS = ['rapier', 'jolt'];

const round = (value, digits = 4) => Number(value.toFixed(digits));

async function runCase(backendId, speed, ccd) {
  const backend = await createPhysicsBackend(backendId);
  const ctx = new PhysicsScenarioContext({ scene: new THREE.Scene(), backend });
  await ctx.init();
  try {
    ctx.addBox({
      id: 'wall',
      type: 'fixed',
      position: [WALL_X, 0, 0],
      halfExtents: [WALL_HALF_X, 2, 2],
      friction: 0,
      restitution: 0
    });
    ctx.addBox({
      id: 'projectile',
      type: 'dynamic',
      position: [START_X, 0, 0],
      halfExtents: [PROJECTILE_HALF, PROJECTILE_HALF, PROJECTILE_HALF],
      mass: 1,
      friction: 0,
      restitution: 0,
      linearDamping: 0,
      angularDamping: 0,
      gravityScale: 0,
      canSleep: false,
      ccd
    });
    ctx.physics.setMotion('projectile', {
      linearVelocity: [speed, 0, 0],
      angularVelocity: [0, 0, 0]
    });
    const samples = [];
    for (let step = 0; step < STEPS; step += 1) {
      ctx.step(FIXED_DT);
      samples.push(ctx.position('projectile')[0]);
    }
    const finalX = samples.at(-1);
    const maxX = Math.max(...samples);
    const crossedWall = maxX > WALL_X + WALL_HALF_X + PROJECTILE_HALF + 0.1;
    return {
      backend: backendId,
      speed,
      ccd,
      stepDisplacement: speed * FIXED_DT,
      wallSpanX: WALL_HALF_X * 2,
      startX: START_X,
      contactX: round(CONTACT_X, 4),
      finalX: round(finalX, 4),
      maxX: round(maxX, 4),
      samples: samples.map((value) => round(value, 3)),
      crossedWall,
      remainedBeforeWall: !crossedWall,
      stoppedNearWall: ccd ? Math.abs(maxX - CONTACT_X) < 0.12 : null
    };
  } finally {
    ctx.dispose();
  }
}

const rows = [];
for (const backendId of BACKENDS) {
  for (const speed of SPEEDS) {
    for (const ccd of [false, true]) {
      rows.push(await runCase(backendId, speed, ccd));
    }
  }
}

const lookup = (backend, speed, ccd) =>
  rows.find((row) => row.backend === backend && row.speed === speed && row.ccd === ccd);
const highSpeed = 240;
const checks = {};
for (const backendId of BACKENDS) {
  const off = lookup(backendId, highSpeed, false);
  const on = lookup(backendId, highSpeed, true);
  checks[backendId + 'BlocksWithCcd'] = on.crossedWall === false;
  checks[backendId + 'CcdNeverCrosses'] = rows
    .filter((row) => row.backend === backendId && row.ccd)
    .every((row) => row.crossedWall === false);
  if (backendId === 'jolt') checks.joltTunnelsWithoutCcd = off.crossedWall === true;
  if (backendId === 'rapier') checks.rapierCatchesWithoutCcd = off.crossedWall === false;
}
checks.joltCcdChangesOutcome = lookup('jolt', highSpeed, true).crossedWall !== lookup('jolt', highSpeed, false).crossedWall;
const backendDifference = {
  withoutCcd: Object.fromEntries(BACKENDS.map((backendId) => [backendId, lookup(backendId, highSpeed, false).crossedWall])),
  withCcd: Object.fromEntries(BACKENDS.map((backendId) => [backendId, lookup(backendId, highSpeed, true).crossedWall]))
};

const summary = Object.fromEntries(BACKENDS.map((backendId) => [
  backendId,
  SPEEDS.map((speed) => {
    const off = lookup(backendId, speed, false);
    const on = lookup(backendId, speed, true);
    return {
      speed,
      stepDisplacement: off.stepDisplacement,
      ccdOff: { crossedWall: off.crossedWall, maxX: off.maxX, finalX: off.finalX },
      ccdOn: { crossedWall: on.crossedWall, maxX: on.maxX, finalX: on.finalX }
    };
  })
]));

const report = {
  experiment: 'high-speed-ccd',
  fixedDt: FIXED_DT,
  steps: STEPS,
  checks,
  backendDifference,
  summary,
  rows
};
console.log(JSON.stringify(report, null, 2));
if (Object.values(checks).some((value) => value !== true)) process.exitCode = 1;
