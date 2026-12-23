// Constraint-based PCG placement: LLM gives intent (what, how many, where
// roughly), this solver guarantees legality at generation time — spacing,
// keep-clear zones, bounds and optional reachability — deterministically
// from a seed, so layouts are reproducible and replayable.
export function seededRng(seed = 0) {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const finite = v => Number.isFinite(v);

/**
 * items: [{id, radius, y?}] placed on the XZ plane inside bounds
 * {minX,maxX,minZ,maxZ}. Options: seed, minGap, keepClear [{x,z,radius}],
 * attempts per item, reachable(x,z,item)->bool (e.g. navmesh query).
 * Returns {placements:[{id,position:[x,y,z]}], unplaced:[{id,reason}]}.
 */
export function placeWithConstraints(items, bounds, {
  seed = 0, minGap = 0.2, keepClear = [], attempts = 200, reachable = null
} = {}) {
  if (!Array.isArray(items)) throw new TypeError('items must be an array');
  if (!bounds || ![bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ].every(finite)
    || bounds.minX >= bounds.maxX || bounds.minZ >= bounds.maxZ)
    throw new TypeError('bounds must be a valid rectangle');
  const rng = seededRng(seed);
  const placed = [];
  const unplaced = [];
  // Largest first: big items get first pick, small ones fill gaps.
  const order = [...items].sort((a, b) => (b.radius || 0) - (a.radius || 0));
  for (const item of order) {
    const radius = item.radius || 0;
    if (!finite(radius) || radius < 0) { unplaced.push({ id: item.id, reason: 'invalid-radius' }); continue; }
    if (radius * 2 > Math.min(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ)) { unplaced.push({ id: item.id, reason: 'no-legal-spot' }); continue; }
    let spot = null;
    for (let attempt = 0; attempt < attempts && !spot; attempt++) {
      const x = bounds.minX + radius + rng() * (bounds.maxX - bounds.minX - radius * 2);
      const z = bounds.minZ + radius + rng() * (bounds.maxZ - bounds.minZ - radius * 2);
      if (!finite(x) || !finite(z)) break;
      const clash = placed.some(p => Math.hypot(p.position[0] - x, p.position[2] - z)
        < p.radius + radius + minGap);
      if (clash) continue;
      if (keepClear.some(zone => Math.hypot(zone.x - x, zone.z - z) < zone.radius + radius)) continue;
      if (reachable && !reachable(x, z, item)) continue;
      spot = { id: item.id, radius, position: [x, item.y || 0, z] };
    }
    if (spot) placed.push(spot);
    else unplaced.push({ id: item.id, reason: 'no-legal-spot' });
  }
  return {
    placements: placed.map(({ id, position }) => ({ id, position })),
    unplaced
  };
}
