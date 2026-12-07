// One stream owns one world's presentation chunks. Keys are supplied in
// priority order; retained keys never initiate work. Shared assets remain
// caller-owned. Canceled work retains its reservation until it actually ends.
const integer=(value,min=0)=>Number.isSafeInteger(value)&&value>=min;
const limit=value=>value===Infinity||integer(value,1);
export class VisualChunkStream {
  constructor({parent,load,release,concurrency=2,onError,maxChunks=Infinity,maxBytes=Infinity,maxStarts=Infinity,
    estimateBytes=()=>0,measureBytes=(_resource,key)=>estimateBytes(key),objectOf=resource=>resource}={}){
    if(!parent?.isObject3D||typeof load!=='function'||typeof release!=='function'||
       !integer(concurrency,1)||![maxChunks,maxBytes,maxStarts].every(limit))throw new RangeError('Invalid chunk stream configuration');
    Object.assign(this,{parent,load,release,concurrency,onError,maxChunks,maxBytes,maxStarts,estimateBytes,measureBytes,objectOf});
    this.pending=new Map();this.resident=new Map();this.failed=new Set();this.costs=new Map();
    this.desired=new Set();this.retained=new Set();
    this.closed=false;this.faulted=false;this.unreleasedBytes=0;this.allocatedBytes=0;
    this.mutationDepth=0;this.selectionPending=false;
    this.totals={loaded:0,evicted:0,canceled:0,discarded:0,errors:0,disposeErrors:0};
  }

  report(key,error){
    this.failed.add(key);this.totals.errors++;
    try{this.onError?.(key,error);}catch{/* diagnostic listeners never own stream progress */}
  }

  releaseResource(resource,bytes){
    if(resource==null)return;
    let failed=false;
    try{const object=this.objectOf(resource);if(object?.parent===this.parent)object.removeFromParent();}
    catch{failed=true;}
    try{this.release(resource);}catch{failed=true;}
    if(failed){
      this.faulted=true;this.unreleasedBytes+=bytes;this.totals.disposeErrors++;
    }
  }

  evict(key){
    const resource=this.resident.get(key),bytes=this.costs.get(key);
    this.resident.delete(key);this.costs.delete(key);
    // Keep the allocation charged until user/Three disposal callbacks settle.
    try{this.releaseResource(resource,bytes);}finally{this.allocatedBytes-=bytes;}
    this.totals.evicted++;
  }

  cancel(controller){
    if(!controller.signal.aborted){controller.abort();this.totals.canceled++;}
  }

  finish(key,controller,reservation,resource,error){
    // A synchronous scene event may select another cut or close the world
    // while a page is being attached. Keep ownership and budget until done.
    return this.mutate(()=>{
      const stale=()=>this.closed||this.faulted||controller.signal.aborted||!this.retained.has(key);
      let measured,charged=reservation,published=false,failure=null;
      try{
        if(resource!=null){
          try{measured=this.measureBytes(resource,key);}
          catch(cause){if(!stale())throw cause;}
          if(integer(measured)&&measured>charged){this.allocatedBytes+=measured-charged;charged=measured;}
        }
        if(stale())return;
        if(error)throw error;
        const object=this.objectOf(resource);
        if(!object?.isObject3D||object.parent||!integer(measured)||measured>reservation)
          throw new Error('VISUAL_CHUNK_RESOURCE_INVALID');
        if(stale())return;
        this.parent.add(object);
        if(stale())return;
        if(object.parent!==this.parent)throw new Error('VISUAL_CHUNK_ATTACHMENT_LOST');
        this.resident.set(key,resource);this.costs.set(key,measured);
        published=true;this.totals.loaded++;
      }catch(cause){failure=cause??new Error('VISUAL_CHUNK_RESOURCE_INVALID');}
      finally{
        if(!published&&resource!=null){
          this.releaseResource(resource,charged);
          if(!failure)this.totals.discarded++;
        }
        this.pending.delete(key);
        this.allocatedBytes-=charged;
        if(published)this.allocatedBytes+=measured;else this.costs.delete(key);
        if(failure&&!this.closed)this.report(key,failure);
      }
    });
  }

