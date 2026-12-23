import { EventBus } from '../../../foundation/EventBus.js';

const VALID_PHASES = Object.freeze([
  'created',
  'validated',
  'visual-mounted',
  'semantic-registered',
  'physics-registered',
  'spatial-registered',
  'audio-registered',
  'active',
  'inactive',
  'removing',
  'removed',
]);

const recordsOnly=Symbol('entityRecords');
const clone = value => value == null ? value : structuredClone(value);

const normalizeCapabilities = capabilities => [...new Set(
  (Array.isArray(capabilities) ? capabilities : [capabilities])
    .filter(value => typeof value === 'string' && value.trim())
    .map(value => value.trim()),
)];

/**
 * Stable runtime identity for visual objects and their optional capabilities.
 * The registry does not own rendering, physics, audio, or host resources. It
 * records the shared identity and lifecycle so those systems can coordinate on
 * the same entity without requiring a general-purpose ECS.
 */
export class EntityCapabilityRegistry {
  constructor({ events = new EventBus() } = {}) {
    this.events = events;
    this.items = new Map();
    this.bindings = new WeakMap();
  }

  register({
    id,
    object = null,
    source = 'runtime',
    assetId = null,
    manifest = null,
    state = {},
    capabilities = [],
    phase = 'created',
    transformAuthority = 'static',
    metadata = {},
  } = {}) {
    if (typeof id !== 'string' || !id.trim()) throw new TypeError('Entity id must be a non-empty string');
    if (!VALID_PHASES.includes(phase)) throw new TypeError(`Unknown entity lifecycle phase: ${phase}`);
    if (this.items.has(id)) {
      const error = new Error(`Duplicate entity id: ${id}`);
      error.code = 'ENTITY_ID_CONFLICT';
      throw error;
    }
    this.checkBinding(id,object);
    const entity = {
      id,
      object,
      source,
      assetId,
      manifest: clone(manifest),
      state,
      capabilities: normalizeCapabilities(capabilities),
      phase,
      transformAuthority,
      metadata: clone(metadata) || {},
    };
    this.items.set(id, entity);
    if (object) this.bindings.set(object,id);
    this.events.emit('entity.registered', this.describe(id), {isolateListeners:true});
    return entity;
  }

  get(id) { return this.items.get(id) || null; }
  has(id) { return this.items.has(id); }
  list({ capability = null, source = null, phase = null } = {}, view) {
    const matches=[...this.items.values()]
      .filter(entity=>(!capability||entity.capabilities.includes(capability))&&(!source||entity.source===source)&&(!phase||entity.phase===phase));
    return view===recordsOnly?matches:matches.map(entity=>this.describe(entity.id));
  }

  checkBinding(id,object) {
    if (object==null) return;
    if (typeof object!=='object') throw new TypeError('Entity binding requires an object');
    const owner=this.bindings.get(object);
    if (owner && owner!==id) throw Object.assign(new Error('Object already bound to '+owner),{code:'ENTITY_OBJECT_CONFLICT'});
  }

  setObject(id, object) {
    const entity = this.require(id);
    this.checkBinding(id,object);
    if (entity.object) this.bindings.delete(entity.object);
    if (object) this.bindings.set(object,id);
    entity.object = object;
    return entity;
  }

  setPhase(id, phase) {
    const entity = this.require(id);
    if (!VALID_PHASES.includes(phase)) throw new TypeError(`Unknown entity lifecycle phase: ${phase}`);
    const previous = entity.phase;
    entity.phase = phase;
    this.events.emit('entity.phase-changed', { id, previous, phase },{isolateListeners:true});
    return entity;
  }

  addCapabilities(id, capabilities) {
    const entity = this.require(id);
    entity.capabilities = normalizeCapabilities([...entity.capabilities, ...normalizeCapabilities(capabilities)]);
    this.events.emit('entity.capabilities-changed', { id, capabilities: [...entity.capabilities] },{isolateListeners:true});
    return entity;
  }

  removeCapabilities(id, capabilities) {
    const entity = this.require(id);
    const removed = new Set(normalizeCapabilities(capabilities));
    entity.capabilities = entity.capabilities.filter(capability => !removed.has(capability));
    this.events.emit('entity.capabilities-changed', { id, capabilities: [...entity.capabilities] },{isolateListeners:true});
    return entity;
  }

  describe(id) {
    const entity = this.require(id);
    return {
      id: entity.id,
      source: entity.source,
      assetId: entity.assetId,
      capabilities: [...entity.capabilities],
      phase: entity.phase,
      transformAuthority: entity.transformAuthority,
      metadata: clone(entity.metadata),
    };
  }

  unregister(id, { reason = 'removed' } = {}) {
    const entity = this.items.get(id);
    if (!entity) return false;
    entity.phase = 'removing';
    this.events.emit('entity.removing', { id, reason }, {isolateListeners:true});
    if (entity.object) this.bindings.delete(entity.object);
    this.items.delete(id);
    this.events.emit('entity.removed', { id, reason }, {isolateListeners:true});
    return true;
  }

  require(id) {
    const entity = this.get(id);
    if (!entity) {
      const error = new Error(`Entity not found: ${id}`);
      error.code = 'ENTITY_NOT_FOUND';
      throw error;
    }
    return entity;
  }

  clear(reason = 'registry-cleared') {
    for (const id of [...this.items.keys()]) this.unregister(id, { reason });
  }
}

export { VALID_PHASES };

// Avoid public metadata clones for runtime consumers that already need the live record.
// Registry adapters that only implement list/get keep their existing behavior.
export function matchingEntityRecords(registry,filter) {
  return Array.from(registry?.list?.(filter,recordsOnly)||[],item=>registry.get(item.id));
}
