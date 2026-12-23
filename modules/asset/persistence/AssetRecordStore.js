const clone = value => value == null ? value : structuredClone(value);

// These three v1 databases use out-of-line keys, one object store each.
export async function openAssetDatabase(indexedDB, name, storeName) {
  if (!indexedDB) return null;
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(storeName)) db.createObjectStore(storeName);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export class AssetRecordStore {
  constructor(database, storeName, key, { indexedDBImpl = globalThis.indexedDB } = {}) {
    this.indexedDB = indexedDBImpl;
    this.database = database;
    this.storeName = storeName;
    this.key = key;
    this.memory = new Map();
  }

  open() { return openAssetDatabase(this.indexedDB, this.database, this.storeName); }

  async read(operation, memoryRead) {
    const db = await this.open();
    if (!db) return memoryRead();
    try {
      return await new Promise((resolve, reject) => {
        const request = operation(db.transaction(this.storeName, 'readonly').objectStore(this.storeName));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally { db.close(); }
  }

  async write(operation, result, memoryWrite) {
    const db = await this.open();
    if (!db) return memoryWrite();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(this.storeName, 'readwrite');
        operation(tx.objectStore(this.storeName));
        tx.oncomplete = resolve;
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
      return result;
    } finally { db.close(); }
  }

  async put(entry) {
    const value = clone(entry);
    const key = value[this.key];
    return this.write(store => store.put(value, key), key, () => {
      this.memory.set(key, value);
      return key;
    });
  }

  async list() {
    const values = await this.read(store => store.getAll(), () => [...this.memory.values()]);
    return (values || []).map(clone);
  }

  async delete(key) {
    return this.write(store => store.delete(key), true, () => this.memory.delete(key));
  }
}
