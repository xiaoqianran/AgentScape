import { describe, it, expect } from 'vitest';
import { WorldPartition } from '../../modules/world/runtime/spatial/WorldPartition.js';

describe('world partition', () => {
  it('queries by radius across cells and tracks movement between cells', () => {
    const partition = new WorldPartition({ cellSize: 10 });
    partition.upsert('a', [1, 0, 1]);
    partition.upsert('b', [25, 0, 0]);
    partition.upsert('c', [-3, 0, 4]);
    expect(partition.queryRadius([0, 0, 0], 6)).toEqual(['a', 'c']);
    partition.upsert('b', [2, 0, 2]);
    expect(partition.queryRadius([0, 0, 0], 6)).toEqual(['a', 'b', 'c']);
    partition.remove('a');
    expect(partition.queryRadius([0, 0, 0], 6)).toEqual(['b', 'c']);
    expect(partition.size).toBe(2);
  });

  it('reports wake/sleep diffs as the focus moves', () => {
    const partition = new WorldPartition({ cellSize: 10 });
    partition.upsert('near', [0, 0, 0]);
    partition.upsert('far', [100, 0, 0]);
    expect(partition.updateActivation([0, 0, 0], 20))
      .toEqual({ active: ['near'], wake: ['near'], sleep: [] });
    expect(partition.updateActivation([100, 0, 0], 20))
      .toEqual({ active: ['far'], wake: ['far'], sleep: ['near'] });
    expect(partition.updateActivation([100, 0, 0], 20).wake).toEqual([]);
  });
});
