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

function snapshotValue(value, label) {
  if (typeof value?.then === 'function') {
    Promise.resolve(value).catch(() => {});
    fail(label + ' must be synchronous');
  }
  return value;
}
function availableNow(action, context) {
  return !action.available || Boolean(snapshotValue(action.available(context), 'Action availability'));
}

// world.use is synchronous. Observe a mistakenly returned promise before rejecting
// its contract, so a later rejection cannot become an unhandled host error.
function synchronous(value) {
  if (typeof value?.then === 'function') {
    Promise.resolve(value).catch(() => {});
    fail('Plugin install and cleanup must be synchronous');
  }
  return value;
}

function actionOf(value) {
  if (typeof value === 'function') return { execute: value, description: '', available: null };
  if (!value || typeof value.execute !== 'function') fail('Action requires a function or { execute }');
  if (value.available != null && typeof value.available !== 'function') fail('Action available must be a function');
  return { execute: value.execute, description: value.description || '', available: value.available || null };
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
  for (let current = object; current; current = current.parent) {
    if (current === root) return true;
  }
  return false;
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
  const listeners = new Set();
  const plugins = [];
  let disposed = false, disposing = false;
  const ensureOpen = () => { if (disposed) throw new Error('SEMANTIC_WORLD_DISPOSED'); };
  const ensureWritable = () => {
    ensureOpen();
    if (disposing) throw new Error('SEMANTIC_WORLD_DISPOSED');
  };
  let world;

  const find = value => typeof value === 'string' ? entries.get(value) : objects.get(value);
  const emit = (type, id, errors, current = () => true) => {
    for (const listener of [...listeners]) {
      if (!current()) break;
      try { listener({ type, id, world, ...(errors?.length ? { errors } : {}) }); }
      catch { /* A plugin must not break its host scene. */ }
    }
  };
  const describe = entry => {
    const diagnostics = [];
    let state;
    try { state = entry.read ? snapshotValue(entry.read(), 'Semantic reader') : {}; }
    catch (error) {
      state = null;
      diagnostics.push({ code: 'SEMANTIC_READ_FAILED', message: messageOf(error) });
    }
    const actions = [...entry.actions].map(([name, action]) => {
      let available = false;
      try { available = availableNow(action, { object: entry.object, world }); }
      catch (error) {
        diagnostics.push({ code: 'SEMANTIC_AVAILABILITY_FAILED', action: name, message: messageOf(error) });
      }
      return { name, description: action.description, available };
    });
    return {
      id: entry.id, name: entry.object.name || '', type: entry.type, label: entry.label,
      description: entry.description, properties: entry.properties, attached: inside(scene, entry.object),
      state, actions, ...(diagnostics.length ? { diagnostics } : {})
    };
  };

  function unregister(target) {
    ensureOpen();
    const entry = find(target);
    if (!entry) return false;
    entries.delete(entry.id);
    objects.delete(entry.object);
    emit('entity.unregistered', entry.id);
    for (const action of entry.actions.values()) action.lifecycle?.abort(staleAction());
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
    emit('entity.registered', id);
    return () => entries.get(id) === entry && unregister(id);
  }

  function registerAction(target, name, value) {
    ensureWritable();
    const entry = find(target);
    if (!entry) fail('SEMANTIC_ENTITY_NOT_FOUND');
    if (typeof name !== 'string' || !name.trim()) fail('Action name must be non-empty');
    if (entry.actions.has(name)) fail('SEMANTIC_ACTION_CONFLICT');
    const action = actionOf(value);
    entry.actions.set(name, action);
    emit('action.registered', entry.id);
    return () => {
      if (entries.get(entry.id) !== entry || entry.actions.get(name) !== action) return false;
      entry.actions.delete(name);
      emit('action.unregistered', entry.id);
      action.lifecycle?.abort(staleAction());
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
    // Lazily allocate a lifecycle signal only for actions that have been invoked.
    action.lifecycle ??= new AbortController();
    const signal = options.signal
      ? AbortSignal.any([options.signal, action.lifecycle.signal]) : action.lifecycle.signal;
    const context = { object: entry.object, world, signal };
    const current = () => !disposed && !disposing && entries.get(entry.id) === entry && entry.actions.get(name) === action;
    const ensureCurrent = () => {
      if (!current()) throw staleAction();
      signal.throwIfAborted();
    };
    const available = availableNow(action, context);
    ensureCurrent(); // availability itself may unregister the action or entity
    if (!available) fail('SEMANTIC_ACTION_UNAVAILABLE');
    const value = await action.execute(args, context);
    ensureCurrent(); // never attribute a late completion to a replacement identity
    emit('action.invoked', entry.id, undefined, current);
    return value;
  }

  function uninstall(pluginEntry) {
    if (!pluginEntry.active) return false;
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
      return entry ? describe(entry) : null;
    },
    list({ attachedOnly = false } = {}) {
      ensureOpen();
      return [...entries.values()].filter(entry => !attachedOnly || inside(scene, entry.object)).map(describe);
    },
    invoke,
    subscribe(listener) {
      ensureWritable();
      if (typeof listener !== 'function') fail('Listener must be a function');
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    use(plugin, options) {
      ensureWritable();
      const install = typeof plugin === 'function' ? plugin : plugin?.install?.bind(plugin);
      if (typeof install !== 'function') fail('Plugin requires an install(world, options) function');
      if (asyncHook(install)) fail('Plugin install and cleanup must be synchronous');
      const cleanups = [];
      let accepting = true;
      const scope = { defer(cleanup) {
        if (!accepting) fail('Plugin cleanup must be registered during installation');
        if (typeof cleanup !== 'function') fail('Plugin cleanup must be a function');
        cleanups.push(cleanup);
      } };
      function teardown() {
        const errors = [];
        for (const cleanup of cleanups.splice(0).reverse()) {
          try { synchronous(cleanup()); } catch (error) { errors.push(error); }
        }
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
      const entry = { active: true, teardown };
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
