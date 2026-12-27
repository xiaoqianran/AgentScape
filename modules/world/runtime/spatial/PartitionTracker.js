// Three.Vector3 mutates in place, including during physics writeback. Coalesce
// all component writes until the next query. Restore descriptors on removal.
export class PartitionTracker {
  constructor(store, partition) {
    this.partition = partition;
    this.positions = new Map();
    this.dirty = new Set();
    this.poll = new Set();
    this.detach = store.observe((id, record) => this.track(id, record));
    this.detachChanges = store.observeChanges?.(id=>{
      if(this.positions.has(id))this.dirty.add(id);
    });
    for (const [id, record] of store.entries()) this.track(id, record);
  }

  track(id, record) {
    this.positions.get(id)?.restore();
    this.positions.delete(id);
    this.dirty.delete(id);
    this.poll.delete(id);
    this.partition.remove(id);
    if (record?.transform) {
      // Stable position view for the streaming/residency focus identity check.
      const p={get x(){return record.transform.position[0]},get y(){return record.transform.position[1]},get z(){return record.transform.position[2]}};
      this.positions.set(id,{p,restore(){}});
      this.dirty.add(id);
      return;
    }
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

  position(id) { return this.positions.get(id)?.p; }

  flush() {
    for (const id of this.poll) this.dirty.add(id);
    for (const id of this.dirty) {
      const { p } = this.positions.get(id);
      this.partition.upsert(id, [p.x, p.y, p.z]);
    }
    this.dirty.clear();
    return this.positions.values().next().value?.p;
  }

  streamKeys(p, radius) {
    const size = this.partition.cellSize;
    const x = Math.floor(p?.x / size), z = Math.floor(p?.z / size);
    const cached = this.window;
    if (cached && cached.x === x && cached.z === z && cached.radius === radius && cached.size === size)
      return cached.keys;
    const keys = neighborhood(p, size, radius);
    this.window = { x, z, radius, size, keys };
    return keys;
  }

  dispose() {
    this.detach();
    this.detachChanges?.();
    for (const id of this.positions.keys()) this.track(id);
  }
}

// Keep a one-cell prefetch margin for small radii. Limit the request window
// even for extreme coordinates or radii. The stream owns the residency budget.
export function neighborhood(p, size, radius = size) {
  if (!p) return [];
  const x = Math.floor(p.x / size), z = Math.floor(p.z / size);
  if (![x, z].every(Number.isSafeInteger)) return [];
  const rings = Math.min(16, Math.max(1, Math.ceil(radius / size)));
  const cells = [];
  for (let dx = -rings; dx <= rings; dx++) {
    for (let dz = -rings; dz <= rings; dz++) {
      if (Number.isSafeInteger(x + dx) && Number.isSafeInteger(z + dz))
        cells.push({ key: `${x + dx},${z + dz}`, distance: dx * dx + dz * dz });
    }
  }
  return cells.sort((a, b) => a.distance - b.distance).map(cell => cell.key);
}
