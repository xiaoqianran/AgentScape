import {VisualChunkStream} from './spatial/VisualChunkStream.js';

// Camera distance selection for procedural chunks. All scheduling, admission,
// cancellation and release are owned by the shared VisualChunkStream.
const validInt=(v,min=0)=>Number.isSafeInteger(v)&&v>=min;
// Static descriptors permit an immutable broad phase without stale frame caches.
function selectionIndex(chunks){
  if(chunks.length<64)return {ordered:chunks,axis:null};
  let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
  for(const {x,z} of chunks){
    minX=Math.min(minX,x);maxX=Math.max(maxX,x);
    minZ=Math.min(minZ,z);maxZ=Math.max(maxZ,z);
  }
  const axis=maxX-minX>=maxZ-minZ?'x':'z';
  return {ordered:[...chunks].sort((a,b)=>a[axis]-b[axis]),axis};
}
function bound(chunks,axis,origin,delta,inclusive){
  let lo=0,hi=chunks.length;
  while(lo<hi){
    const mid=lo+Math.floor((hi-lo)/2),offset=chunks[mid][axis]-origin;
    if(offset<delta||(inclusive&&offset===delta))lo=mid+1;else hi=mid;
  }
  return lo;
}
export class VisualChunkResidency {
  constructor({parent,chunks,load,radius=48,retention=12,maxChunks=24,maxBytes=256*1024,maxConcurrent=2,maxStarts=4}={}){
    if(!Array.isArray(chunks)||typeof load!=='function')throw new TypeError('VISUAL_PARTITION_INVALID');
    if(!Number.isFinite(radius)||radius<=0||!Number.isFinite(retention)||retention<0||
       ![maxChunks,maxBytes,maxConcurrent,maxStarts].every(v=>validInt(v,1)))throw new RangeError('VISUAL_PARTITION_BUDGET_INVALID');
    Object.assign(this,{radius,retention,maxChunks,maxBytes});
    const ids=new Set();
    this.chunks=chunks.map(c=>{
      if(typeof c?.id!=='string'||!c.id||ids.has(c.id)||![c.x,c.z].every(Number.isFinite)||!validInt(c.bytes,1))
        throw new TypeError('VISUAL_CHUNK_INVALID');
      ids.add(c.id);return Object.freeze({...c});
    });
    this.index=new Map(this.chunks.map(c=>[c.id,c]));
    this.selection=selectionIndex(this.chunks);
    this.stream=new VisualChunkStream({parent,concurrency:maxConcurrent,maxChunks,maxBytes,maxStarts,
      estimateBytes:id=>this.index.get(id).bytes,
      measureBytes:resource=>typeof resource?.dispose==='function'&&validInt(resource.bytes,1)?resource.bytes:NaN,
      objectOf:resource=>resource?.object,
      load:(id,signal)=>load(this.index.get(id),{signal}),
      release:resource=>resource?.dispose?.()});
  }

  select(x,z){
    const candidates=[];
    const {resident,pending}=this.stream;
    const outerRadius=this.radius+this.retention;
    const {ordered,axis}=this.selection;
    const origin=axis==="x"?x:z;
    const start=axis?bound(ordered,axis,origin,-outerRadius,false):0;
    const end=axis?bound(ordered,axis,origin,outerRadius,true):ordered.length;
    for(let i=start;i<end;i++){
      const chunk=ordered[i];
      const dx=chunk.x-x,dz=chunk.z-z;
      if(Math.abs(dx)>outerRadius||Math.abs(dz)>outerRadius)continue;
      const distance=Math.hypot(dx,dz);
      if(distance>outerRadius)continue;
      const request=pending.get(chunk.id);
      const retained=resident.has(chunk.id)||Boolean(request&&!request.signal.aborted);
      if(distance<=this.radius+(retained?this.retention:0))
        candidates.push({chunk,priority:Math.max(0,distance-(retained?this.retention*.5:0))});
    }
    candidates.sort((a,b)=>a.priority-b.priority||(a.chunk.id<b.chunk.id?-1:a.chunk.id>b.chunk.id?1:0));
    const selected=[];
    let bytes=0;
    for(const {chunk} of candidates){
      if(selected.length>=this.maxChunks)break;
      if(bytes+chunk.bytes>this.maxBytes)continue;
      selected.push(chunk.id);bytes+=chunk.bytes;
    }
    return selected;
  }

  update(x,z){
    if(this.stream.closed)return this.status();
    if(![x,z].every(Number.isFinite))throw new TypeError('VISUAL_PARTITION_POSITION_INVALID');
    this.stream.update(this.select(x,z));
    return this.status();
  }

  retry(id){return this.stream.retry(id);}
  status(){return {...this.stream.status(),totalChunks:this.chunks.length};}
  dispose(){this.stream.dispose();}
}
