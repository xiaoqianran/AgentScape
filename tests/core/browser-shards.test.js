import { describe, expect, it } from 'vitest';
import { browserFiles, planBrowserShards } from '../../dev/browser-shards.mjs';
import { readFileSync } from 'node:fs';

describe('browser CI duration-balanced shards', () => {
  it('assigns every spec once and produces a deterministic longest-first plan', () => {
    const files = ['a', 'b', 'c', 'd', 'e', 'f'];
    const weights = { a: 90, b: 80, c: 40, d: 30, e: 20, f: 10 };
    const plan = planBrowserShards(files, weights, 3);
    expect(plan.flatMap(shard => shard.files).sort()).toEqual(files);
    expect(plan.map(shard => shard.estimatedMs)).toEqual([90, 90, 90]);
    expect(planBrowserShards([...files].reverse(), weights, 3)).toEqual(plan);
  });

  it('includes new specs with a positive historical median estimate', () => {
    const plan = planBrowserShards(['known-a', 'known-b', 'new'], { 'known-a': 20, 'known-b': 40, new: -1 }, 2);
    expect(plan.flatMap(shard => shard.files).sort()).toEqual(['known-a', 'known-b', 'new']);
    expect(plan.reduce((sum, shard) => sum + shard.estimatedMs, 0)).toBe(100);
    expect(plan.every(shard => shard.files.length > 0)).toBe(true);
  });

  it('rejects duplicate specs, invalid shard counts and empty shards', () => {
    expect(() => planBrowserShards(['a', 'a'], {}, 2)).toThrow();
    expect(() => planBrowserShards(['a'], {}, 2)).toThrow();
    expect(() => planBrowserShards(['a'], {}, 0)).toThrow();
    expect(() => planBrowserShards(['a', 'b'], {}, 1.5)).toThrow();
  });

  it('covers every discovered browser spec, including performance, in the six real CI shards', () => {
    const files = browserFiles();
    const weights = JSON.parse(readFileSync(new URL('../../dev/browser-timings.json', import.meta.url), 'utf8')).files;
    const plan = planBrowserShards(files, weights, 6);
    expect(plan.flatMap(shard => shard.files).sort()).toEqual(files);
    expect(plan.filter(shard => shard.files.includes('tests/browser/performance.spec.js'))).toHaveLength(1);
    expect(plan.every(shard => shard.files.length > 0)).toBe(true);
  });
});
