import { searchCatalogEntries } from '../../modules/asset/registry/AssetCatalog.js';
import { assetManifests } from '../../modules/asset/registry/manifests/index.js';
import { creativeEnvironmentEntries } from '../../modules/rendering/creative/environmentEntries.js';
import { creativeMaterialEntries } from '../../modules/asset/creative/materialEntries.js';
import { creativeAssetEntries } from '../../modules/asset/creative/assetEntries.js';
import { creativeThreeLiveKitEntries } from '../../modules/asset/creative/threeLiveKitEntries.js';
import { creativeVegetationEntries } from '../../modules/asset/creative/vegetationEntries.js';
import { creativeGeneratorEntries } from '../../modules/asset/creative/generatorEntries.js';
import { creativeRenderEntries } from '../../modules/rendering/creative/recipeEntries.js';

// Read-only discovery. Providers retain their existing execution and storage paths.
// No renderer, generator, download, or world mutation is started by discovery.
export const creativeKinds = Object.freeze(['asset', 'generator', 'effect', 'recipe']);
const external = [...creativeAssetEntries, ...creativeMaterialEntries, ...creativeEnvironmentEntries, ...creativeGeneratorEntries, ...creativeVegetationEntries, ...creativeThreeLiveKitEntries, ...creativeRenderEntries];
const ids = new Set();
for (const item of external) {
  if (!item.id || ids.has(item.id) || !creativeKinds.includes(item.kind) ||
      !item.version || !item.source?.url || !item.source?.license)
    throw new Error('Invalid creative resource: ' + item.id);
  ids.add(item.id);
}

function existingEntry(manifest, availableInWorld) {
  return {
    id: 'world-asset:' + manifest.id, kind: 'asset', assetId: manifest.id,
    type: manifest.type, label: manifest.label || manifest.id,
    description: manifest.description || '', tags: manifest.tags || [],
    aliases: manifest.aliases || [], actions: manifest.actions || [],
    source: typeof manifest.source === 'string' ? {kind:manifest.source} : manifest.source,
    usage: availableInWorld ? 'Registered world asset: use existing spawnAsset/scene add-model.' :
      manifest.source?.kind==='builtin' ? 'Built-in template. Declare builtin://'+manifest.id+' in project.objects before opening a new world; add-model is available when registered.' :
      'Existing asset template: admit via the asset module before scene add-model. Not automatically loaded in every host.'
  };
}

export function searchCreativeResources({query = '', kind, id, limit = 12} = {}, manifests) {
  if (typeof query !== 'string' || query.length > 500 ||
      (kind != null && !creativeKinds.includes(kind)) ||
      (id != null && (typeof id !== 'string' || id.length > 200)) ||
      !Number.isInteger(limit) || limit < 1 || limit > 50)
    throw new TypeError('Invalid creative catalog query');
  const assets = manifests ?? Object.values(assetManifests);
  const all = [...external, ...assets.map(manifest=>existingEntry(manifest,manifests!=null))].filter(item => !kind || item.kind === kind);
  const found = id == null ? searchCatalogEntries(all, query, {limit}) : all.filter(item => item.id === id);
  return structuredClone(found);
}
