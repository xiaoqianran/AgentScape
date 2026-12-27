import { createPluginContracts } from './plugin-contract.js';
import { observeResult, requireSync, runCleanups } from '../../extras/lifecycle.js';

/**
 * A framework-agnostic semantic extension for a user-owned Three.js scene.
 * It never creates a renderer, starts a loop, rewrites Object3D or executes code.
 * Policies, transports, persistence, physics and agent tooling belong to plugins.
 */
const isObject = object => object?.isObject3D === true;
const fail = message => { throw new TypeError(message); };
const staleAction = () => new Error('SEMANTIC_ACTION_STALE');
const asyncHook = fn => ['[object AsyncFunction]', '[object AsyncGeneratorFunction]'].includes(Object.prototype.toString.call(fn));
function messageOf(error) {
  try { return error instanceof Error ? String(error.message) : String(error); }
  catch { return 'Unknown callback error'; }
}

function availableNow(action, context) {
  return !action.available || Boolean(requireSync(action.available(context), 'Action availability must be synchronous'));
}

const synchronous = value => requireSync(value, 'Plugin install and cleanup must be synchronous');

function actionOf(value) {
  if (typeof value === 'function') return { execute: value, description: '', available: null, revision: 0 };
  if (!value || typeof value.execute !== 'function') fail('Action requires a function or { execute }');
  if (value.available != null && typeof value.available !== 'function') fail('Action available must be a function');
  return { execute: value.execute, description: value.description || '', available: value.available || null, revision: 0 };
}

function parseActions(actions) {
  if (actions == null) return new Map();
  if (typeof actions !== 'object' || Array.isArray(actions)) fail('Actions must be a name-to-handler object');
  const result = new Map();
  for (const [name, action] of Object.entries(actions)) {
    if (!name.trim()) fail('Action name must be non-empty');
    result.set(name, actionOf(action));
  }
  return result;
}

function inside(root, object) {
  let fast = object;
  for (let current = object; current; current = current.parent) {
    if (current === root) return true;
    fast = fast?.parent?.parent;
    if (fast && current.parent === fast) return null; // malformed parent cycle
  }
  return false;
}
function invalidate(action) {
  for (const controller of action.pending ?? []) controller.abort(staleAction());
}

/**
 * Attach semantic metadata and callable actions to an existing THREE.Scene.
 * Native Three.js behavior and ownership remain entirely with the caller.
 *
 * @param {import('./core.d.ts').SemanticScene} scene
 * @returns {import('./core.d.ts').SemanticWorld}
 */
