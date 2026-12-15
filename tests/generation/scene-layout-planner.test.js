import { describe, it, expect } from 'vitest';
import { planSceneLayout } from '../../application/generation/SceneLayoutPlanner.js';

describe('scene layout planner', () => {
  it('places floor and surface items legally and deterministically', () => {
    const input = {
      items: [
        { id: 'chair_1', radius: 0.35 }, { id: 'chair_2', radius: 0.35 },
        { id: 'cup_1', radius: 0.08, supportId: 'table_top' },
        { id: 'cup_2', radius: 0.08, supportId: 'table_top' },
        { id: 'ghost', radius: 0.1, supportId: 'missing' }
      ],
      bounds: { minX: -4, maxX: 4, minZ: -4, maxZ: 4 },
      surfaces: { table_top: { y: 0.95, bounds: { minX: 1.8, maxX: 3.2, minZ: -3.4, maxZ: -2.6 } } },
      seed: 42
    };
    const a = planSceneLayout(input), b = planSceneLayout(input);
    expect(a).toEqual(b);
    const cups = a.placements.filter(p => p.supportId === 'table_top');
    expect(cups).toHaveLength(2);
    for (const cup of cups) {
      expect(cup.position[1]).toBe(0.95);
      expect(cup.position[0]).toBeGreaterThanOrEqual(1.8);
      expect(cup.position[0]).toBeLessThanOrEqual(3.2);
    }
    expect(a.unplaced).toEqual([{ id: 'ghost', reason: 'unknown-support' }]);
  });
});
