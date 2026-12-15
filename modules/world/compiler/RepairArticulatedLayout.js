import { preflightWorldPosition } from './WorldComposer.js';
import { verifyArticulatedLayout } from './ArticulatedLayout.js';
import { evaluateWorldAcceptance } from '../verification/WorldAcceptance.js';

function movableBlocker(runtime, state, layout) {
  const blockers = layout.placements.flatMap(item =>
    (item.motionChecks || []).flatMap(check => check.blockers || []));
  const id = blockers[0]?.objectId;
  if (!id || blockers.some(hit => hit.kind !== 'object' || hit.objectId !== id)) return null;
  const placement = layout.placements.find(item => item.id === id);
  if (placement?.mode !== 'auto' || placement.coverage !== 'full-root' || !runtime.store.has(id)) return null;
  const record = runtime.store.get(id);
  const { manifest } = record;
  if (manifest.physics?.body !== 'fixed' || manifest.type === 'agent' ||
      !runtime.interactions.supports(record, 'move') || runtime.interactions.isHeld(id)) return null;
  const spatial = state.artifacts.worldIR.spatial;
  if (spatial?.constraints?.length || spatial?.relations?.some(edge => edge.subject === id || edge.object === id)) return null;
  const edges = [...runtime.sceneGraph.list({ object:id }), ...runtime.sceneGraph.list({ subject:id })];
  if (edges.some(edge => ['ON', 'INSIDE'].includes(edge.predicate))) return null;
  return record;
}

function hasFloor(runtime, id, [x, , z]) {
  const y = runtime.environment.layout.groundY;
  const bounds = runtime.spatial.getBounds(id);
  if (Math.abs(bounds.min[1] - y) > .03) return false;
  const origin = runtime.store.get(id).object.position;
  const points = [[x, z]];
  for (const edgeX of [bounds.min[0], bounds.max[0]]) {
    for (const edgeZ of [bounds.min[2], bounds.max[2]]) {
      points.push([x + edgeX - origin.x, z + edgeZ - origin.z]);
    }
  }
  return points.every(([px, pz]) => {
    const hit = runtime.physics.raycast([px, y + .1, pz], [px, y - .1, pz], { excludeId:id });
    return hit?.environment && Math.abs(hit.point[1] - y) <= .02;
  });
}

function move(runtime, id, position) {
  runtime.interactions.move(id, position, { silent:true });
  runtime.navigation.invalidate('articulated-layout-repair');
  runtime.sceneGraph.changed();
  runtime.sceneGraph.update();
}

export async function repairArticulatedLayout(runtime, state, original, reports) {
  const layout = state.reports.layoutAdmission;
  const record = movableBlocker(runtime, state, layout);
  if (!record || !runtime.physics.raycast || !runtime.navigation?.findPath) return null;
  const { id, manifest, object } = record;
  const asset = state.artifacts.assets.find(item => item.id === id);
  if (!asset) return null;
  const from = object.position.toArray();
  const agents = runtime.store.list().filter(([, entry]) => entry.manifest.type === 'agent');
  const doors = layout.placements.filter(item => item.motionChecks?.some(check => check.blockers?.length));
  if (!agents.length || !hasFloor(runtime, id, from)) return null;
  const occupied = runtime.store.list().filter(([other]) => other !== id)
    .map(([, entry]) => ({ manifest:entry.manifest, position:entry.object.position.toArray() }));
  const worldRevisionId = state.artifacts.worldIR.revision?.id;
  const result = { id, from, doors:doors.map(door => door.id), attempts:0, status:'exhausted' };
  layout.motionRepair = result;
  for (const distance of [.5, 1, 1.5, 2]) {
    for (const [dx, dz] of [[1,0], [-1,0], [0,1], [0,-1]]) {
      const to = [from[0] + dx * distance, from[1], from[2] + dz * distance];
      result.attempts++;
      const candidate = preflightWorldPosition(manifest, to, {
        layout:runtime.environment.layout, occupied,
        poseClear:(asset, position) => runtime.physics.checkManifestPose(asset, position, {
          excludeIds:[id], quaternion:object.quaternion.toArray()
        })
      });
      if (!candidate.clear || !hasFloor(runtime, id, to)) continue;
      let accepted = false;
      try {
        move(runtime, id, to);
        // Recheck every joint, including doors that were clear before the move.
        const trial = structuredClone(original);
        verifyArticulatedLayout(runtime, trial, reports);
        if (trial.status !== 'ready') continue;
        const validation = runtime.validator.run({ worldRevisionId });
        if (validation.counts.hard || validation.counts.advisory) continue;
        const graph = state.artifacts.compilation.acceptanceGraph;
        if (graph && evaluateWorldAcceptance(runtime, graph, { worldRevisionId, validationEvidence:validation }).status !== 'world-accepted') continue;
        let reachable = true;
        for (const [, agent] of agents) {
          if (!reachable) break;
          for (const door of doors) {
            const route = await runtime.navigation.findPath(agent.object.position.toArray(), runtime.physics.getPosition(door.id));
            if (!route.reachable) {
              reachable = false;
              break;
            }
          }
        }
        if (!reachable) continue;
        trial.placements.find(item => item.id === id).position = to;
        asset.position = [...to];
        trial.motionRepair = { ...result, status:'applied', to };
        state.reports.layoutAdmission = trial;
        accepted = true;
        return validation;
      } finally {
        if (!accepted) move(runtime, id, from);
      }
    }
  }
  return null;
}
