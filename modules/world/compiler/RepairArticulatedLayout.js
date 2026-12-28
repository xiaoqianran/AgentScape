import { preflightWorldPosition } from './WorldComposer.js';
import { verifyArticulatedLayout } from './ArticulatedLayout.js';
import { evaluateWorldAcceptance } from '../verification/WorldAcceptance.js';
import {physicsManifestForUniformScale} from '../runtime/ObjectTransform.js';

const collisionManifest=record=>record.physicsScale===undefined||record.physicsScale===1?record.manifest:physicsManifestForUniformScale(record.manifest,record.physicsScale);

function movableBlocker(runtime, state, layout, id) {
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

// At most 16^3 combinations. Generate in ascending total travel, without
// allocating the Cartesian product or modifying the scene during planning.
function* combinations(groups, budget, index = 0, chosen = []) {
  if (index === groups.length) {
    if (budget === 0) yield [...chosen];
    return;
  }
  for (const candidate of groups[index]) {
    if (candidate.distance > budget) break;
    chosen.push(candidate);
    yield* combinations(groups, budget - candidate.distance, index + 1, chosen);
    chosen.pop();
  }
}

function positions(runtime, record, occupied, ids) {
  const {id,object}=record;
  const manifest=collisionManifest(record),quaternion=object.quaternion.toArray();
  const from = object.position.toArray();
  const candidates = [];
  for (const distance of [.5, 1, 1.5, 2]) {
    for (const [dx, dz] of [[1,0], [-1,0], [0,1], [0,-1]]) {
      const to = [from[0] + dx * distance, from[1], from[2] + dz * distance];
      const candidate = preflightWorldPosition(manifest, to, {
        layout:runtime.environment.layout, occupied,quaternion,
        poseClear:(asset, position) => runtime.physics.checkManifestPose(asset, position, {
          excludeIds:ids, quaternion:object.quaternion.toArray()
        })
      });
      if (candidate.clear && hasFloor(runtime, id, to)) {
        candidates.push({ id, from, to, distance, radius:candidate.circle.radius });
      }
    }
  }
  return candidates;
}

async function routesClear(runtime, agents, doors) {
  for (const [, agent] of agents) {
    for (const door of doors) {
      const route = await runtime.navigation.findPath(agent.object.position.toArray(), runtime.physics.getPosition(door.id));
      if (!route.reachable) return false;
    }
  }
  return true;
}

export async function repairArticulatedLayout(runtime, state, original, reports) {
  const layout = state.reports.layoutAdmission;
  const hits = layout.placements.flatMap(item =>
    (item.motionChecks || []).flatMap(check => check.blockers || []));
  if (!hits.length || hits.some(hit => hit.kind !== 'object' || !hit.objectId)) return null;
  const ids = [...new Set(hits.map(hit => hit.objectId))].sort();
  if (ids.length > 3 || !runtime.physics.raycast || !runtime.navigation?.findPath) return null;
  const records = ids.map(id => movableBlocker(runtime, state, layout, id));
  const assets = ids.map(id => state.artifacts.assets.find(item => item.id === id));
  if (assets.includes(undefined) || records.some(record => !record || !hasFloor(runtime, record.id, record.object.position.toArray()))) return null;
  const agents = runtime.store.list().filter(([, entry]) => entry.manifest.type === 'agent');
  if (!agents.length) return null;
  const doors = layout.placements.filter(item => item.motionChecks?.some(check => check.blockers?.length));
  const occupied = runtime.store.list().filter(([id]) => !ids.includes(id))
    .map(([, entry]) => ({manifest:collisionManifest(entry),position:entry.object.position.toArray(),quaternion:entry.object.quaternion.toArray()}));
  const groups = records.map(record => positions(runtime, record, occupied, ids));
  const worldRevisionId = state.artifacts.worldIR.revision?.id;
  const result = { doors:doors.map(door => door.id), attempts:0, status:'exhausted',
    moves:records.map(record => ({ id:record.id, from:record.object.position.toArray() })) };
  if (ids.length === 1) Object.assign(result, result.moves[0]);
  layout.motionRepair = result;
  for (let budget = .5 * ids.length; budget <= 2 * ids.length; budget += .5) {
    for (const moves of combinations(groups, budget)) {
      if (moves.some((a, index) => moves.slice(0, index).some(b =>
        Math.hypot(a.to[0] - b.to[0], a.to[2] - b.to[2]) < a.radius + b.radius + .35 - 1e-9))) continue;
      if (result.attempts >= 128) {
        result.status = 'budget-exceeded';
        return null;
      }
      result.attempts++;
      const moved = [];
      let accepted = false;
      try {
        for (const candidate of moves) {
          moved.push(candidate);
          move(runtime, candidate.id, candidate.to);
        }
        // Recheck every joint, including doors that were clear before the move.
        const trial = structuredClone(original);
        verifyArticulatedLayout(runtime, trial, reports);
        if (trial.status !== 'ready') continue;
        const validation = runtime.validator.run({ worldRevisionId });
        if (validation.counts.hard || validation.counts.advisory) continue;
        const graph = state.artifacts.compilation.acceptanceGraph;
        if (graph && evaluateWorldAcceptance(runtime, graph, { worldRevisionId, validationEvidence:validation }).status !== 'world-accepted') continue;
        if (!await routesClear(runtime, agents, doors)) continue;
        trial.motionRepair = { ...result, status:'applied', totalDistance:budget,
          moves:moves.map(({ id, from, to }) => ({ id, from, to })) };
        if (ids.length === 1) trial.motionRepair.to = moves[0].to;
        moves.forEach(({ id, to }, index) => {
          trial.placements.find(item => item.id === id).position = [...to];
          assets[index].position = [...to];
        });
        state.reports.layoutAdmission = trial;
        accepted = true;
        return validation;
      } finally {
        if (!accepted) {
          for (const candidate of moved.reverse()) move(runtime, candidate.id, candidate.from);
        }
      }
    }
  }
  return null;
}
