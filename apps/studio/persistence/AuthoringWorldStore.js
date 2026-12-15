import { startupRead } from '../bootstrap/startupRead.js';
const DB_NAME = 'agentscape-world-authoring';
const DB_VERSION = 3;
const STORE_NAME = 'worlds';

function clone(value) {
  if (value == null) return value;
  return globalThis.structuredClone ? globalThis.structuredClone(value) : JSON.parse(JSON.stringify(value));
}

// Hash before opening a transaction. Reuse immutable Blob handles from the
// previous revision, keeping the index and all changed bytes in one put.
const blockSize=4*1024*1024;
async function blockHash(text){
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
}
export async function prepareResourceBlocks(project){
  const chunks=[];
  if(project?.schema!=='agentscape.code-project')return chunks;
  for(const [path,resource] of Object.entries(project.resources||{})){
    const text=resource.base64;
    if(!text||text.length<blockSize)continue;
    const hashes=[];
    for(let start=0;start<text.length;start+=blockSize)
      hashes.push(await blockHash(text.slice(start,start+blockSize)));
    chunks.push({path,hashes});
  }
  return chunks;
}
export function storeResourceBlocks(record,chunks,previous){
  if(!chunks.length)return record;
  const project=record.document.project,resources={...project.resources},blocks={};
  for(const {path,hashes} of chunks){
    const resource=resources[path];
    resources[path]={...resource,base64:''};
    hashes.forEach((hash,i)=>{
      blocks[hash]??=previous?.blocks?.[hash]??new Blob([resource.base64.slice(i*blockSize,(i+1)*blockSize)]);
    });
  }
  return {...record,document:{...record.document,project:{...project,resources}},blocks,chunks};
}
export async function restoreResourceBlocks(record){
  for(const {path,hashes} of record.chunks){
    const parts=[];
    for(const hash of hashes){
      const text=await record.blocks[hash]?.text();
      if(text===undefined||await blockHash(text)!==hash)throw Error('PROJECT_BLOCK_CORRUPT');
      parts.push(text);
    }
    record.document.project.resources[path].base64=parts.join('');
  }
  delete record.chunks;
  delete record.blocks;
  return record;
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
    indexedDBImpl,
    memory = new Map(),
    now = () => new Date().toISOString(),
    databaseName = DB_NAME
  } = {}) {
    // Keep module evaluation safe without reporting blocked writes as saved.
    try { this.indexedDB = indexedDBImpl === undefined ? globalThis.indexedDB : indexedDBImpl; }
    catch (error) { this.storageError = error; }
    this.memory = memory;
    this.now = now;
    this.databaseName = databaseName;
    this.dbPromise = null;
  }

  async open() {
    if (this.storageError) throw this.storageError;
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
    const snapshot=clone(document);
    const chunks=db?await prepareResourceBlocks(snapshot.project):[];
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
      document:snapshot,
      ...(promotions ? { promotions:clone(promotions) } : {})
    };

    if (!db) {
      this.memory.set(worldId, record);
      return clone(record);
    }

    // Large structured-clone messages can exceed Chromium's IPC limit. Keep
    // metadata indexed and store the JSON-only CodeProject document as a Blob.
    let stored=storeResourceBlocks(record,chunks,previous);
    if (document.project?.schema==='agentscape.code-project') {
      const json=JSON.stringify(stored.document);
      if (json.length>=32*1024*1024)
        stored={...stored,document:new Blob([json],{type:'application/json'}),documentEncoding:'project-json-v1'};
    }
    store.put(stored);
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
    if (value?.documentEncoding==='project-json-v1') {
      value.document=JSON.parse(await value.document.text());
      delete value.documentEncoding;
      if(!value.chunks)return value;
    }
    if(value?.chunks)return restoreResourceBlocks(value);
    return value?.deletedAt ? null : clone(value || null);
  }

  async list({deleted=false}={}) {
    return startupRead(() => this.listMetadata(deleted), 10000, 'PROJECT_LIST_TIMEOUT');
  }

  async listMetadata(deleted) {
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
