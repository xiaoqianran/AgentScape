import { describe, it, expect } from 'vitest';
import { placeWithConstraints } from '../../modules/generation/pcg/ConstraintPlacer.js';

const bounds = { minX: -5, maxX: 5, minZ: -5, maxZ: 5 };
const items = Array.from({ length: 12 }, (_, i) => ({ id: 'item_' + i, radius: 0.4 }));

describe('constraint placer', () => {
  it('is deterministic per seed and legal: spacing, bounds, keep-clear', () => {
    const keepClear = [{ x: 0, z: 0, radius: 1.5 }];
    const a = placeWithConstraints(items, bounds, { seed: 42, minGap: 0.3, keepClear });
    const b = placeWithConstraints(items, bounds, { seed: 42, minGap: 0.3, keepClear });
    expect(a).toEqual(b);
    expect(a.unplaced).toEqual([]);
    for (const p of a.placements) {
      expect(Math.abs(p.position[0])).toBeLessThanOrEqual(5);
      expect(Math.hypot(p.position[0], p.position[2])).toBeGreaterThanOrEqual(1.9);
      for (const q of a.placements) if (q !== p)
        expect(Math.hypot(p.position[0] - q.position[0], p.position[2] - q.position[2]))
          .toBeGreaterThanOrEqual(1.1 - 1e-9);
    }
    const other = placeWithConstraints(items, bounds, { seed: 7, minGap: 0.3, keepClear });
    expect(other.placements).not.toEqual(a.placements);
  });

  it('does not place an object larger than its bounds',()=>{
    expect(placeWithConstraints([{id:'huge',radius:2}],{minX:0,maxX:1,minZ:0,maxZ:1}))
      .toEqual({placements:[],unplaced:[{id:'huge',reason:'no-legal-spot'}]});
  });
  it('honours reachability and reports unplaced instead of violating constraints', () => {
    const reachable = (x) => x < 0;
    const result = placeWithConstraints(items, bounds, { seed: 1, reachable });
    expect(result.placements.every(p => p.position[0] < 0)).toBe(true);
    const crowded = placeWithConstraints(
      Array.from({ length: 50 }, (_, i) => ({ id: 'big_' + i, radius: 1 })),
      { minX: -2, maxX: 2, minZ: -2, maxZ: 2 }, { seed: 1, attempts: 50 });
    expect(crowded.unplaced.length).toBeGreaterThan(0);
    expect(crowded.unplaced[0].reason).toBe('no-legal-spot');
  });
});
