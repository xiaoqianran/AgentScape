import { Vector3 } from 'three';
import { attachNativeScene, reportNativeDiagnostic } from './NativeSceneHost.js';
import { containsNativeObject, isBorrowedNativeRoot } from './NativePhysicsGeometry.js';
import { nativeAgents, point } from './NativeAgents.js';
import { matchingEntityRecords } from '../../modules/world/runtime/EntityCapabilityRegistry.js';

// Keep loaders, credentials and remote generation policies in the host.
const nativeAssets = {
  async load(loader, url) {
    const result = await loader.loadAsync(url);
    if (!result?.scene?.isObject3D && !result?.isObject3D) throw new Error('INVALID_ASSET');
    return result;
  },
  async generate(provider, prompt, {loader, signal} = {}) {
    signal?.throwIfAborted();
    const result = await provider(prompt, {signal});
    signal?.throwIfAborted();
    if (typeof result === 'string') {
      if (!loader) throw new Error('ASSET_LOADER_REQUIRED');
      const asset = await nativeAssets.load(loader,result);
      signal?.throwIfAborted();
      return asset;
    }
    if (!result?.scene?.isObject3D && !result?.isObject3D) throw new Error('INVALID_ASSET');
    return result;
  }
};

export async function attachObjectScene(scene, {semanticWorld:core, ...options}) {
  const bindings = new Map(), listeners = new Map();
  let agents, closed = false, previous = new Set(), elapsed = 0;
  const report = diagnostic => reportNativeDiagnostic(options.onDiagnostic, diagnostic);
  function forgetBinding(id) {
    const entry = bindings.get(id);
    if (!entry) return;
    bindings.delete(id);
    listeners.delete(id);
    if (!listeners.size) previous.clear();
    try { entry.release?.(); } catch (error) { report({code:'NATIVE_BINDING_CLEANUP_FAILED',id,error}); }
  }
  const {scene:api, world} = await attachNativeScene({autoStart:false, ...options, scene,
    onBindingRemoved:forgetBinding,
    afterWriteback() { agents?.sync(); if (listeners.size) contacts(); }
  });
  const system = world.physics;
  const objectOf = entity => entity && (agents.visual(entity.id) ?? entity.object);
  const attachedObject = entity => {
    const object = objectOf(entity);
    if (!object) return null;
    const borrowed = (entity.source === 'native' && entity.metadata.ownership === 'borrowed') || object !== entity.object;
    return (borrowed ? isBorrowedNativeRoot(scene,api.native.root,object) : containsNativeObject(scene,object)) ? object : null;
  };
  const get = id => {
    if (closed) return null;
    api.native.reconcileBindings();
    return attachedObject(world.entities.get(id));
  };
  agents = nativeAgents(api, world, get);

  function register(object, {id, label, semantic, physics, tags = [], ...rest} = {}) {
    if (closed) throw new Error('SCENE_CLOSED');
    api.native.reconcileBindings();
    agents.prepareBinding(object);
    const existing = core?.inspect(object);
    id ??= existing?.id ?? object.uuid;
    if (existing && existing.id !== id) throw new Error('SEMANTIC_ENTITY_CONFLICT');
    label ??= semantic?.label ?? existing?.label;
    let spec;
    if (physics) {
      const {type, body = type, ...props} = physics;
      if (type && type !== body) throw new Error('CONFLICTING_BODY_TYPE');
      spec = {colliders:'mesh-bounds', ...props, body};
    }
    const handle = api.native.bindComponent({...rest, object, id, tags,
      semantic:label == null ? semantic : {...semantic,label}, physics:spec});
    let release;
    try {
      if (core && !existing) release = core.register(object, {id,label,description:semantic?.description,
        read:semantic?.read, properties:{tags:[...tags]}});
    } catch (error) { handle.remove(); throw error; }
    const entry = {object, id, release,
      rebuildOptions:{id,label,semantic,physics,tags:[...tags],...rest}, remove() {
      if (bindings.get(id) !== entry || !handle.remove()) return false;
      forgetBinding(id);
      return true;
    }};
    bindings.set(id, entry);
    return {id, object, remove:entry.remove};
  }
  const findBinding = value => bindings.get(typeof value === 'string' ? value : world.entities.bindings.get(value));
  function binding(value) {
    api.native.reconcileBindings();
    const entry = findBinding(value);
    if (!entry) throw new Error('NATIVE_OBJECT_NOT_BOUND');
    return entry;
  }
  // Like Core, accept an ID or the actual registered object. A foreign object
  // (even with a matching UUID), expired actor or hidden proxy cannot resolve.
  function getObject(target) {
    if (closed) return null;
    if (typeof target === 'string') return get(target);
    if (!target?.isObject3D) return null;
    const id = agents.idForVisual(target) ?? world.entities.bindings.get(target);
    return id && get(id) === target ? target : null;
  }
  const unregister = value => findBinding(value)?.remove() ?? false;
  function bodyId(value, dynamic = false) {
    const {id} = binding(value);
    const entry = system.entries.get(id);
    if (!entry?.body) throw new Error('BODY_NOT_FOUND');
    if (dynamic) {
      world.assertWritable();
      if (entry.held || system.backend.bodyType(entry.body) !== 'dynamic') throw new Error('BODY_NOT_DYNAMIC');
    }
    return id;
  }
  function contacts() {
    const before = previous;
    previous = new Set(system.collisionPairs.keys());
    for (const [key,{a,b}] of system.collisionPairs) {
      if (before.has(key)) continue;
      for (const [self,other] of [[a,b],[b,a]]) {
        const callbacks = listeners.get(self.objectId);
        if (callbacks) for (const fn of [...callbacks]) {
          try {
            const result = fn(other.objectId ? attachedObject(world.entities.get(other.objectId)) : null, other);
            if (result?.then) Promise.resolve(result).catch(error => report({code:'NATIVE_COLLISION_LISTENER_FAILED',id:self.objectId,error}));
          } catch (error) { report({code:'NATIVE_COLLISION_LISTENER_FAILED',id:self.objectId,error}); }
        }
      }
    }
  }
  const physics = {
    add(object, {id, label, tags, surfaces, ...spec}) {
      return register(object, {id,label,tags,surfaces,physics:spec});
    },
    remove:unregister,
    rebuild(value) {
      // Explicitly re-admit automatic geometry without pretending to preserve
      // old collider handles, velocities, or physical evidence.
      const entry=findBinding(value);
      if(!entry)throw new Error('NATIVE_OBJECT_NOT_BOUND');
      const spec=entry.rebuildOptions.physics;
      if(!spec||(spec.colliders != null && spec.colliders!=='mesh-bounds'))
        throw new Error('NATIVE_REBUILD_REQUIRES_MESH_BOUNDS');
      if(system.entries.get(entry.id)?.held)throw new Error('NATIVE_REBUILD_HELD');
      entry.remove(); // Lifecycle checks idle before any mutation.
      return register(entry.object,entry.rebuildOptions);
    },
    getBody:value => system.entries.get(bodyId(value)).body,
    teleport(value, position) { system.setPosition(bodyId(value,true),point(position)); },
    setVelocity(value, velocity) { system.setMotion(bodyId(value,true), {linearVelocity:point(velocity)}); },
    applyImpulse(value, impulse) { system.applyImpulse(bodyId(value,true),point(impulse)); },
    onCollision(value, fn) {
      if (typeof fn !== 'function') throw new TypeError('EXPECTED_LISTENER');
      const id = bodyId(value);
      const callbacks = listeners.get(id) ?? new Set();
      if (!callbacks.size) system.watchContacts(id,true);
      callbacks.add(fn);
      listeners.set(id,callbacks);
      return () => {
        if (listeners.get(id) !== callbacks || !callbacks.delete(fn)) return false;
        if (!callbacks.size) { system.watchContacts(id,false); listeners.delete(id); if (!listeners.size) previous.clear(); }
        return true;
      };
    }
  };
  function query({tag,scope='native'} = {}, origin, radius = Infinity, nearest = false) {
    if (closed) return nearest ? null : [];
    api.native.reconcileBindings();
    if (!['native','managed','all'].includes(scope)) throw new RangeError('INVALID_QUERY_SCOPE');
    if (!(radius >= 0)) throw new RangeError('INVALID_RADIUS');
    const center = origin == null ? null : new Vector3(...point(origin));
    const result = [], temp = new Vector3();
    let best = radius * radius, match = null;
    function* candidates() {
      if (scope !== 'managed') yield* matchingEntityRecords(world.entities,{source:'native'});
      if (scope !== 'native') yield* matchingEntityRecords(world.entities,{source:'runtime'});
    }
    for (const entity of candidates()) {
      if (scope === 'native' && entity.metadata.ownership !== 'borrowed') continue;
      if (tag != null && !entity.metadata.tags?.includes(tag)) continue;
      const object = attachedObject(entity);
      if (!object || object === origin) continue;
      object.getWorldPosition(temp);
      if (![temp.x,temp.y,temp.z].every(Number.isFinite)) continue;
      const d = center ? center.distanceToSquared(temp) : 0;
      if (!Number.isFinite(d) || d > best) continue;
      if (nearest) { best = d; match = object; }
      else result.push(object);
    }
    return nearest ? match : result;
  }
  function close() {
    if (closed) return;
    api.close();
    closed = true;
    agents.dispose();
    listeners.clear();
    for (const entry of bindings.values()) entry.release?.();
    bindings.clear();
  }
  return {...api, register, get, getObject, physics, actor:agents.actor, agents:{add:agents.add},
    unregister,
    find:filter => query(filter),
    within:(origin,radius,filter) => query(filter,origin,radius),
    nearest:(origin,filter) => query(filter,origin,Infinity,true),
    distance:(a,b) => new Vector3(...point(a)).distanceTo(new Vector3(...point(b))),
    raycast:(from,to) => { api.native.reconcileBindings(); return system.raycast(point(from),point(to)); },
    assetIO: nativeAssets,
    async restoreOverlay(...args) {
      const report = await api.restoreOverlay(...args);
      agents.sync();
      return report;
    },
    update:api.frame,
    advance(seconds) {
      if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError('INVALID_DELTA');
      if (elapsed === 0 && seconds > 0) api.frame(0);
      const next=elapsed + seconds * 1000;
      api.frame(next);
      elapsed=next;
    },
    close, dispose:close
  };
}
