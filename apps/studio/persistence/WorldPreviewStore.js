import { optionalStorage } from '../../../foundation/browserStorage.js';
// Small, independent browser cache. A preview is never part of the world
// archive, execution authorization, or the authoritative project transaction.
export const WORLD_PREVIEW_MAX_BYTES=1024*1024;
const DATABASE='agentscape-world-previews',STORE='previews';
import {isCodeProjectId as validId} from '../../../application/native-scene/CodeProjectIdentity.js';
export function canReplaceWorldPreview(previous,next){
  return !previous||next.version>previous.version||
    (next.version===previous.version&&next.capturedAt>=previous.capturedAt);
}

export class WorldPreviewStore {
  constructor({indexedDBImpl=optionalStorage('indexedDB')}={}){
    this.indexedDB=indexedDBImpl;this.dbPromise=null;this.listeners=new Set();
  }
  open(){
    if(!this.indexedDB?.open)return Promise.resolve(null);
    if(this.dbPromise)return this.dbPromise;
    const pending=new Promise((resolve,reject)=>{
      const request=this.indexedDB.open(DATABASE,1);let blocked=false;
      request.onupgradeneeded=()=>{
        if(blocked){request.transaction.abort();return;}
        request.result.createObjectStore(STORE,{keyPath:'id'});
      };
      request.onblocked=()=>{blocked=true;reject(new Error('WORLD_PREVIEW_STORAGE_BLOCKED'));};
      request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{
        const db=request.result;
        if(blocked){db.close();return;}
        db.onversionchange=()=>{db.close();if(this.dbPromise===pending)this.dbPromise=null;};
        resolve(db);
      };
    });
    this.dbPromise=pending;
    void pending.catch(()=>{if(this.dbPromise===pending)this.dbPromise=null;});
    return pending;
  }
  async get(id){
    if(!validId(id))return null;
    const db=await this.open();if(!db)return null;
    return new Promise((resolve,reject)=>{
      const request=db.transaction(STORE,'readonly').objectStore(STORE).get(id);
      request.onsuccess=()=>resolve(request.result||null);
      request.onerror=()=>reject(request.error);
    });
  }
  subscribe(listener){this.listeners.add(listener);return ()=>this.listeners.delete(listener);}
  async put(record,{isCurrent=()=>true}={}){
    if(!validId(record?.id)||!Number.isSafeInteger(record.version)||record.version<1||
      !Number.isFinite(record.capturedAt)||!Number.isInteger(record.width)||!Number.isInteger(record.height)||
      record.width<128||record.width>1280||record.height<72||record.height>720||
      !(record.blob instanceof Blob)||!['image/webp','image/png'].includes(record.blob.type)||
      record.blob.size<1||record.blob.size>WORLD_PREVIEW_MAX_BYTES)
      throw new Error('WORLD_PREVIEW_INVALID');
    const db=await this.open();if(!db||!isCurrent())return false;
    const written=await new Promise((resolve,reject)=>{
      const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE);
      let committed=false;
      tx.oncomplete=()=>resolve(committed);
      tx.onabort=tx.onerror=()=>reject(tx.error||new Error('WORLD_PREVIEW_STORAGE_FAILED'));
      const request=store.get(record.id);
      request.onsuccess=()=>{
        try{
          if(isCurrent()&&canReplaceWorldPreview(request.result,record)){store.put(record);committed=true;}
        }catch{tx.abort();}
      };
    });
    if(written)for(const listener of this.listeners){try{listener(record.id);}catch{/* cache listeners cannot fail a committed write */}}
    return written;
  }
}
export const worldPreviewStore=new WorldPreviewStore();
