// One stream owns one world's presentation chunks. Call update once per frame,
// with the desired keys in priority order. Shared assets belong to the caller.
export class VisualChunkStream {
  constructor({ parent, load, release, concurrency = 2, onError }) {
    if (!Number.isInteger(concurrency) || concurrency < 1) throw new RangeError('Invalid chunk concurrency');
    this.parent = parent;
    this.load = load;
    this.release = release;
    this.onError = onError;
    this.concurrency = concurrency;
    this.pending = new Map();
    this.resident = new Map();
    this.failed = new Set();
    this.closed = false;
  }

  update(keys, retainKeys = []) {
    if (this.closed) return;
    const desired = new Set(keys);
    const retained = new Set([...desired, ...retainKeys]);
    for (const [key, controller] of this.pending) {
      if (!retained.has(key)) controller.abort();
    }
    for (const [key, chunk] of this.resident) {
      if (!retained.has(key)) {
        this.resident.delete(key);
        chunk.removeFromParent();
        this.release(chunk);
      }
    }
    for (const key of this.failed) if (!retained.has(key)) this.failed.delete(key);
    for (const key of desired) {
      if (this.pending.size >= this.concurrency) break;
      if (this.resident.has(key) || this.pending.has(key) || this.failed.has(key)) continue;
      const controller = new AbortController();
      this.pending.set(key, controller);
      void this.loadOne(key, controller);
    }
  }

  async loadOne(key, controller) {
    let chunk;
    try {
      chunk = await this.load(key, controller.signal);
      if (controller.signal.aborted) return;
      this.parent.add(chunk);
      this.resident.set(key, chunk);
      chunk = null;
    } catch (error) {
      if (!controller.signal.aborted) {
        this.failed.add(key);
        this.onError?.(key, error);
      }
    } finally {
      this.pending.delete(key);
      if (chunk) {
        chunk.removeFromParent();
        this.release(chunk);
      }
    }
  }

  dispose() {
    if (this.closed) return;
    this.update([]);
    this.closed = true;
  }
}
