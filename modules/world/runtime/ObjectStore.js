import { Errors } from '../errors.js';

export class ObjectStore {
  constructor() { this.items = new Map(); }
  observe(listener) {
    (this.listeners ??= new Set()).add(listener);
    return () => this.listeners.delete(listener);
  }
  get size() { return this.items.size; }
  add(id, value) {
    if (this.items.has(id)) throw new Error(`Duplicate object id: ${id}`);
    this.items.set(id, value);
    this.listeners?.forEach(listener => listener(id, value));
    return value;
  }
  get(id) { const value = this.items.get(id); if (!value) throw Errors.objectNotFound(id); return value; }
  has(id) { return this.items.has(id); }
  delete(id) {
    if (!this.items.delete(id)) return false;
    this.listeners?.forEach(listener => listener(id));
    return true;
  }
  values() { return this.items.values(); }
  entries() { return this.items.entries(); }
  list() { return [...this.items.entries()]; }
  /** Bounded allocation; offset traversal is O(offset + limit). Live insertion order. */
  page({ offset = 0, limit = 100 } = {}) {
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
      throw new RangeError('Invalid object page');
    }
    const entries = [];
    let index = 0;
    for (const entry of this.items) {
      if (index++ < offset) continue;
      entries.push(entry);
      if (entries.length === limit) break;
    }
    return { entries, nextOffset: offset + entries.length < this.size ? offset + entries.length : null };
  }
  clear() {
    if (!this.listeners?.size) return this.items.clear();
    for (const id of this.items.keys()) this.delete(id);
  }
}
