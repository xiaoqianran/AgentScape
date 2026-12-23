import { assetManifests } from './manifests/index.js';
import { validateAssetManifest } from '../model/schema.js';
import { Errors } from '../model/errors.js';
import { AgentScapeError } from '../../../foundation/errors.js';

const canonical = (value) => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
};

export class AssetRegistry {
  #writes = new Map();

  constructor({ manifests = assetManifests } = {}) {
    this.manifests = new Map();
    for (const manifest of Object.values(manifests || {})) this.registerManifest(manifest);
  }

  registerManifest(manifest, { replace = false } = {}) {
    this.#assertIdle(manifest?.id);
    validateAssetManifest(manifest);
    if (!this.#needsRegistration(manifest, replace)) return false;
    this.manifests.set(manifest.id, structuredClone(manifest));
    return true;
  }

  async registerPersistedManifest(manifest, persist, { replace = false } = {}) {
    validateAssetManifest(manifest);
    const candidate = structuredClone(manifest);
    const id = candidate.id;
    const previous = this.#writes.get(id);
    const work = (previous ? previous.catch(() => {}) : Promise.resolve()).then(async () => {
      const changed = this.#needsRegistration(candidate, replace);
      // Keep the last registered revision readable until the store commits.
      await persist(structuredClone(candidate));
      if (changed) this.manifests.set(id, candidate);
      return changed;
    });
    this.#writes.set(id, work);
    try { return await work; }
    finally { if (this.#writes.get(id) === work) this.#writes.delete(id); }
  }

  #assertIdle(id) {
    if (this.#writes.has(id)) throw new AgentScapeError('ASSET_MANIFEST_BUSY', 'Asset manifest persistence is in progress', { id });
  }

  #needsRegistration(manifest, replace = false) {
    const existing = this.manifests.get(manifest.id);
    if (!existing || replace) return true;
    if (canonical(existing) !== canonical(manifest)) {
      throw Errors.invalidManifest(`Asset id conflict: ${manifest.id}`, { id: manifest.id });
    }
    return false;
  }

  assertCompatibleManifest(manifest) {
    const changed = this.#needsRegistration(manifest);
    if (changed) validateAssetManifest(manifest);
    return changed;
  }

  has(assetId) { return this.manifests.has(assetId); }
  removeManifest(assetId) {
    this.#assertIdle(assetId);
    return this.manifests.delete(assetId);
  }

  getManifest(assetId) {
    const manifest = this.manifests.get(assetId);
    if (!manifest) throw Errors.assetNotFound(assetId);
    return structuredClone(manifest);
  }

  listManifests() {
    return [...this.manifests.values()].map((manifest) => structuredClone(manifest));
  }

  get size() { return this.manifests.size; }
}
