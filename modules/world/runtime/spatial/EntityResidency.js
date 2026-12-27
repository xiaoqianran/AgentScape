// Costs are host estimates of the extra resident bytes of explicitly
// streamable props. Keep logical records, transforms and saved state in store.
export class EntityResidency {
  constructor({ costs, maxBytes }) {
    if (!(costs instanceof Map) || !Number.isSafeInteger(maxBytes) || maxBytes < 0 ||
        [...costs.values()].some(bytes => !Number.isSafeInteger(bytes) || bytes < 1))
      throw new TypeError('Invalid entity residency budget');
    this.costs = new Map(costs);
    this.maxBytes = maxBytes;
    this.frame = 0;
    this.retry = new Map();
    this.usedBytes = 0;
  }

  update(world, active, focus) {
    if (this.closed) return;
    if (world.mutationOwner || !active || !focus) {
      this.controller?.abort();
      return;
    }
    this.frame++;
    let pinned = 0, used = 0;
    const candidates = [], resident = [];
    for (const [id, bytes] of this.costs) {
      if (!world.store.has(id)) continue;
      const record = world.store.get(id);
      const { manifest, object } = record;
      const position=world.partitionTracker?.position(id) ?? object?.position;
      if (!position) continue;
      if (manifest.type === 'agent' || (manifest.capabilityLevel !== 'visual' &&
          manifest.physics?.body !== 'fixed')) continue;
      const loaded = record.active !== false;
      if (loaded) used += bytes;
      if (world.agents.reservations.has(id) || record.state?.heldBy || world.interactions?.isHeld?.(id) ||
          world.audio?.emitters?.has(id) || world.timeline?.keyframes?.tracks.some(t => t.targetId === id) ||
          position === focus || (this.retry.get(id) ?? 0) > this.frame) {
        if (loaded) pinned += bytes;
        continue;
      }
      if (loaded) resident.push(id);
      if (active.has(id)) candidates.push({ id, bytes, loaded,
        distance: Math.hypot(position.x-focus.x, position.z-focus.z) });
    }
    this.usedBytes = used;
    let remaining = this.maxBytes - pinned;
    const desired = new Set();
    let load;
    for (const item of candidates.sort((a,b) => a.distance-b.distance || a.id.localeCompare(b.id))) {
      if (item.bytes > remaining) continue;
      remaining -= item.bytes;
      desired.add(item.id);
      if (!item.loaded) load ??= item.id;
    }
    if (this.pending) {
      if (this.loading && (!desired.has(this.loading) || used + this.costs.get(this.loading) > this.maxBytes))
        this.controller.abort();
      return;
    }
    // Evict before admission. At most one transition starts per fixed step.
    const evict = resident.find(id => !desired.has(id));
    const id = evict ?? load;
    if (id == null) return;
    const activate = evict == null;
    this.loading = activate ? id : null;
    const controller = this.controller = new AbortController();
    this.pending = world.setObjectActive(id, activate, { signal: controller.signal, streaming: true })
      .then(() => {
        this.usedBytes += (activate ? 1 : -1) * this.costs.get(id);
        this.retry.delete(id);
      }).catch(error => {
        if (controller.signal.aborted || this.closed) return;
        this.retry.set(id, this.frame + 60);
        world.events.emit('partition.error', { id, code: error.code ?? 'RESIDENCY_FAILED' }, { isolateListeners:true });
      }).finally(() => { this.pending = null; this.loading = null; });
  }

  dispose() {
    this.closed = true;
    this.controller?.abort();
  }
}
