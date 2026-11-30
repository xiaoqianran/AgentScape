// Camera-driven visual residency. This owns presentation resources only:
// no actor, collider, navigation tile, or persistent world state is modified.
const validInt=(v,min=0)=>Number.isSafeInteger(v)&&v>=min;
const fail=message=>new TypeError(message);

export class VisualChunkResidency {
  constructor({parent,chunks,load,radius=48,retention=12,maxChunks=24,maxBytes=256*1024,maxConcurrent=2,maxStarts=4}={}){
    if(!parent?.isObject3D||typeof load!=='function'||!Array.isArray(chunks))throw fail('VISUAL_PARTITION_INVALID');
    if(!Number.isFinite(radius)||radius<=0||!Number.isFinite(retention)||retention<0||
       ![maxChunks,maxBytes,maxConcurrent,maxStarts].every(v=>validInt(v,1)))throw fail('VISUAL_PARTITION_BUDGET_INVALID');
    this.parent=parent;
    this.load=load;
    this.radius=radius;
    this.retention=retention;
    this.maxChunks=maxChunks;
    this.maxBytes=maxBytes;
    this.maxConcurrent=maxConcurrent;
    this.maxStarts=maxStarts;
    const ids=new Set();
    this.chunks=chunks.map(c=>{
      if(typeof c?.id!=='string'||!c.id||ids.has(c.id)||![c.x,c.z].every(Number.isFinite)||!validInt(c.bytes,1))
        throw fail('VISUAL_CHUNK_INVALID');
      ids.add(c.id);
      return Object.freeze({...c});
    });
    this.index=new Map(this.chunks.map(c=>[c.id,c]));
    this.resident=new Map();
    this.pending=new Map();
    this.failed=new Map();
    this.desired=new Set();
    this.closed=false;
    this.faulted=false;
    this.unreleasedBytes=0;
    this.totals={loaded:0,evicted:0,canceled:0,discarded:0,errors:0,disposeErrors:0};
  }

  select(x,z){
    const candidates=[];
    for(const chunk of this.chunks){
      const distance=Math.hypot(chunk.x-x,chunk.z-z);
      const retained=this.resident.has(chunk.id)||Boolean(this.pending.get(chunk.id)&&!this.pending.get(chunk.id).controller.signal.aborted);
      if(distance<=this.radius+(retained?this.retention:0))
        candidates.push({chunk,priority:Math.max(0,distance-(retained?this.retention*.5:0))});
    }
    candidates.sort((a,b)=>a.priority-b.priority||(a.chunk.id<b.chunk.id?-1:a.chunk.id>b.chunk.id?1:0));
    const selected=new Set();
    let bytes=0;
    for(const {chunk} of candidates){
      if(selected.size>=this.maxChunks)break;
      if(bytes+chunk.bytes>this.maxBytes)continue;
      selected.add(chunk.id);
      bytes+=chunk.bytes;
    }
    return selected;
  }

  release(resource){
    if(!resource)return;
    let failed=false;
    try { if(resource.object?.parent===this.parent)this.parent.remove(resource.object); }
    catch { failed=true; }
    try { resource.dispose?.(); }
    catch { failed=true; }
    if(failed){
      // Fail closed rather than reuse a budget whose release is unverified.
      this.faulted=true;
      this.unreleasedBytes+=validInt(resource.bytes,1)?resource.bytes:0;
      this.totals.disposeErrors++;
    }
  }

  evict(id){
    const resource=this.resident.get(id);
    if(!resource)return;
    this.resident.delete(id);
    this.release(resource);
    this.totals.evicted++;
  }

  cancel(entry){
    if(entry.controller.signal.aborted)return;
    entry.controller.abort();
    this.totals.canceled++;
  }

  reservedBytes(){
    let bytes=this.unreleasedBytes;
    for(const resource of this.resident.values())bytes+=resource.bytes;
    for(const entry of this.pending.values())bytes+=entry.chunk.bytes;
    return bytes;
  }

  finish(entry,resource,error){
    const {chunk,controller}=entry;
    if(this.pending.get(chunk.id)!==entry){this.release(resource);return;}
    this.pending.delete(chunk.id);
    if(this.closed||this.faulted||controller.signal.aborted||!this.desired.has(chunk.id)){
      if(resource){this.release(resource);this.totals.discarded++;}
      return;
    }
    if(error||!resource?.object?.isObject3D||resource.object.parent||
       typeof resource.dispose!=='function'||!validInt(resource.bytes,1)||resource.bytes>chunk.bytes){
      this.release(resource);
      this.failed.set(chunk.id,error?.message||'VISUAL_CHUNK_RESOURCE_INVALID');
      this.totals.errors++;
      return;
    }
    try {
      this.parent.add(resource.object);
      this.resident.set(chunk.id,resource);
      this.totals.loaded++;
    } catch(error){
      this.release(resource);
      this.failed.set(chunk.id,String(error?.message||error));
      this.totals.errors++;
    }
  }

  start(chunk){
    const entry={chunk,controller:new AbortController(),promise:null};
    this.pending.set(chunk.id,entry);
    try{
      const output=this.load(chunk,{signal:entry.controller.signal});
      if(output&&typeof output.then==='function'){
        // Keep the reservation until even an abort-ignoring provider settles.
        entry.promise=Promise.resolve(output).then(
          resource=>this.finish(entry,resource,null),
          error=>this.finish(entry,null,error)
        );
      }else this.finish(entry,output,null);
    }catch(error){this.finish(entry,null,error);}
  }

  update(x,z){
    if(this.closed)return this.status();
    if(![x,z].every(Number.isFinite))throw fail('VISUAL_PARTITION_POSITION_INVALID');
    this.desired=this.select(x,z);
    for(const id of this.resident.keys())if(!this.desired.has(id))this.evict(id);
    for(const [id,entry] of this.pending)if(!this.desired.has(id))this.cancel(entry);
    for(const id of this.failed.keys())if(!this.desired.has(id))this.failed.delete(id);
    let starts=0;
    for(const id of this.desired){
      if(this.faulted||starts>=this.maxStarts||this.pending.size>=this.maxConcurrent)break;
      if(this.resident.has(id)||this.pending.has(id)||this.failed.has(id))continue;
      const chunk=this.index.get(id);
      if(this.resident.size+this.pending.size>=this.maxChunks||
         this.reservedBytes()+chunk.bytes>this.maxBytes)continue;
      this.start(chunk);
      starts++;
    }
    return this.status();
  }

  retry(id){
    return this.failed.delete(id);
  }

  status(){
    const failed=[...this.failed.keys()];
    const desired=[...this.desired];
    return {
      closed:this.closed,faulted:this.faulted,unreleasedBytes:this.unreleasedBytes,totalChunks:this.chunks.length,
      desired:desired.length,resident:this.resident.size,pending:this.pending.size,
      residentIds:[...this.resident.keys()],pendingIds:[...this.pending.keys()],failed,
      ready:!this.closed&&!this.faulted&&desired.every(id=>this.resident.has(id)),
      reservedBytes:this.reservedBytes(),maxBytes:this.maxBytes,maxChunks:this.maxChunks,
      ...this.totals
    };
  }

  dispose(){
    if(this.closed)return;
    this.closed=true;
    this.desired.clear();
    for(const entry of this.pending.values())this.cancel(entry);
    for(const id of this.resident.keys())this.evict(id);
    this.failed.clear();
  }
}
