import { readTransform } from './ObjectTransform.js';
import { Errors } from '../errors.js';

// Optional host handles are deliberately absent from serializable records.
const handles = new WeakMap();
const nativeHandle = {
  get() { return handles.get(this); },
  set(node) { handles.set(this,node); },
  configurable:true
};
export function bindNativeHandle(record,node) {
  handles.set(record,node);
  Object.defineProperty(record,'object',nativeHandle);
}

export class ObjectStore {
  constructor() { this.items = new Map(); }
  // Each consumer owns its dirty IDs. A slow secondary view cannot miss a change.
  attachView(plugin) {
    if (typeof plugin?.sync !== 'function' || typeof plugin.render !== 'function')
      throw new TypeError('A view requires sync and render');
    let pending = new Set(this.items.keys()), closed = false;
    const stop = this.observe(id => pending.add(id));
    const view = {
      invalidate: id => pending.add(id),
      render: frame => {
        if (closed) throw new Error('VIEW_DISPOSED');
        if (pending.size) {
          const batch = pending;
          pending = new Set();
          const upsert = [], removed = [];
          try {
            for (const id of batch) {
              const r = this.items.get(id);
              if (r) upsert.push({ id, assetId:r.assetId, active:r.active !== false,
                transform:readTransform(r), state:structuredClone(r.state ?? {}) });
              else removed.push(id);
            }
            plugin.sync({ upsert, removed });
          } catch (error) {
            for (const id of batch) pending.add(id);
            throw error;
          }
        }
        return plugin.render(frame);
      },
      dispose: () => {
        if (closed) return;
        closed = true; stop(); pending.clear(); this.views.delete(view);
        plugin.dispose?.();
      }
    };
    (this.views ??= new Set()).add(view);
    return view;
  }
  invalidate(id) {
    this.changes?.forEach(listener=>listener(id));
    if (this.views?.size) for (const view of this.views) view.invalidate(id);
  }
  observeChanges(listener) {
    (this.changes ??= new Set()).add(listener);
    return () => this.changes.delete(listener);
  }
  observe(listener) {
    (this.listeners ??= new Set()).add(listener);
    return () => this.listeners.delete(listener);
  }
  get size() { return this.items.size; }
  add(id, value) {
    if (this.items.has(id)) throw new Error(`Duplicate object id: ${id}`);
    if (value.transform) Object.defineProperty(value, 'markVisualChange', {
      configurable:true, value:() => this.invalidate(id)
    });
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
