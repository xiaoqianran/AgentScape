import { describe, it, expect } from 'vitest';
import { WorldPartition } from '../../modules/world/runtime/spatial/WorldPartition.js';
import { WorldRuntime } from '../../modules/world/runtime/WorldRuntime.js';
import { ObjectStore } from '../../modules/world/runtime/ObjectStore.js';

describe('world partition', () => {
  it('falls back after focus deletion and removes stale entries even when the store empties', () => {
    const runtime = {
      store: new ObjectStore(),
      partition: new WorldPartition(),
      partitionFocusId: 'camera',
      partitionRadius: 5,
    };
    const active = () => WorldRuntime.prototype.activeEntityIds.call(runtime);
    const record = x => ({ object: { position: { x, y: 0, z: 0 } } });
    runtime.store.add('prop', record(100));
    runtime.store.add('agent_01', record(0));
    runtime.store.add('camera', record(100));
    expect(active()).toEqual(new Set(['prop', 'camera']));
    runtime.store.delete('camera');
    expect(active()).toEqual(new Set(['agent_01']));
    runtime.store.delete('agent_01');
    expect(active()).toEqual(new Set(['prop']));
    runtime.store.clear();
    expect(active()).toBeNull();
    expect(runtime.partition.size).toBe(0);
    expect(runtime.partition.cellCount).toBe(0);
  });

  it('activates distant entities without iterating unsafe indices or empty space', () => {
    const partition = new WorldPartition();
    partition.upsert('origin', [0, 0, 0]);
    partition.upsert('distant', [1e20, 0, 0]);
    partition.upsert('outside', [1e20, 0, 1e20]);
    expect(partition.updateActivation([1e20, 0, 0], 0))
      .toEqual({ active: ['distant'], wake: ['distant'], sleep: [] });
    expect(partition.updateActivation([0, 0, 0], 1e20))
      .toEqual({ active: ['distant', 'origin'], wake: ['origin'], sleep: [] });
    expect(partition.updateActivation([0, 0, 0], 0))
      .toEqual({ active: ['origin'], wake: [], sleep: ['distant'] });
  });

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
