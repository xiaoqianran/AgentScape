// World partition: uniform spatial grid over entity positions with
// distance-based activation. Entities outside the active radius sleep
// (skip simulation/rendering work); crossing the boundary reports wake/sleep
// sets so the runtime can start/stop per-entity work exactly once.
export class WorldPartition {
  constructor({ cellSize = 16 } = {}) {
    if (!(cellSize > 0)) throw new TypeError('cellSize must be positive');
    this.cellSize = cellSize;
    this.cells = new Map();
    this.positions = new Map();
    this.active = new Set();
  }

  #key(x, z) { return Math.floor(x / this.cellSize) + ',' + Math.floor(z / this.cellSize); }

  upsert(id, position) {
    const [x, , z] = position;
    if (!Number.isFinite(x) || !Number.isFinite(z)) throw new TypeError('position must be finite');
    const previous = this.positions.get(id);
    if (previous) {
      const oldKey = this.#key(previous[0], previous[2]);
      if (oldKey !== this.#key(x, z)) {
        this.cells.get(oldKey)?.delete(id);
        if (!this.cells.get(oldKey)?.size) this.cells.delete(oldKey);
      }
    }
    const key = this.#key(x, z);
    if (!this.cells.has(key)) this.cells.set(key, new Set());
    this.cells.get(key).add(id);
    this.positions.set(id, [...position]);
  }

  remove(id) {
    const previous = this.positions.get(id);
    if (!previous) return false;
    const key = this.#key(previous[0], previous[2]);
    this.cells.get(key)?.delete(id);
    if (!this.cells.get(key)?.size) this.cells.delete(key);
    this.positions.delete(id);
    this.active.delete(id);
    return true;
  }

  queryRadius(center, radius) {
    const found = [];
    const minCellX = Math.floor((center[0] - radius) / this.cellSize);
    const maxCellX = Math.floor((center[0] + radius) / this.cellSize);
    const minCellZ = Math.floor((center[2] - radius) / this.cellSize);
    const maxCellZ = Math.floor((center[2] + radius) / this.cellSize);
    // Unsafe cell indices can stop advancing at index + 1. A sparse query
    // should also never visit more empty cells than there are entities.
    const cellCount = (maxCellX - minCellX + 1) * (maxCellZ - minCellZ + 1);
    const inRange = p => Math.hypot(p[0] - center[0], p[2] - center[2]) <= radius;
    if (cellCount > this.size || ![minCellX, maxCellX, minCellZ, maxCellZ].every(Number.isSafeInteger)) {
      for (const [id, position] of this.positions) {
        if (inRange(position)) found.push(id);
      }
      return found.sort();
    }
    for (let cx = minCellX; cx <= maxCellX; cx++)
      for (let cz = minCellZ; cz <= maxCellZ; cz++) {
        const cell = this.cells.get(cx + ',' + cz);
        if (!cell) continue;
        for (const id of cell) {
          const p = this.positions.get(id);
          if (inRange(p)) found.push(id);
        }
      }
    return found.sort();
  }

  /** Recompute the active set around a focus point; returns wake/sleep diffs. */
  updateActivation(center, radius) {
    const next = new Set(this.queryRadius(center, radius));
    const wake = [...next].filter(id => !this.active.has(id)).sort();
    const sleep = [...this.active].filter(id => !next.has(id)).sort();
    this.active = next;
    return { active: [...next].sort(), wake, sleep };
  }

  get size() { return this.positions.size; }
  get cellCount() { return this.cells.size; }
}
