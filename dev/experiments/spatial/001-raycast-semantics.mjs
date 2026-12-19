/**
 * 08 · Visual vs physics raycasting semantics.
 *
 * Compares SpatialSystem visual raycasts (object-level BVH) with
 * PhysicsSystem.raycast (collider query) on the same scene: matching boxes,
 * torus hole vs box proxy, visual-only ghost, exclusions and distance limits.
 *
 * Usage: node dev/experiments/spatial/001-raycast-semantics.mjs
 */
import * as THREE from 'three';
import { PhysicsScenarioContext } from '../../../apps/observatory/labs/physics/PhysicsScenarioContext.js';
import { createPhysicsBackend } from '../../../apps/observatory/labs/physics/backends.js';
import { SpatialSystem } from '../../../modules/world/runtime/systems/SpatialSystem.js';
import {
  ensureBoundsTrees,
  disposeBoundsTrees,
  bvhRuntimeStatus
} from '../../../modules/rendering/spatial/ThreeBvhRuntime.js';

const BACKENDS = ['rapier', 'jolt'];
const round = (value, digits = 4) => Number(value.toFixed(digits));
const prototypeRaycast = THREE.Mesh.prototype.raycast;

async function runBackend(backendId) {
  const ctx = new PhysicsScenarioContext({
    scene: new THREE.Scene(),
    backend: await createPhysicsBackend(backendId)
  });
  await ctx.init();
  const visualOnly = [];
  try {
    const addFixed = (id, geometry, position, halfExtents, color) => {
      const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color }));
      mesh.userData.instanceId = id;
      ctx.addShapeBody({
        id,
        object: mesh,
        position,
        physics: { body: 'fixed', colliders: [{ shape: 'box', halfExtents }] }
      });
      return mesh;
    };

    const solid = addFixed('solid', new THREE.BoxGeometry(1, 1, 1), [0, 1, 0], [0.5, 0.5, 0.5], 0x4f9fe0);
    const solidBehind = addFixed('solid-behind', new THREE.BoxGeometry(1, 1, 1), [0, 1, -3], [0.5, 0.5, 0.5], 0x6fcf8a);
    const ring = addFixed('ring', new THREE.TorusGeometry(0.5, 0.1, 16, 48), [3, 1, 0], [0.5, 0.5, 0.5], 0xe7c15a);

    const ghost = new THREE.Mesh(
      new THREE.SphereGeometry(0.5, 24, 16),
      new THREE.MeshStandardMaterial({ color: 0xff8844 })
    );
    ghost.name = 'ghost';
    ghost.userData.instanceId = 'ghost';
    ghost.position.set(-3, 1, 0);
    ghost.updateMatrixWorld(true);
    ctx.scene.add(ghost);
    ctx.store.add('ghost', {
      id: 'ghost',
      assetId: 'ghost',
      object: ghost,
      manifest: { id: 'ghost', type: 'prop', source: { kind: 'builtin' }, actions: [] },
      state: {}
    });
    visualOnly.push(ghost);

    const roots = [...ctx.visuals, ...visualOnly];
    for (const root of roots) ensureBoundsTrees(root);
    const bvhStatus = bvhRuntimeStatus();
    const spatial = new SpatialSystem({ store: ctx.store });

    const visualSolidAhead = spatial.raycast([0, 1, 5], [0, 0, -1], 100);
    const physicsSolidAhead = ctx.physics.raycast([0, 1, 5], [0, 1, 0]);
    const visualRingCenter = spatial.raycast([3, 1, 5], [0, 0, -1], 100);
    const physicsRingCenter = ctx.physics.raycast([3, 1, 5], [3, 1, 0]);
    const visualGhost = spatial.raycast([-3, 1, 5], [0, 0, -1], 100);
    const physicsGhost = ctx.physics.raycast([-3, 1, 5], [-3, 1, 0]);
    const physicsExcluded = ctx.physics.raycast([0, 1, 5], [0, 1, -4], { excludeIds: ['solid'] });
    const visualShort = spatial.raycast([0, 1, 5], [0, 0, -1], 4);
    const visualLong = spatial.raycast([0, 1, 5], [0, 0, -1], 5);
    const physicsShort = ctx.physics.raycast([0, 1, 5], [0, 1, 1]);
    const physicsLong = ctx.physics.raycast([0, 1, 5], [0, 1, 0]);

    const visualSolid = visualSolidAhead.find((hit) => hit.id === 'solid') || null;
    const visualBehind = visualSolidAhead.find((hit) => hit.id === 'solid-behind') || null;
    return {
      backend: backendId,
      bvhStatus,
      bvhStatusSnapshot: {
        installed: bvhStatus.installed,
        scope: bvhStatus.scope,
        acceleratedObjectCount: bvhStatus.acceleratedObjectCount
      },
      solidHit: {
        visual: visualSolid,
        physics: physicsSolidAhead ? { id: physicsSolidAhead.id, distance: round(physicsSolidAhead.distance) } : null
      },
      ringHole: {
        visualIds: visualRingCenter.map((hit) => hit.id),
        visualHit: visualRingCenter.find((hit) => hit.id === 'ring') || null,
        physics: physicsRingCenter ? { id: physicsRingCenter.id, distance: round(physicsRingCenter.distance) } : null
      },
      visualOnlyGhost: {
        visualHit: visualGhost.find((hit) => hit.id === 'ghost') || null,
        physics: physicsGhost
      },
      exclusion: {
        visualOrder: visualSolidAhead.map((hit) => hit.id),
        visualBehind,
        physicsExcluded: physicsExcluded ? { id: physicsExcluded.id, distance: round(physicsExcluded.distance) } : null
      },
      distanceLimits: {
        visualMaxDistance4: visualShort.map((hit) => hit.id),
        visualMaxDistance5: visualLong.map((hit) => hit.id),
        physicsTargetDistance4: physicsShort ? { id: physicsShort.id, distance: round(physicsShort.distance) } : null,
        physicsTargetDistance5: physicsLong ? { id: physicsLong.id, distance: round(physicsLong.distance) } : null
      }
    };
  } finally {
    for (const root of [...ctx.visuals, ...visualOnly]) disposeBoundsTrees(root);
    for (const object of visualOnly) {
      object.traverse?.((node) => {
        node.geometry?.dispose?.();
        node.material?.dispose?.();
      });
    }
    ctx.dispose();
  }
}

