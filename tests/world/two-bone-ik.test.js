import { describe, it, expect } from 'vitest';
import { solveTwoBoneIk } from '../../modules/world/runtime/animation/TwoBoneIk.js';

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe('two-bone IK', () => {
  it('solves elbow preserving segment lengths, bending toward the pole', () => {
    const root = [0, 1.4, 0], target = [0.3, 1.1, -0.2];
    const result = solveTwoBoneIk({ root, upperLength: 0.3, lowerLength: 0.28, target, pole: [0, -1, 0.5] });
    expect(result.reachable).toBe(true);
    expect(dist(root, result.joint)).toBeCloseTo(0.3, 6);
    expect(dist(result.joint, result.end)).toBeCloseTo(0.28, 6);
    expect(dist(result.end, target)).toBeLessThan(1e-6);
    expect(result.joint[1]).toBeLessThan(1.4); // elbow bends down toward pole
  });

  it('clamps unreachable targets to full extension and flags them', () => {
    const result = solveTwoBoneIk({ root: [0, 0, 0], upperLength: 0.3, lowerLength: 0.3, target: [2, 0, 0] });
    expect(result.reachable).toBe(false);
    expect(dist([0, 0, 0], result.end)).toBeCloseTo(0.6, 5);
    expect(() => solveTwoBoneIk({ root: [0, 0, 0], upperLength: 0, lowerLength: 1, target: [1, 0, 0] }))
      .toThrow('segment lengths');
  });
});