  start(key,reservation){
    const controller=new AbortController();
    this.pending.set(key,controller);this.costs.set(key,reservation);this.allocatedBytes+=reservation;
    let result;
    try{
      result=this.load(key,controller.signal);
      if(result&&typeof result.then==='function'){
        Promise.resolve(result).then(resource=>this.finish(key,controller,reservation,resource,null),
          error=>this.finish(key,controller,reservation,null,error??new Error('VISUAL_CHUNK_LOAD_FAILED')));
        return;
      }
    }catch(error){this.finish(key,controller,reservation,null,error??new Error('VISUAL_CHUNK_LOAD_FAILED'));return;}
    this.finish(key,controller,reservation,result,null);
  }

  mutate(operation){
    this.mutationDepth++;
    try{return operation();}
    finally{if(--this.mutationDepth===0)this.flushSelection();}
  }

  flushSelection(){
    if(this.mutationDepth)return;
    // Nested callbacks replace the requested selection, but cannot acquire
    // new pages while attach/release is still in progress.
    this.mutationDepth++;
    try{
      while(this.selectionPending&&!this.closed){
        this.selectionPending=false;
        this.applySelection();
      }
    }finally{this.mutationDepth--;}
  }

  update(keys,retainKeys=[]){
    if(this.closed)return this.status();
    this.desired=new Set(keys);
    this.retained=new Set([...this.desired,...retainKeys]);
    this.selectionPending=true;
    this.flushSelection();
    return this.status();
  }

  applySelection(){
    const superseded=()=>this.closed||this.selectionPending;
    for(const [key,controller] of this.pending){
      if(superseded())return;
      if(!this.retained.has(key))this.cancel(controller);
    }
    for(const key of this.resident.keys()){
      if(superseded())return;
      if(!this.retained.has(key))this.evict(key);
    }
    for(const key of this.failed)if(!this.retained.has(key))this.failed.delete(key);
    let starts=0;
    for(const key of this.desired){
      if(superseded()||this.faulted||this.pending.size>=this.concurrency||starts>=this.maxStarts||
         this.pending.size+this.resident.size>=this.maxChunks)break;
      if(this.resident.has(key)||this.pending.has(key)||this.failed.has(key))continue;
      let reservation;
      try{
        reservation=this.estimateBytes(key);
        if(!integer(reservation)||reservation>this.maxBytes)throw new RangeError('VISUAL_CHUNK_BUDGET_INVALID');
      }catch(error){this.report(key,error);continue;}
      if(superseded())return;
      if(this.allocatedBytes+this.unreleasedBytes+reservation>this.maxBytes)continue;
      starts++;this.start(key,reservation);
    }
  }

  retry(key){return this.failed.delete(key);}

  status(){
    return {closed:this.closed,faulted:this.faulted,unreleasedBytes:this.unreleasedBytes,
      desired:this.desired.size,resident:this.resident.size,pending:this.pending.size,
      residentIds:[...this.resident.keys()],pendingIds:[...this.pending.keys()],failed:[...this.failed],
      ready:!this.closed&&!this.faulted&&[...this.desired].every(key=>this.resident.has(key)),
      reservedBytes:this.allocatedBytes+this.unreleasedBytes,maxBytes:this.maxBytes,maxChunks:this.maxChunks,
      ...this.totals};
  }

  dispose(){
    if(this.closed)return;
    this.closed=true;this.selectionPending=false;this.desired.clear();this.retained.clear();
    this.mutate(()=>{
      for(const controller of this.pending.values())this.cancel(controller);
      for(const key of this.resident.keys())this.evict(key);
      this.failed.clear();
    });
  }
}
