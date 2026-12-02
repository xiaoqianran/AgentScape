import {readVisualChunkBytes,validateVisualSource,VISUAL_INPUT_LIMIT} from './VisualChunkSource.js';

const MiB=1024*1024;
const positive=v=>Number.isSafeInteger(v)&&v>0;
const failure=code=>Object.assign(new Error(code),{code});

// Realm-local, verified encoded content only. The cache never owns decoded
// geometry, GPU resources, credentials or a mutable consumer buffer.
export class VisualContentCache {
  #entries=new Map();
  #flights=new Map();
  #bytes=0;
  #reserved=0;
  #totals={hits:0,misses:0,coalesced:0,bypassed:0,networkLoads:0,evictions:0,failed:0,canceled:0,avoidedNetworkBytes:0,peakBytes:0};
  constructor({maxBytes=64*MiB,maxEntries=256,maxFlights=8,maxWaiters=32}={}){
    if(![maxBytes,maxEntries,maxFlights,maxWaiters].every(positive)||maxBytes>256*MiB||maxEntries>4096||maxFlights>32||maxWaiters>256)
      throw new RangeError('Invalid visual content cache configuration');
    Object.assign(this,{maxBytes,maxEntries,maxFlights,maxWaiters});
  }

  #evict(){
    const first=this.#entries.keys().next();
    if(first.done)return false;
    const data=this.#entries.get(first.value);
    this.#entries.delete(first.value);this.#bytes-=data.byteLength;this.#totals.evictions++;
    return true;
  }
  #reserve(size){
    if(size>this.maxBytes||this.#flights.size>=this.maxFlights)return false;
    while(this.#bytes+this.#reserved+size>this.maxBytes)if(!this.#evict())return false;
    this.#reserved+=size;
    this.#totals.peakBytes=Math.max(this.#totals.peakBytes,this.#bytes+this.#reserved);
    return true;
  }
  #settleSubscriber(flight,subscriber,error,data){
    if(!flight.subscribers.delete(subscriber))return;
    subscriber.signal.removeEventListener('abort',subscriber.abort);
    if(error){subscriber.reject(error);return;}
    // No shared mutable bytes: transferring or changing one result cannot
    // detach or poison another world or a cached entry.
    try{
      const copy=data.slice();
      if(subscriber.joined)this.#totals.avoidedNetworkBytes+=copy.byteLength;
      subscriber.resolve(copy);
    }catch(error){subscriber.reject(error);}
  }
  #subscribe(flight,signal,joined){
    return new Promise((resolve,reject)=>{
      const subscriber={signal,joined,resolve,reject};
      subscriber.abort=()=>{
        this.#totals.canceled++;
        this.#settleSubscriber(flight,subscriber,signal.reason||failure('VISUAL_CONTENT_CANCELED'));
        if(!flight.subscribers.size)flight.controller.abort();
      };
      flight.subscribers.add(subscriber);
      signal.addEventListener('abort',subscriber.abort,{once:true});
      if(signal.aborted)subscriber.abort();
    });
  }
  #finish(key,flight,error,data){
    if(this.#flights.get(key)!==flight)return;
    this.#flights.delete(key);this.#reserved-=flight.size;
    if(!error&&!flight.controller.signal.aborted&&flight.subscribers.size){
      while(this.#entries.size>=this.maxEntries)this.#evict();
      this.#entries.set(key,data);this.#bytes+=data.byteLength;
    }else if(!flight.controller.signal.aborted)this.#totals.failed++;
    for(const subscriber of [...flight.subscribers])
      this.#settleSubscriber(flight,subscriber,error|| (flight.controller.signal.aborted?failure('VISUAL_CONTENT_CANCELED'):null),data);
  }

  async read(source,options={}){
    const {signal,maxInputBytes=VISUAL_INPUT_LIMIT,timeoutMs=30000,requireIntegrity=false}=options;
    if(!positive(maxInputBytes)||maxInputBytes>VISUAL_INPUT_LIMIT||!positive(timeoutMs)||timeoutMs>120000)
      throw failure('VISUAL_CHUNK_INPUT_LIMIT');
    const {size,sha256}=validateVisualSource(source,{maxInputBytes,requireIntegrity});
    signal?.throwIfAborted();
    // Local data and unhashed URLs must be independently validated/read.
    if(source.data||!source.url||size==null||!sha256){
      this.#totals.bypassed++;return readVisualChunkBytes(source,options);
    }
    const key=sha256+':'+size;
    const cached=this.#entries.get(key);
    if(cached){
      this.#entries.delete(key);this.#entries.set(key,cached);this.#totals.hits++;
      const copy=cached.slice();this.#totals.avoidedNetworkBytes+=copy.byteLength;return copy;
    }
    const deadline=AbortSignal.timeout(timeoutMs);
    const combined=signal?AbortSignal.any([signal,deadline]):deadline;
    const existing=this.#flights.get(key);
    if(existing&&!existing.controller.signal.aborted&&existing.subscribers.size<this.maxWaiters){
      this.#totals.coalesced++;return this.#subscribe(existing,combined,true);
    }
    // No unbounded global waiting room. When the shared cache is saturated,
    // retain the caller's existing per-world pipeline limits and bypass.
    if(existing||!this.#reserve(size)){
      this.#totals.bypassed++;return readVisualChunkBytes(source,options);
    }
    const flight={size,controller:new AbortController(),subscribers:new Set()};
    this.#flights.set(key,flight);this.#totals.misses++;this.#totals.networkLoads++;
    const result=this.#subscribe(flight,combined,false);
    // A shared network flight is not owned by its first subscriber.
    // Each subscriber has its own deadline above; the last departure
    // aborts the flight. Keep an independent absolute upper bound as well.
    readVisualChunkBytes(source,{...options,timeoutMs:120000,signal:flight.controller.signal,requireIntegrity:true}).then(
      data=>this.#finish(key,flight,null,data),
      error=>this.#finish(key,flight,error??failure('VISUAL_CONTENT_READ_FAILED')));
    return result;
  }

  status(){
    return {scope:'realm',entries:this.#entries.size,inFlight:this.#flights.size,bytes:this.#bytes,
      reservedBytes:this.#reserved,totalBytes:this.#bytes+this.#reserved,maxBytes:this.maxBytes,maxEntries:this.maxEntries,maxFlights:this.maxFlights,...this.#totals};
  }
  clear(){
    this.#entries.clear();this.#bytes=0;
    for(const flight of this.#flights.values()){
      flight.controller.abort();
      for(const subscriber of [...flight.subscribers])this.#settleSubscriber(flight,subscriber,failure('VISUAL_CONTENT_CANCELED'));
    }
    // In-flight reservations survive clear until the actual fetch settles.
  }
}

// Browser-world switches may reuse content within the current realm.
// Server/headless callers opt in explicitly; no persistent storage or
// implicit cache shared across browser tabs / user accounts.
export const sharedVisualContentCache=new VisualContentCache();
