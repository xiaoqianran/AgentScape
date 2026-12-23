import { AssetRecordStore } from './AssetRecordStore.js';

export class LocalAssetLibraryStore extends AssetRecordStore {
  constructor(options) { super('agentscape-asset-library', 'entries', 'assetId', options); }

  async get(assetId) {
    const value = await this.read(store => store.get(assetId), () => this.memory.get(assetId));
    return value == null ? null : structuredClone(value);
  }
}
