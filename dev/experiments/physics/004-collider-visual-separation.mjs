/**
 * 05 · Collider and visual model separation.
 *
 * A large visual cube owns a much smaller simulation collider. The experiment
 * checks that falling contact and both raycast APIs use their own geometry:
 * physics follows the collider, while the visual raycast follows the mesh.
 *
 * Usage: node dev/experiments/physics/004-collider-visual-separation.mjs
 */
import * as THREE from 'three';
import { PhysicsScenarioContext } from '../../../apps/observatory/labs/physics/PhysicsScenarioContext.js';
import { createPhysicsBackend } from '../../../apps/observatory/labs/physics/backends.js';
import { SpatialSystem } from '../../../modules/world/runtime/systems/SpatialSystem.js';

const BACKENDS = ['rapier', 'jolt'];
const FIXED_DT = 1 / 60;
const STEPS = 240;
const round = (value, digits = 4) => Number(value.toFixed(digits));

async function runBackend(backendId) {
  const backend = await createPhysicsBackend(backendId);
  const ctx = new PhysicsScenarioContext({ scene: new THREE.Scene(), backend });
  await ctx.init();
  try {
    ctx.addBox({
      id: 'floor',
      type: 'fixed',
      position: [0, -0.5, 0],
      halfExtents: [5, 0.5, 5],
      friction: 0.8,
      restitution: 0
    });
    const visual = new THREE.Mesh(
      new THREE.BoxGeometry(2, 2, 2),
      new THREE.MeshStandardMaterial({ color: 0x4f9fe0 })
    );
    visual.userData.instanceId = 'crate';
    ctx.addShapeBody({
      id: 'crate',
      object: visual,
      position: [0, 3, 0],
      physics: {
        body: 'dynamic',
        mass: 1,
        friction: 0.8,
        restitution: 0,
        colliders: [{ shape: 'box', halfExtents: [0.25, 0.25, 0.25] }]
      }
    });
    for (let step = 0; step < STEPS; step += 1) ctx.step(FIXED_DT);
    const finalPosition = ctx.position('crate');
    const physicsHit = ctx.physics.raycast([-3, finalPosition[1], 0], [3, finalPosition[1], 0]);
    const spatial = new SpatialSystem({ store: ctx.store });
    const visualHits = spatial.raycast([-3, finalPosition[1], 0], [1, 0, 0], 10);
    return {
      backend: backendId,
      finalPosition: finalPosition.map((value) => round(value)),
      visualHalfExtent: 1,
      colliderHalfExtent: 0.25,
      expectedColliderRestY: 0.25,
      expectedVisualRestY: 1,
      physicsHit: physicsHit ? {
        id: physicsHit.id,
        distance: round(physicsHit.distance),
        point: physicsHit.point.map((value) => round(value))
      } : null,
      visualHit: visualHits[0] || null
    };
  } finally {
    ctx.dispose();
  }
}

const rows = [];
for (const backendId of BACKENDS) rows.push(await runBackend(backendId));
const checks = {};
for (const row of rows) {
  checks[row.backend + 'RestsOnCollider'] = Math.abs(row.finalPosition[1] - row.expectedColliderRestY) < 0.05;
  checks[row.backend + 'DoesNotRestOnVisual'] = row.finalPosition[1] < 0.7;
  checks[row.backend + 'PhysicsRayHitsCollider'] = Boolean(row.physicsHit)
    && row.physicsHit.id === 'crate'
    && Math.abs(row.physicsHit.distance - 2.75) < 0.03;
  checks[row.backend + 'VisualRayHitsMesh'] = Boolean(row.visualHit)
    && row.visualHit.id === 'crate'
    && Math.abs(row.visualHit.distance - 2) < 0.03;
}
const report = { experiment: 'collider-visual-separation', checks, rows };
console.log(JSON.stringify(report, null, 2));
if (Object.values(checks).some((value) => value !== true)) process.exitCode = 1;