const rows = [];
for (const backendId of BACKENDS) rows.push(await runBackend(backendId));
const checks = {};
for (const row of rows) {
  const backend = row.backend;
  checks[backend + 'BvhIsScoped'] = row.bvhStatus.installed === false
    && row.bvhStatus.scope === 'object-instance'
    && row.bvhStatus.acceleratedObjectCount >= 4
    && THREE.Mesh.prototype.raycast === prototypeRaycast;
  checks[backend + 'SolidAgrees'] = row.solidHit.visual?.id === 'solid'
    && row.solidHit.physics?.id === 'solid'
    && Math.abs(row.solidHit.visual.distance - row.solidHit.physics.distance) < 0.05;
  checks[backend + 'RingHoleDiffers'] = row.ringHole.visualHit === null
    && row.ringHole.physics?.id === 'ring'
    && Math.abs(row.ringHole.physics.distance - 4.5) < 0.05;
  checks[backend + 'GhostIsVisualOnly'] = row.visualOnlyGhost.visualHit?.id === 'ghost'
    && row.visualOnlyGhost.physics === null;
  checks[backend + 'PhysicsExclusionSkipsNear'] = row.exclusion.visualOrder[0] === 'solid'
    && row.exclusion.visualBehind?.id === 'solid-behind'
    && row.exclusion.physicsExcluded?.id === 'solid-behind'
    && Math.abs(row.exclusion.physicsExcluded.distance - 7.5) < 0.05;
  checks[backend + 'DistanceSemanticsMatchSegments'] = !row.distanceLimits.visualMaxDistance4.includes('solid')
    && row.distanceLimits.visualMaxDistance5.includes('solid')
    && row.distanceLimits.physicsTargetDistance4 === null
    && row.distanceLimits.physicsTargetDistance5?.id === 'solid';
}
const report = { experiment: 'raycast-semantics', checks, rows };
console.log(JSON.stringify(report, null, 2));
if (Object.values(checks).some((value) => value !== true)) process.exitCode = 1;
