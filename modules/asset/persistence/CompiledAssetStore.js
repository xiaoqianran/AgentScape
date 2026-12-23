import { openAssetDatabase, readAssetDatabase, writeAssetDatabase } from './AssetRecordStore.js';

const DB_NAME = 'agentscape-assets';
const STORE_NAME = 'compiled-glb';

export class CompiledAssetStore {
  constructor({ indexedDBImpl = globalThis.indexedDB, maxDecodeBytes = 32 * 1024 * 1024 } = {}) {
    this.indexedDB = indexedDBImpl;
    this.memory = new Map();
    this.sources = new Map();
    this.maxDecodeBytes = maxDecodeBytes;
  }

  registerSource(key, { bytes, read }) {
    if (!Number.isSafeInteger(bytes) || bytes < 0 || typeof read !== 'function' || this.sources.has(key)) throw new TypeError('Invalid compiled resource source');
    this.sources.set(key, { bytes, read });
  }

  open() { return openAssetDatabase(this.indexedDB, DB_NAME, STORE_NAME); }

  async put(key, bytes, metadata = {}) {
    const value = { bytes: bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), metadata, savedAt: new Date().toISOString() };
    return writeAssetDatabase(() => this.open(), STORE_NAME, store => store.put(value, key), key, () => {
      this.memory.set(key, value);
      return key;
    });
  }

  async get(key) {
    const source = this.sources.get(key);
    if (source) {
      if (source.bytes > this.maxDecodeBytes) throw Object.assign(new Error('ASSET_DECODE_BUDGET'), { code: 'ASSET_DECODE_BUDGET' });
      const bytes = new Uint8Array(source.bytes); let offset = 0;
      for await (const chunk of source.read()) {
        if (!(chunk instanceof Uint8Array) || offset + chunk.length > bytes.length) throw new Error('ASSET_RESOURCE_SIZE_MISMATCH');
        bytes.set(chunk, offset); offset += chunk.length;
      }
      if (offset !== bytes.length) throw new Error('ASSET_RESOURCE_SIZE_MISMATCH');
      return { bytes, metadata: { contentAddressed: true } };
    }
    const value = await readAssetDatabase(() => this.open(), STORE_NAME, store => store.get(key), () => this.memory.get(key));
    return value || null;
  }

  async has(key) { return Boolean(await this.get(key)); }

  async delete(key) {
    if (this.sources.delete(key)) return true;
    return writeAssetDatabase(() => this.open(), STORE_NAME, store => store.delete(key), true, () => this.memory.delete(key));
  }
}
