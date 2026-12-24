import { AnimationMixer, Quaternion, Vector3 } from 'three';
import { isBorrowedNativeRoot } from './NativePhysicsGeometry.js';

export function point(value) {
  const v = value?.isObject3D ? value.getWorldPosition(new Vector3()).toArray()
    : value?.isVector3 ? value.toArray() : value;
  if (!Array.isArray(v) || v.length !== 3 || ![v[0], v[1], v[2]].every(Number.isFinite))
    throw new TypeError('EXPECTED_FINITE_VEC3');
  return v;
}

export function nativeAgents(api, world, resolve) {
  const visuals = new Map(), visualIds = new WeakMap(), pending = new Set(), jobs = new Map();
  const pos = new Vector3(), rot = new Quaternion(), parentRot = new Quaternion();
  const inHost = object => isBorrowedNativeRoot(api.native.scene,api.native.root,object);

  function actor(id) {
    if (!api.actors().agents.some(entry => entry.id === id)) throw new Error('ACTOR_NOT_FOUND');
    const entity = world.entities.require(id);
    function check() {
      if (world.entities.get(id) !== entity) throw new Error('ACTOR_BINDING_EXPIRED');
    }
    function run(input) {
      check();
      if (jobs.has(entity)) throw new Error('ACTOR_BUSY');
      const job = api.interact({ ...input, actor: id });
      jobs.set(entity, job.id);
      return api.waitJob(job.id).finally(() => jobs.delete(entity));
    }
    function target(value) {
      const object = typeof value === 'string' ? resolve(value) : value;
      const key = object && world.entities.bindings.get(object);
      if (!key) throw new Error('NATIVE_OBJECT_NOT_BOUND');
      return key;
    }
    const commands = new Map([
      ['navigateTo', ({position, target: key, distance = .8}) => {
        if (key == null) return run({action:'navigate', position:point(position)});
        if (!Number.isFinite(distance) || distance < 0) throw new RangeError('INVALID_DISTANCE');
        const to = new Vector3(...point(typeof key === 'string' ? resolve(key) : key));
        const from = entity.object.getWorldPosition(new Vector3());
        to.y = from.y;
        const length = from.distanceTo(to);
        return run({action:'navigate', position:from.lerp(to, length ? Math.max(0,1-distance/length) : 0).toArray()});
      }],
      ['pickup', args => run({action:'invoke', source:'native-physics', name:'pickup', target:target(args.target), args:{}})],
      ['place', args => run({action:'invoke', source:'native-physics', name:'place', target:target(args.target),
        args:args.surfaceId == null ? {} : {surfaceId:args.surfaceId}})],
      ['drop', args => run({action:'drop', target:target(args.target)})],
      ['observe', options => api.observeAgents({...options, actorIds:[id], view:'actor'})]
    ]);
    const execute = (name, args = {}) => {
      check();
      if (!commands.has(name)) throw new Error('ACTION_UNSUPPORTED');
      return commands.get(name)(args);
    };
    return {
      id, execute, tools: () => [...commands.keys()],
      actions: {define(name, fn) {
        check();
        if (!name?.trim() || commands.has(name) || typeof fn !== 'function') throw new Error('INVALID_ACTION');
        commands.set(name, fn);
        return () => commands.get(name) === fn && commands.delete(name);
      }},
      navigateTo: (value, options) => execute('navigateTo', value?.isObject3D || typeof value === 'string'
        ? {target:value, distance:options?.distance} : {position:value}),
      pickup: target => execute('pickup', {target}),
      place: (target, surfaceId) => execute('place', {target,surfaceId}),
      drop: target => execute('drop', {target}),
      observe: options => execute('observe', options),
      cancel() { check(); return jobs.has(entity) && api.cancelJob(jobs.get(entity)).cancellationRequested; }
    };
  }

  function detach(id) {
    const item = visuals.get(id);
    if (!item) return;
    visuals.delete(id);
    visualIds.delete(item.object);
    item.proxy.visible = item.visible;
    // Stopping a mixer restores the original animated properties. Once the host
    // moved its visual elsewhere, discard our private mixer without writing them.
    if (inHost(item.object)) {
      item.mixer.stopAllAction();
      item.mixer.uncacheRoot(item.object);
    }
    if (item.mounted && item.object.parent === api.native.scene) item.object.removeFromParent();
  }

  function sync() {
    const tick = api.native.timeline.tick;
    for (const [id, item] of visuals) {
      const {object, proxy, mixer} = item;
      if (world.entities.get(id) !== item.entity) { detach(id); continue; }
      const elapsed = tick - item.tick;
      item.tick = tick;
      if (!inHost(object)) { proxy.visible = item.visible; continue; }
      proxy.visible = false;
      if (elapsed > 0 && item.action) {
        mixer.update(elapsed / 60);
        if (visuals.get(id) !== item) continue;
        if (!inHost(object)) { proxy.visible = item.visible; continue; }
      }
      proxy.getWorldPosition(pos);
      proxy.getWorldQuaternion(rot);
      if (object.parent) {
        object.parent.worldToLocal(pos);
        rot.premultiply(object.parent.getWorldQuaternion(parentRot).invert());
      }
      object.position.copy(pos);
      object.quaternion.copy(rot);
      object.updateMatrix();
    }
  }

  async function add(object, {id = 'agent-' + object.uuid, animations = [], position, height, radius} = {}) {
    if (height != null || radius != null) throw new Error('CUSTOM_CONTROLLER_SIZE_UNSUPPORTED');
    if (!object?.isObject3D || object.isScene || object === api.native.root || !Array.isArray(animations) || pending.has(object)
      || visuals.has(id) || world.entities.has(id) || world.entities.bindings.get(object)
      || [...visuals.values()].some(item => item.object === object)) throw new Error('INVALID_AGENT_VISUAL');
    let root = object;
    while (root.parent) {
      if (root === api.native.root) throw new Error('INVALID_AGENT_VISUAL');
      root = root.parent;
    }
    if (object.parent && root !== api.native.scene) throw new Error('FOREIGN_AGENT_SCENE');
    pending.add(object);
    try {
      const result = await api.addModel({id, asset:'builtin://agent', position:point(position ?? object)});
      if (result.status !== 'succeeded') throw Object.assign(new Error('AGENT_ADD_FAILED'), {result});
      const entity = world.entities.require(id), proxy = entity.object;
      const item = {entity, proxy, object, visible:proxy.visible, mounted:!object.parent,
        mixer:new AnimationMixer(object), tick:api.native.timeline.tick};
      visuals.set(id,item);
      visualIds.set(object,id);
      try {
        proxy.visible = false;
        if (item.mounted) api.native.scene.add(object);
        sync();
        const check = () => {
          if (visuals.get(id) !== item || world.entities.get(id) !== entity) throw new Error('ACTOR_BINDING_EXPIRED');
        };
        return {...actor(id), object,
          play(name) {
            check();
            if (!inHost(object)) throw new Error('NATIVE_AGENT_VISUAL_DETACHED');
            const clip = animations.find(clip => clip.name === name);
            if (!clip) throw new Error('ANIMATION_NOT_FOUND');
            item.action?.stop();
            item.action = item.mixer.clipAction(clip).reset().play();
            return item.action;
          },
          async remove() {
            check();
            const receipt = await api.remove({id});
            if (receipt.status === 'succeeded') detach(id);
            return receipt;
          }
        };
      } catch (error) {
        detach(id);
        await api.remove({id});
        throw error;
      }
    } finally { pending.delete(object); }
  }
  function visual(id) {
    const item = visuals.get(id);
    return item && world.entities.get(id) === item.entity ? item.object : undefined;
  }
  function idForVisual(object) {
    const id = visualIds.get(object);
    return visual(id) === object ? id : undefined;
  }
  // Resolve only the particular visual; don't scan/sync every agent on registration.
  function prepareBinding(object) {
    if (pending.has(object) || idForVisual(object) !== undefined) throw new Error('NATIVE_COMPONENT_CONFLICT');
    const stale = visualIds.get(object);
    if (stale !== undefined) detach(stale);
  }
  return {actor, add, sync, visual, idForVisual, prepareBinding,
    dispose() { for (const id of visuals.keys()) detach(id); }};
}
