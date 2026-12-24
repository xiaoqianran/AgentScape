import pkg from '../package.json' with { type: 'json' };

function invalid(code, detail) {
  const error = new TypeError(code + ': ' + String(detail));
  error.code = code;
  throw error;
}
const release = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const name = value => typeof value === 'string' && value.length > 0 && value.trim() === value;

function names(value, field) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !Array.from(value).every(name) || new Set(value).size !== value.length) {
    invalid('PLUGIN_MANIFEST_INVALID', field);
  }
  return [...value];
}

// Deliberately small grammar, not npm's full range language. Unsupported ranges
// fail rather than silently accepting an incompatible plugin. No runtime deps.
function checkCore(range) {
  const caret = typeof range === 'string' && range.startsWith('^');
  const match = typeof range === 'string' && release.exec(caret ? range.slice(1) : range);
  if (!match) invalid('PLUGIN_CORE_RANGE_INVALID', range);
  if (range === pkg.version) return;
  const actual = release.exec(pkg.version);
  if (caret && actual) {
    const from = match.slice(1).map(BigInt), to = actual.slice(1).map(BigInt);
    const first = from.findIndex((n, i) => to[i] !== n);
    const boundary = from.findIndex(n => n !== 0n);
    if (first === -1 || (boundary !== -1 && first > boundary && to[first] > from[first])) return;
  }
  invalid('PLUGIN_CORE_INCOMPATIBLE', range + ' (host ' + pkg.version + ')');
}

export function createPluginContracts() {
  const entries = new Map();
  const provider = key => [...entries.values()].find(e => e.active && e.provides.includes(key));
  function reserve(manifest) {
    if (manifest === undefined) return;
    if (!manifest || !name(manifest.id) || !name(manifest.version)) invalid('PLUGIN_MANIFEST_INVALID', 'id/version');
    const { id, apiVersion, requires = {} } = manifest;
    if (apiVersion !== 1) invalid('PLUGIN_API_UNSUPPORTED', apiVersion);
    if (entries.has(id)) invalid('PLUGIN_ID_CONFLICT', id);
    if (!requires || typeof requires !== 'object' || Array.isArray(requires) ||
        Object.keys(requires).some(key => key !== 'core' && key !== 'capabilities')) invalid('PLUGIN_MANIFEST_INVALID', 'requires');
    if (requires.core !== undefined) checkCore(requires.core);
    const needs = names(requires.capabilities, 'requires.capabilities'), provides = names(manifest.provides, 'provides');
    for (const key of needs) if (!provider(key)) invalid('PLUGIN_CAPABILITY_MISSING', key);
    for (const key of provides) {
      for (const e of entries.values()) if (e.provides.includes(key)) invalid('PLUGIN_CAPABILITY_CONFLICT', key);
    }
    const entry = { id, needs, provides, active: false };
    entries.set(id, entry);
    return entry;
  }
  function assertUnused(entry) {
    if (!entry?.provides.length) return;
    for (const e of entries.values()) {
      if (e.needs.some(key => entry.provides.includes(key))) invalid('PLUGIN_IN_USE', e.id);
    }
  }
  return {
    reserve, assertUnused, release(entry) { if (entry) entries.delete(entry.id); },
    has: key => !!provider(key),
    list: () => [...entries.values()].filter(e => e.active)
      .flatMap(e => e.provides.map(name => ({ name, pluginId: e.id })))
  };
}