export function attach(scene) {
  if (!isObject(scene) || scene.isScene !== true) fail('attach(scene) requires a THREE.Scene');
  const entries = new Map();
  const objects = new WeakMap();
  const listeners = new Map();
  const plugins = [];
  const contracts = createPluginContracts();
  let disposed = false, disposing = false, revision = 0;
  const ensureOpen = () => { if (disposed) throw new Error('SEMANTIC_WORLD_DISPOSED'); };
  const ensureWritable = () => {
    ensureOpen();
    if (disposing) throw new Error('SEMANTIC_WORLD_DISPOSED');
  };
  let world;

  const find = value => typeof value === 'string' ? entries.get(value) : objects.get(value);
  const live = entry => entries.get(entry.id) === entry;
  const emit = (type, id, errors, current = () => true) => {
    for (const [listener, lease] of [...listeners]) {
      if (!current()) break;
      if (listeners.get(listener) !== lease) continue;
      try { observeResult(listener({ type, id, world, ...(errors?.length ? { errors } : {}) })); }
      catch { /* A plugin observer must not break its host scene, even asynchronously. */ }
    }
  };
  const describe = entry => {
    const diagnostics = [];
    let state;
    try { state = entry.read ? requireSync(entry.read(), 'Semantic reader must be synchronous') : {}; }
    catch (error) {
      state = null;
      diagnostics.push({ code: 'SEMANTIC_READ_FAILED', message: messageOf(error) });
    }
    if (!live(entry)) return null;
    const actions = [], rev = revision;
    for (const [name, action] of [...entry.actions]) {
      if (!live(entry) || entry.actions.get(name) !== action) continue;
      let available = false;
      try { available = availableNow(action, { object: entry.object, world }); }
      catch (error) {
        diagnostics.push({ code: 'SEMANTIC_AVAILABILITY_FAILED', action: name, message: messageOf(error) });
      }
      actions.push({ name, description: action.description, available });
    }
    return [{
      id: entry.id, name: entry.object.name || '', type: entry.type, label: entry.label,
      description: entry.description, properties: entry.properties,
      state, actions, ...(diagnostics.length ? { diagnostics } : {})
    }, rev];
  };

  // Validate after callbacks, without rerunning them.
  function finish(entry, sample) {
    if (!sample || !live(entry)) return null;
    const [value, rev] = sample;
    if (rev !== revision) {
      value.actions = value.actions.filter(({name}) => {
        const action = entry.actions.get(name);
        return action && action.revision <= rev;
      });
    }
    const attached = inside(scene, entry.object);
    value.attached = attached === true;
    if (attached === null) (value.diagnostics ??= []).push({ code: 'SEMANTIC_PARENT_CYCLE', message: 'Object parent chain contains a cycle' });
    return value;
  }

  function unregister(target) {
    ensureOpen();
    const entry = find(target);
    if (!entry) return false;
    entries.delete(entry.id);
    objects.delete(entry.object);
    emit('entity.unregistered', entry.id, undefined, () => !entries.has(entry.id));
    for (const action of entry.actions.values()) invalidate(action);
    return true;
  }

  function register(object, definition = {}) {
    ensureWritable();
    if (!isObject(object)) fail('register(object) requires a THREE.Object3D');
    if (!definition || typeof definition !== 'object' || Array.isArray(definition)) fail('Invalid semantic definition');
    const id = definition.id ?? object.uuid;
    if (typeof id !== 'string' || !id.trim()) fail('Entity id must be a non-empty string');
    if (entries.has(id) || objects.has(object)) fail('SEMANTIC_ENTITY_CONFLICT');
    if (definition.read != null && typeof definition.read !== 'function') fail('Entity read must be a function');
    const actions = parseActions(definition.actions);
    const entry = {
      id, object,
      type: definition.type || '',
      label: definition.label || object.name || id,
      description: definition.description || '',
      properties: definition.properties ?? {},
      read: definition.read || null,
      actions
    };
    entries.set(id, entry);
    objects.set(object, entry);
    emit('entity.registered', id, undefined, () => entries.get(id) === entry);
    return () => entries.get(id) === entry && unregister(id);
  }

  function registerAction(target, name, value) {
    ensureWritable();
    const entry = find(target);
    if (!entry) fail('SEMANTIC_ENTITY_NOT_FOUND');
    if (typeof name !== 'string' || !name.trim()) fail('Action name must be non-empty');
    if (entry.actions.has(name)) fail('SEMANTIC_ACTION_CONFLICT');
    const action = actionOf(value);
    action.revision = ++revision;
    entry.actions.set(name, action);
    emit('action.registered', entry.id, undefined, () => live(entry) && entry.actions.get(name) === action);
    return () => {
      if (!live(entry) || entry.actions.get(name) !== action) return false;
      entry.actions.delete(name); revision++;
      emit('action.unregistered', entry.id, undefined, () => live(entry) && !entry.actions.has(name));
      invalidate(action);
      return true;
    };
  }

  async function invoke(target, name, args = {}, options = {}) {
    ensureWritable();
    options.signal?.throwIfAborted();
    const entry = find(target);
    if (!entry) fail('SEMANTIC_ENTITY_NOT_FOUND');
    const action = entry.actions.get(name);
    if (!action) fail('SEMANTIC_ACTION_NOT_FOUND');
    // Only active invocations are invalidated; completed callers never receive
    // another action's later lifecycle abort.
    const controller = new AbortController();
    const pending = action.pending ??= new Set();
    pending.add(controller);
    const signal = options.signal
      ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
    const context = { object: entry.object, world, signal };
    const current = () => !disposed && !disposing && live(entry) && entry.actions.get(name) === action;
    const ensureCurrent = () => {
      if (!current()) throw staleAction();
      signal.throwIfAborted();
    };
    try {
      const available = availableNow(action, context);
      ensureCurrent();
      if (!available) fail('SEMANTIC_ACTION_UNAVAILABLE');
      const value = await action.execute(args, context);
      ensureCurrent();
      emit('action.invoked', entry.id, undefined, current);
      return value;
    } finally {
      pending.delete(controller);
    }
  }

  function uninstall(pluginEntry) {
    if (!pluginEntry.active) return false;
    if (!disposing) contracts.assertUnused(pluginEntry.contract);
    pluginEntry.active = false;
    plugins.splice(plugins.indexOf(pluginEntry), 1);
    pluginEntry.teardown?.();
    return true;
  }

  world = {
    scene,
    register,
    unregister,
    registerAction,
    getObject(target) {
      ensureOpen();
      return find(target)?.object || null;
    },
    inspect(target) {
      ensureOpen();
      const entry = find(target);
      if (!entry) return null;
      return finish(entry, describe(entry));
    },
    list({ attachedOnly = false } = {}) {
      ensureOpen();
      const result = [];
      for (const entry of [...entries.values()]) {
        if (!live(entry) || (attachedOnly && !inside(scene, entry.object))) continue;
        result.push({ entry, value: describe(entry) });
      }
      return result.map(({entry, value}) => finish(entry, value)).filter(value => value && (!attachedOnly || value.attached));
    },
    invoke,
    subscribe(listener) {
      ensureWritable();
      if (typeof listener !== 'function') fail('Listener must be a function');
      const lease = listeners.get(listener) ?? { count: 0 };
      lease.count++;
      listeners.set(listener, lease);
      let active = true;
      return () => {
        if (!active || listeners.get(listener) !== lease) return false;
        active = false;
        if (--lease.count === 0) listeners.delete(listener);
        return true;
      };
    },
    hasCapability(name) { ensureOpen(); return contracts.has(name); },
    listCapabilities() { ensureOpen(); return contracts.list(); },
    use(plugin, options) {
      ensureWritable();
      const install = typeof plugin === 'function' ? plugin : plugin?.install?.bind(plugin);
      if (typeof install !== 'function') fail('Plugin requires an install(world, options) function');
      if (asyncHook(install)) fail('Plugin install and cleanup must be synchronous');
      const controller = new AbortController();
      const contract = contracts.reserve(plugin.manifest);
      const cleanups = [];
      let accepting = true;
      const scope = { signal: controller.signal, defer(cleanup) {
        if (!accepting) fail('Plugin cleanup must be registered during installation');
        if (typeof cleanup !== 'function') fail('Plugin cleanup must be a function');
        cleanups.push(cleanup);
      } };
      function teardown() {
        // Hide capabilities immediately, but retain ownership until cleanup finishes.
        if (contract) contract.active = false;
        let errors;
        try {
          controller.abort();
          errors = runCleanups(cleanups.splice(0).reverse(), cleanup => synchronous(cleanup()));
        } finally { contracts.release(contract); }
        if (errors.length === 1) throw errors[0];
        if (errors.length) throw new AggregateError(errors, 'Plugin cleanup failed');
      }
      try {
        const result = synchronous(install(world, options, scope));
        if (typeof result === 'function') scope.defer(result);
        else if (typeof result?.dispose === 'function') scope.defer(() => result.dispose());
        else if (result != null) fail('Plugin install must return a synchronous teardown or nothing');
        ensureWritable();
      } catch (error) {
        accepting = false;
        try { teardown(); } catch (cleanupError) {
          throw new AggregateError([error, cleanupError], 'Plugin install and cleanup failed');
        }
        throw error;
      }
      accepting = false;
      if (contract) contract.active = true;
      const entry = { active: true, teardown, contract };
      plugins.push(entry);
      return () => uninstall(entry);
    },
    dispose({ report = false } = {}) {
      if (disposed || disposing) return;
      disposing = true;
      const errors = [];
      for (const entry of [...plugins].reverse()) {
        try { uninstall(entry); } catch (error) { errors.push(error); }
      }
      for (const id of [...entries.keys()]) unregister(id);
      disposed = true;
      Object.freeze(errors);
      emit('disposed', null, errors);
      listeners.clear();
      if (report) return { errors };
    }
  };
  return world;
}
