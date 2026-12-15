import { placeWithConstraints } from '../../modules/generation/pcg/ConstraintPlacer.js';

// Scene layout planner: turns generation intent (items, optional support
// surfaces) into legal placements. Items naming a support surface are placed
// within that surface's bounds at its height; the rest go on the floor bounds.
// Legality (spacing/keep-clear/reachability) is guaranteed by the solver;
// anything that cannot be placed legally is reported, never forced.
export function planSceneLayout({ items, bounds, surfaces = {}, seed = 0,
  minGap = 0.2, keepClear = [], reachable = null } = {}) {
  if (!Array.isArray(items)) throw new TypeError('items must be an array');
  const floorItems = [];
  const bySurface = new Map();
  const unplaced = [];
  for (const item of items) {
    if (item.supportId) {
      if (!surfaces[item.supportId]) { unplaced.push({ id: item.id, reason: 'unknown-support' }); continue; }
      if (!bySurface.has(item.supportId)) bySurface.set(item.supportId, []);
      bySurface.get(item.supportId).push(item);
    } else floorItems.push(item);
  }
  const placements = [];
  const floor = placeWithConstraints(floorItems, bounds, { seed, minGap, keepClear, reachable });
  placements.push(...floor.placements.map(p => ({ ...p, supportId: null })));
  unplaced.push(...floor.unplaced);
  let surfaceIndex = 0;
  for (const [supportId, surfaceItems] of bySurface) {
    const surface = surfaces[supportId];
    const result = placeWithConstraints(
      surfaceItems.map(item => ({ ...item, y: surface.y })),
      surface.bounds,
      { seed: seed + (++surfaceIndex), minGap, reachable });
    placements.push(...result.placements.map(p => ({ ...p, supportId })));
    unplaced.push(...result.unplaced);
  }
  return { placements, unplaced };
}
