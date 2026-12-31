const normalize = (value = '') => String(value).trim().toLowerCase();
const SEARCH_STOPWORDS = new Set(['a', 'an', 'the', 'of', 'to', 'for', 'in', 'on', 'with', 'and', 'or']);

const tokens = (value = '') => normalize(value)
  .split(/[^a-z0-9\u4e00-\u9fff]+/)
  .filter((token) => token && !SEARCH_STOPWORDS.has(token) && (/[^a-z0-9]/.test(token) || token.length >= 2));

export function summarizeAsset(manifest) {
  return {
    id: manifest.id,
    type: manifest.type,
    label: manifest.label || manifest.id,
    description: manifest.description || '',
    tags: [...(manifest.tags || [])],
    actions: [...manifest.actions],
    source: manifest.source.kind
  };
}

// Shared ranking for assets and other discoverable creative resources.
export function searchCatalogEntries(entries, query, { limit = 8 } = {}) {
  const all = [...entries];
  const q = normalize(query);
  if (!q) return all.slice(0, limit);
  const qTokens = tokens(q);
  const scored = [];
  for (const manifest of all) {
    const fields = [
      manifest.id,
      manifest.type,
      manifest.kind,
      manifest.label,
      manifest.description,
      ...(manifest.tags || []),
      ...(manifest.aliases || [])
    ].filter(Boolean).map(normalize);
    let score = 0;
    for (const field of fields) {
      if (field === q) score += 12;
      else if (field.includes(q)) score += 6;
      for (const token of qTokens) if (field.includes(token)) score += 2;
    }
    if (score > 0) scored.push({ score, entry:manifest });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id))
    .slice(0, limit)
    .map(({ entry }) => entry);
}

export function searchAssetManifests(manifests, query, options) {
  return searchCatalogEntries(manifests, query, options).map(summarizeAsset);
}

export class AssetCatalog {
  constructor({ registry } = {}) {
    this.registry = registry;
    if (!this.registry?.listManifests || typeof this.registry.getManifest !== 'function') {
      throw new TypeError('AssetCatalog requires an AssetRegistry');
    }
  }

  has(assetId) { return this.registry.has(assetId); }
  get(assetId) { return this.registry.getManifest(assetId); }
  list() { return this.registry.listManifests().map(summarizeAsset); }
  search(query, options) { return searchAssetManifests(this.registry.listManifests(), query, options); }
  summary(manifest) { return summarizeAsset(manifest); }

  resolveExisting(query, { limit = 5, assetId = null } = {}) {
    if (assetId && this.has(assetId)) {
      return { status:'found', query, assets:[this.summary(this.get(assetId))] };
    }
    const assets = this.search(query, { limit });
    if (!assets.length) return { status:'missing', query, assets:[] };
    if (assets.length > 1) return { status:'ambiguous', query, assets };
    return { status:'found', query, assets };
  }
}
