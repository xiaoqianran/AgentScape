const DB_NAME = 'agentscape-world-authoring';
const DB_VERSION = 3;
const STORE_NAME = 'worlds';

function clone(value) {
  if (value == null) return value;
  return globalThis.structuredClone ? globalThis.structuredClone(value) : JSON.parse(JSON.stringify(value));
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed'));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('IndexedDB transaction failed'));
    transaction.onabort = () => reject(transaction.error || new Error('IndexedDB transaction aborted'));
  });
}

export class AuthoringWorldStore {
  constructor({
    indexedDBImpl = globalThis.indexedDB,
    memory = new Map(),
    now = () => new Date().toISOString(),
    databaseName = DB_NAME
  } = {}) {
    this.indexedDB = indexedDBImpl;
    this.memory = memory;
    this.now = now;
    this.databaseName = databaseName;
    this.dbPromise = null;
  }

  async open() {
    if (!this.indexedDB?.open) return null;
    if (this.dbPromise) return this.dbPromise;

    const pending = new Promise((resolve, reject) => {
      const request = this.indexedDB.open(this.databaseName, DB_VERSION);
      let blocked = false;
      request.onblocked = () => {
        blocked = true;
        reject(Object.assign(new Error('PROJECT_STORAGE_BLOCKED'), {code:'PROJECT_STORAGE_BLOCKED'}));
      };
      request.onupgradeneeded = () => {
        if (blocked) { request.transaction.abort(); return; }
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath:'id' });
        }
        const store=request.transaction.objectStore(STORE_NAME);
        if(store.indexNames.contains('metadata')) store.deleteIndex('metadata');
        store.createIndex('metadata',['updatedAt','id','name','createdAt','version']);
        store.createIndex('deleted',['deletedAt','id','deletedName','version']);
        const cursor=store.openCursor();
        cursor.onsuccess=()=>{
          const row=cursor.result;
          if(!row) return;
          if(row.value.version==null) row.update({...row.value,version:1});
          row.continue();
        };
      };
      request.onsuccess = () => {
        const db = request.result;
        if (blocked) { db.close(); return; }
        const invalidate = () => { if (this.dbPromise === pending) this.dbPromise = null; };
        db.onversionchange = () => { db.close(); invalidate(); };
        db.onclose = invalidate;
        resolve(db);
      };
      request.onerror = () => reject(request.error || new Error('Unable to open Authoring world database'));
    });

    this.dbPromise = pending;
    try { return await pending; }
    catch (error) {
      if (this.dbPromise === pending) this.dbPromise = null;
      throw error;
    }
  }

  async save({ id, name = '', document, promotions = null, expectedVersion = 0 }) {
    const worldId = String(id || '').trim();
    if (!worldId) throw new TypeError('Authoring world save requires id');
    if (!document || typeof document !== 'object') throw new TypeError('Authoring world save requires document');

    const db = await this.open();
    const tx = db?.transaction(STORE_NAME, 'readwrite');
    const store = tx?.objectStore(STORE_NAME);
    const previous = store ? await requestResult(store.get(worldId)) : this.memory.get(worldId);
    const version = previous ? previous.version ?? 1 : 0;
    if (previous?.deletedAt || expectedVersion !== version)
      throw Object.assign(new Error('PROJECT_STORAGE_CONFLICT'), {code:'PROJECT_STORAGE_CONFLICT'});
    const timestamp = this.now();
    const record = {
      id:worldId, version:version+1,
      name:String(name || worldId),
      createdAt:previous?.createdAt || timestamp,
      updatedAt:timestamp,
      document:clone(document),
      ...(promotions ? { promotions:clone(promotions) } : {})
    };

    if (!db) {
      this.memory.set(worldId, record);
      return clone(record);
    }

    store.put(record);
    await transactionDone(tx);
    return clone(record);
  }

  async rename(id, name, expectedVersion) {
    const worldId = String(id || '').trim();
    if (!worldId) throw new TypeError('Authoring world rename requires id');

    const nextName = String(name ?? '').trim();
    if (!nextName) throw new TypeError('Authoring world rename requires name');

    const previous = await this.load(worldId);
    if (!previous) return null;

    return this.save({...previous,name:nextName,expectedVersion:expectedVersion ?? previous.version ?? 1});
  }

  async load(id) {
    const worldId = String(id || '').trim();
    if (!worldId) return null;

    const db = await this.open();
    if (!db) { const value=this.memory.get(worldId); return value?.deletedAt ? null : clone(value || null); }

    const tx = db.transaction(STORE_NAME, 'readonly');
    const value = await requestResult(tx.objectStore(STORE_NAME).get(worldId));
    return value?.deletedAt ? null : clone(value || null);
  }

  async list({deleted=false}={}) {
    const db = await this.open();
    let records;

    if (!db) {
      records = [...this.memory.values()].filter(row=>Boolean(row.deletedAt)===deleted);
    } else {
      const tx = db.transaction(STORE_NAME, 'readonly');
      records=await new Promise((resolve,reject)=>{
        const rows=[];
        const cursor=tx.objectStore(STORE_NAME).index(deleted?'deleted':'metadata').openKeyCursor();
        cursor.onerror=()=>reject(cursor.error);
        cursor.onsuccess=()=>{
          if(!cursor.result)return resolve(rows);
          const [updatedAt,id,name,fourth,fifth]=cursor.result.key;
          rows.push({updatedAt,id,name,createdAt:deleted?undefined:fourth,version:deleted?fourth:fifth});
          cursor.result.continue();
        };
      });
    }

    return records
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
      .map(row=>({id:row.id,name:row.name ?? row.deletedName,createdAt:row.createdAt,updatedAt:row.updatedAt ?? row.deletedAt,version:row.version ?? 1}));
  }

  remove(id,expectedVersion) { return this.setDeleted(id,expectedVersion,true); }
  restoreDeleted(id,expectedVersion) { return this.setDeleted(id,expectedVersion,false); }

  async setDeleted(id,expectedVersion,deleted) {
    const db=await this.open();
    const tx=db?.transaction(STORE_NAME,'readwrite');
    const store=tx?.objectStore(STORE_NAME);
    const record=store ? await requestResult(store.get(id)) : this.memory.get(id);
    if(!record || Boolean(record.deletedAt)===deleted) return false;
    if(expectedVersion!==(record.version ?? 1))
      throw Object.assign(new Error('PROJECT_STORAGE_CONFLICT'),{code:'PROJECT_STORAGE_CONFLICT'});
    const version=expectedVersion+1;
    const next=deleted ? {id,version,deletedAt:this.now(),deletedName:record.name,original:record}
      : {...record.original,version,updatedAt:this.now()};
    if(store){store.put(next);await transactionDone(tx);}
    else this.memory.set(id,next);
    return true;
  }
}
