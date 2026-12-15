import { describe, it, expect } from 'vitest';
import { fitObb } from '../../modules/asset/model/ObbFit.js';

describe('OBB fit', () => {
  it('fits a rotated thin box much tighter than its AABB', () => {
    const angle = Math.PI / 4, cos = Math.cos(angle), sin = Math.sin(angle);
    const points = [];
    for (const x of [-1, 1]) for (const y of [-0.05, 0.05]) for (const z of [-0.2, 0.2])
      points.push([x * cos - y * sin, x * sin + y * cos, z]);
    const obb = fitObb(points);
    expect(obb.volumeRatio).toBeLessThan(0.35);
    const extents = [...obb.halfExtents].sort((a, b) => b - a);
    expect(extents[0]).toBeCloseTo(1, 2);
    expect(extents[2]).toBeCloseTo(0.05, 2);
    // Axes orthonormal.
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    expect(Math.abs(dot(obb.axes[0], obb.axes[1]))).toBeLessThan(1e-6);
    expect(Math.hypot(...obb.axes[0])).toBeCloseTo(1, 6);
  });

  it('axis-aligned box matches AABB volume', () => {
    const points = [];
    for (const x of [0, 2]) for (const y of [0, 1]) for (const z of [0, 1]) points.push([x, y, z]);
    const obb = fitObb(points);
    expect(obb.volumeRatio).toBeCloseTo(1, 3);
    obb.center.forEach((v, i) => expect(v).toBeCloseTo([1, 0.5, 0.5][i], 6));
    expect(() => fitObb([[0, 0, 0]])).toThrow('at least 4');
  });
});
