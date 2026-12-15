import { optionalStorage } from '../../../foundation/browserStorage.js';
import { AuthoringWorldStore } from './AuthoringWorldStore.js';
import { LocalSceneStore } from './LocalSceneStore.js';

export class RuntimeSceneStore {
  constructor({records=null,legacy=new LocalSceneStore()}={}) {
    this.storageUnavailable=!records && !optionalStorage('indexedDB');
    this.records=records ?? new AuthoringWorldStore({indexedDBImpl:optionalStorage('indexedDB'),databaseName:'agentscape-runtime-scenes'});
    this.legacy=legacy;
    this.versions=new Map();
    this.queue=Promise.resolve();
    this.names=new Map();
    this.branches=new Map();
    this.sequence=0;
    this.writer=Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('');
  }

  bindCopy(base,id) {
    this.branches.set(base,id);
    try { globalThis.sessionStorage?.setItem('agentscape.active-copy.'+base,id); }
    catch { /* In-memory binding remains valid for this tab. */ }
  }

  get key() { return this.branches.get(this.baseKey) ?? this.baseKey; }
  setKey(key) {
    const base=key.split('.conflict.')[0];
    this.baseKey=base;
    if(!this.branches.has(base)){
      try {
        const id=globalThis.sessionStorage?.getItem('agentscape.active-copy.'+base);
        if(id?.startsWith(base+'.conflict.')) this.branches.set(base,id);
      } catch { /* Session storage may be unavailable. */ }
    }
    return this;
  }

  async copies() {
    const prefix=this.baseKey+'.conflict.';
    return (await this.records.list()).filter(row=>row.id.startsWith(prefix));
  }

  selectCopy(id) {
    if(id!==this.baseKey && !id.startsWith(this.baseKey+'.conflict.')) throw new Error('WORLD_COPY_INVALID');
    this.bindCopy(this.baseKey,id);
  }

  async renameCopy(id,name,version) {
    await this.queue;
    if(!id.startsWith(this.baseKey+'.conflict.')) throw new Error('WORLD_COPY_INVALID');
    const row=await this.records.rename(id,name,version);
    if(row) { this.versions.set(id,row.version); this.names.set(id,row.name); }
  }

  async load() {
    const key=this.key;
    await this.queue;
    const record=await this.records.load(key);
    this.versions.set(key,record?.version ?? 0);
    if(record) { this.names.set(key,record.name); return record.document; }
    this.legacy.setKey(key);
    if(this.legacy.has()) return this.legacy.load();
    if(key==='agentscape.scene.autosave.monument-hall') {
      this.legacy.setKey('agentscape.scene.autosave');
      return this.legacy.load();
    }
    return null;
  }

  async originalText() {
    const key=this.key;
    const record=await this.records.load(key);
    if(record) return JSON.stringify(record.document,null,2);
    return this.legacy.storage?.getItem(key) ?? (key==='agentscape.scene.autosave.monument-hall'
      ? this.legacy.storage?.getItem('agentscape.scene.autosave') : null);
  }

  async has() { return (await this.load())!=null; }

  save(document,{reset=false}={}) {
    const base=this.baseKey;
    const write=async()=>{
      const active=this.branches.get(base) ?? base;
      const newCopy=()=>base+'.conflict.'+this.writer+'-'+(++this.sequence);
      const id=reset && active!==base ? newCopy() : active;
      if(this.storageUnavailable) throw Object.assign(new Error('IndexedDB unavailable'),{code:'PROJECT_STORAGE_UNAVAILABLE'});
      try {
        const record=await this.records.save({id,name:id!==active ? '重置副本 '+new Date().toLocaleString() : this.names.get(id),document,expectedVersion:this.versions.get(id) ?? 0});
        this.versions.set(id,record.version);
        if(id!==active){this.bindCopy(base,id);this.names.set(id,record.name);return {status:'saved',id};}
      } catch(error) {
        if(error.code==='PROJECT_STORAGE_CONFLICT'){
          const conflictId=newCopy();
          const record=await this.records.save({id:conflictId,name:'冲突副本 '+new Date().toLocaleString(),document,expectedVersion:0});
          this.versions.set(conflictId,record.version);
          this.names.set(conflictId,record.name);
          this.bindCopy(base,conflictId);
          return {status:'conflict-copy-saved',id:conflictId,name:record.name};
        }
        throw error;
      }
      return {status:'saved',id};
    };
    const result=this.queue.then(write);
    this.queue=result.catch(()=>{});
    return result;
  }
}
