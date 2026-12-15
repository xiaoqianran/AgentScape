// Three.Vector3 mutates in place, including during physics writeback. Coalesce
// all component writes until the next query. Restore descriptors on removal.
export class PartitionTracker {
  constructor(store, partition) {
    this.partition = partition;
    this.positions = new Map();
    this.dirty = new Set();
    this.poll = new Set();
    this.detach = store.observe((id, record) => this.track(id, record));
    for (const [id, record] of store.entries()) this.track(id, record);
  }

  track(id, record) {
    this.positions.get(id)?.restore();
    this.positions.delete(id);
    this.dirty.delete(id);
    this.poll.delete(id);
    this.partition.remove(id);
    const p = record?.object?.position;
    if (!p) return;
    const axes = ['x', 'y', 'z'];
    const descriptors = Object.getOwnPropertyDescriptors(p);
    const observed = axes.every(k => descriptors[k]?.configurable && descriptors[k].writable);
    if (observed) {
      for (const k of axes) {
        let value = p[k];
        Object.defineProperty(p, k, {
          configurable: true, enumerable: descriptors[k].enumerable,
          get: () => value,
          set: next => {
            if (next !== value) this.dirty.add(id);
            value = next;
          },
        });
      }
    } else this.poll.add(id);
    this.positions.set(id, { p, restore() {
      if (observed) for (const k of axes) {
        if (Object.getOwnPropertyDescriptor(p, k)?.configurable)
          Object.defineProperty(p, k, { ...descriptors[k], value: p[k] });
      }
    } });
    this.dirty.add(id);
  }

  flush() {
    for (const id of this.poll) this.dirty.add(id);
    for (const id of this.dirty) {
      const { p } = this.positions.get(id);
      this.partition.upsert(id, [p.x, p.y, p.z]);
    }
    this.dirty.clear();
    return this.positions.values().next().value?.p;
  }

  dispose() {
    this.detach();
    for (const id of this.positions.keys()) this.track(id);
  }
}

// Center first so a constrained stream prioritizes the focus cell.
export function neighborhood(p, size) {
  if (!p) return [];
  const x = Math.floor(p.x / size), z = Math.floor(p.z / size);
  if (![x, z].every(Number.isSafeInteger)) return [];
  const keys = [];
  for (const [dx, dz] of [[0,0],[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]]) {
    if (Number.isSafeInteger(x + dx) && Number.isSafeInteger(z + dz))
      keys.push(`${x + dx},${z + dz}`);
  }
  return keys;
}
