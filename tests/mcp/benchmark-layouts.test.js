import { describe, it, expect } from 'vitest';
import { BENCHMARK_LAYOUTS, getBenchmarkLayout } from '../../application/tasks/BenchmarkLayouts.js';
import { criteria, criteriaForLayout } from '../../apps/mcp-server/HeadlessWorldHost.js';

describe('benchmark second layout', () => {
  it('defines distinct IDs and mapped acceptance criteria', () => {
    const a = getBenchmarkLayout('a');
    const b = getBenchmarkLayout('b');
    expect(a).toBe(BENCHMARK_LAYOUTS.a);
    expect(getBenchmarkLayout('2')).toBe(b);
    expect(getBenchmarkLayout('standard')).toBe(a);
    expect(new Set([...Object.values(a.refs), ...Object.values(b.refs)]).size).toBe(8);
    expect(b.poses.actor).not.toEqual(a.poses.actor);
    expect(b.poses.cabinet).not.toEqual(a.poses.cabinet);
    expect(b.poses.table).not.toEqual(a.poses.table);
    const endpointDistance = (pose, target) => Math.hypot(pose[0] - target[0], pose[2] - target[2]);
    expect(endpointDistance(b.poses.actor, b.poses.cabinet)).toBeGreaterThan(endpointDistance(a.poses.actor, a.poses.cabinet));
    const crossesTable = Array.from({ length: 101 }, (_, index) => index / 100).some(ratio => {
      const x = b.poses.actor[0] + (b.poses.cabinet[0] - b.poses.actor[0]) * ratio;
      const z = b.poses.actor[2] + (b.poses.cabinet[2] - b.poses.actor[2]) * ratio;
      return Math.abs(x - b.poses.table[0]) <= 1.2 && Math.abs(z - b.poses.table[2]) <= 0.625;
    });
    expect(crossesTable).toBe(true);
    const checks = criteriaForLayout(b);
    expect(checks.find(check => check.id === 'open').targetId).toBe(b.refs.cabinetId);
    expect(checks.find(check => check.id === 'pickup').targetId).toBe(b.refs.cupId);
    expect(checks.find(check => check.id === 'place').targetId).toBe(b.refs.tableId);
    expect(checks.find(check => check.id === 'support')).toMatchObject({ subject: b.refs.cupId, object: b.refs.tableId });
    expect(criteria).toEqual(criteriaForLayout('a'));
    expect(() => getBenchmarkLayout('missing')).toThrow('BENCHMARK_LAYOUT_UNKNOWN');
  });
});
