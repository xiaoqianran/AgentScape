import { canonicalAssetJson } from '../../modules/asset/model/AssetInputContracts.js';

// Correction templates: a successful object-forge correction is remembered
// against the definition's structure, so the next same-structure instance can
// be offered the same changes. Suggestions are never auto-applied; they go
// through the existing preview/apply path with its evidence boundaries.
const clone = value => structuredClone(value);

function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** Bind reusable corrections to actual geometry, rest frames and joint definitions.
 * Cosmetic values and desired open targets are excluded; differing geometry is
 * not the same structure even when all names happen to match.
 */
export function structureFingerprint(definition) {
  const nodes = (definition.components || definition.parts || [])
    .map(({color,material,...node})=>node).sort((a,b)=>a.id.localeCompare(b.id));
  const motions = (definition.motions || [])
    .map(({open,...motion})=>motion).sort((a,b)=>a.id.localeCompare(b.id));
  const identity = canonicalAssetJson({
    schema: definition.schema || definition.kind || 'unknown', nodes, motions,
    body:definition.body || null, capabilities:definition.capabilities || null,
    source:definition.source || null, definition:definition.definition || null
  });
  return {key:identity,hash:fnv1a(identity)};
}

function valueAt(document, path) {
  const segments = path.split('/').slice(1);
  let cursor = document;
  for (const part of segments) {
    if (Array.isArray(cursor)) {
      const index = part.startsWith('@')
        ? cursor.findIndex(item => item?.id === part.slice(1))
        : /^(0|[1-9][0-9]*)$/.test(part) ? Number(part) : -1;
      if (index < 0 || index >= cursor.length) return { found: false };
      cursor = cursor[index];
    } else {
      if (!cursor || typeof cursor !== 'object' || !Object.hasOwn(cursor, part))
        return { found: false };
      cursor = cursor[part];
    }
  }
  return { found: true, value: cursor };
}

export class CorrectionTemplateStore {
  constructor() { this.templates = new Map(); }

  /** Remember applied changes ({path, next}) for this structure. Latest value wins per path. */
  record(definition, changes) {
    if (!Array.isArray(changes) || !changes.length) return null;
    const { key, hash } = structureFingerprint(definition);
    const existing = this.templates.get(key)
      || { fingerprint: hash, structureKey: key, schema: definition.schema || definition.kind, changes: [], count: 0 };
    const byPath = new Map(existing.changes.map(change => [change.path, change]));
    for (const change of changes) byPath.set(change.path, { path: change.path, value: clone(change.next) });
    existing.changes = [...byPath.values()].slice(0, 32);
    existing.count++;
    this.templates.set(key, existing);
    return clone(existing);
  }

  /** Changes worth offering for this definition: paths resolve and values differ. */
  suggest(definition) {
    const { key } = structureFingerprint(definition);
    const template = this.templates.get(key);
    if (!template) return [];
    const changes = template.changes.filter(change => {
      const current = valueAt(definition, change.path);
      return current.found && JSON.stringify(current.value) !== JSON.stringify(change.value);
    });
    if (!changes.length) return [];
    return [{ fingerprint: template.fingerprint, schema: template.schema,
      count: template.count, changes: clone(changes),
      verification: 'not-run', application: 'preview-then-apply' }];
  }

  export() { return [...this.templates.values()].map(clone); }

  restore(input = []) {
    if (!Array.isArray(input) || input.length > 256) throw new Error('CORRECTION_TEMPLATE_LIMIT');
    const next = new Map();
    for (const item of input) {
      if (!item || typeof item.fingerprint !== 'string' || typeof item.structureKey !== 'string'
        || !Array.isArray(item.changes)
        || item.changes.length > 32
        || item.changes.some(c => typeof c?.path !== 'string'
          || !/^\/(components|motions|parts|definition)\//.test(c.path)))
        throw new Error('CORRECTION_TEMPLATE_INVALID');
      next.set(item.structureKey, clone(item));
    }
    this.templates = next;
    return { restored: next.size };
  }
}
