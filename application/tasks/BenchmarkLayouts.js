const freezeLayout = (layout) => Object.freeze({
  ...layout,
  refs: Object.freeze({ ...layout.refs }),
  poses: Object.freeze(Object.fromEntries(Object.entries(layout.poses).map(([key, value]) => [key, Object.freeze([...value])]))),
  occluders: Object.freeze((layout.occluders || []).map(item => Object.freeze({ ...item, position: Object.freeze([...item.position]) })))
});

export const BENCHMARK_LAYOUTS = Object.freeze({
  a: freezeLayout({
    id: 'a',
    description: 'standard woodland workshop layout',
    refs: { actorId: 'agent_01', cabinetId: 'cabinet_01', cupId: 'cup_01', tableId: 'table_01' },
    poses: { actor: [2, 0, 2], cabinet: [-3, 0, -5], table: [2.5, 0, -3] },
    occluders: []
  }),
  b: freezeLayout({
    id: 'b',
    description: 'second layout: shifted IDs, longer route and table occlusion',
    refs: { actorId: 'worker_b', cabinetId: 'storage_b', cupId: 'mug_b', tableId: 'bench_b' },
    poses: { actor: [-4, 0, -0.5], cabinet: [4.5, 0, -6.2], table: [0, 0, -3] },
    occluders: []
  })
});

const aliases = { a: 'a', first: 'a', standard: 'a', default: 'a', '1': 'a', b: 'b', second: 'b', '2': 'b' };

export function getBenchmarkLayout(layout = 'a') {
  if (layout && typeof layout === 'object' && layout.id) return getBenchmarkLayout(layout.id);
  const key = aliases[String(layout ?? 'a').toLowerCase()] || String(layout).toLowerCase();
  const resolved = BENCHMARK_LAYOUTS[key];
  if (!resolved) {
    const error = new Error('BENCHMARK_LAYOUT_UNKNOWN');
    error.code = 'BENCHMARK_LAYOUT_UNKNOWN';
    throw error;
  }
  return resolved;
}
