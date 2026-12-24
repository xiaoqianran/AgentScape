const clone = value => value == null ? value : structuredClone(value);

// These three v1 databases use out-of-line keys, one object store each.
export async function openAssetDatabase(indexedDB, name, storeName) {
  if (!indexedDB) return null;
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(Object.assign(new Error('Asset database open is blocked'), { code: 'ASSET_DATABASE_BLOCKED' }));
    };
    request.onupgradeneeded = () => {
      if (blocked) { request.transaction.abort(); return; }
      const db = request.result;
      if (!db.objectStoreNames.contains(storeName)) db.createObjectStore(storeName);
    };
    request.onsuccess = () => {
      if (blocked) request.result.close();
      else resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  });
}

async function useAssetDatabase(open, fallback, operation) {
  const db = await open();
  if (!db) return fallback();
  try { return await operation(db); }
  finally { db.close(); }
}

export function readAssetDatabase(open, storeName, operation, fallback) {
  return useAssetDatabase(open, fallback, db => new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const request = operation(tx.objectStore(storeName));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    tx.onabort = () => reject(tx.error || new Error('Asset database read aborted'));
  }));
}

export function writeAssetDatabase(open, storeName, operation, result, fallback) {
  return useAssetDatabase(open, fallback, db => new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    operation(tx.objectStore(storeName));
    tx.oncomplete = () => resolve(result);
    tx.onerror = tx.onabort = event => reject(tx.error || event?.target?.error || new Error('Asset database write failed'));
  }));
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

  read(operation, memoryRead) {
    return readAssetDatabase(() => this.open(), this.storeName, operation, memoryRead);
  }

  write(operation, result, memoryWrite) {
    return writeAssetDatabase(() => this.open(), this.storeName, operation, result, memoryWrite);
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
