import { AssetRecordStore } from './AssetRecordStore.js';

export class AssetManifestStore extends AssetRecordStore {
  constructor(options) { super('agentscape-asset-manifests', 'manifests', 'id', options); }
}
