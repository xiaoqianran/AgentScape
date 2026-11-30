import {decodeVisualPacket,hydrateVisualPacket} from './VisualDecodePacket.js';

const failure=code=>Object.assign(new Error(code),{code});
const positive=v=>Number.isSafeInteger(v)&&v>0;

// A world owns at most decodeConcurrency workers. The pipeline already
// controls admission: no second unbounded worker task queue is necessary.
export class VisualDecodeClient {
  constructor({concurrency=1,useWorker=true,createWorker=()=>new Worker(new URL('./VisualDecodeWorker.js',import.meta.url),{type:'module'}),timeoutMs=30000}={}){
    if(!positive(concurrency)||concurrency>4||!positive(timeoutMs)||timeoutMs>120000)throw new RangeError('Invalid visual decoder configuration');
    this.createWorker=createWorker;this.timeoutMs=timeoutMs;this.concurrency=concurrency;
    this.workerEnabled=useWorker&&typeof globalThis.Worker==='function';
    this.slots=new Set();this.localJobs=new Set();this.sequence=0;this.closed=false;
    this.totals={workerDecoded:0,localDecoded:0,workerStarts:0,workerTerminations:0,canceled:0,errors:0,decodeMs:0,roundTripMs:0};
  }
  terminate(slot){
    if(!this.slots.delete(slot))return;
    slot.worker.onmessage=null;slot.worker.onerror=null;slot.worker.onmessageerror=null;
    slot.worker.terminate();this.totals.workerTerminations++;
  }
  createSlot(){
    let slot;
    try{slot={worker:this.createWorker(),pending:null};}
    catch(error){this.totals.errors++;throw error;}
    this.slots.add(slot);this.totals.workerStarts++;
    this.watchIdle(slot);
    return slot;
  }
  watchIdle(slot){
    const failed=()=>{this.totals.errors++;this.terminate(slot);};
    slot.worker.onmessage=null;slot.worker.onerror=failed;slot.worker.onmessageerror=failed;
  }
  prepare(){
    // Start one producer on the first admitted download, not on world
    // creation. Module and decoder startup can overlap network latency.
    if(!this.closed&&this.workerEnabled&&!this.slots.size){
      try{this.createSlot();}catch{/* decode will report a definitive failure */}
    }
  }
  async decode(source,signal,{coordinateSystem,metersPerUnit,maxGeometryBytes}){
    if(this.closed)throw failure('VISUAL_DECODER_CLOSED');
    signal?.throwIfAborted();
    if(!this.workerEnabled){
      if(this.localJobs.size>=this.concurrency)throw failure('VISUAL_DECODER_BUSY');
      const controller=new AbortController(),combined=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
      this.localJobs.add(controller);const start=performance.now();
      try{
        const packet=await decodeVisualPacket(source,coordinateSystem,metersPerUnit,maxGeometryBytes,combined);
        combined.throwIfAborted();
        const geometry=hydrateVisualPacket(packet,maxGeometryBytes);
        this.totals.localDecoded++;this.totals.decodeMs+=performance.now()-start;return geometry;
      }catch(error){if(combined.aborted)this.totals.canceled++;else this.totals.errors++;throw error;}
      finally{this.localJobs.delete(controller);}
    }
    let slot=[...this.slots].find(s=>!s.pending);
    if(!slot){
      if(this.slots.size>=this.concurrency)throw failure('VISUAL_DECODER_BUSY');
      slot=this.createSlot();
    }
    return new Promise((resolve,reject)=>{
      const id=++this.sequence,started=performance.now(),worker=slot.worker;
      const finish=(error,geometry,terminate=false)=>{
        if(slot.pending?.id!==id){geometry?.dispose();return;}
        clearTimeout(slot.pending.timer);signal?.removeEventListener('abort',abort);
        slot.pending=null;
        if(terminate)this.terminate(slot);else this.watchIdle(slot);
        this.totals.roundTripMs+=performance.now()-started;
        if(error){if(signal?.aborted||this.closed||error.code==='VISUAL_DECODE_CANCELED')this.totals.canceled++;else this.totals.errors++;reject(error);}
        else resolve(geometry);
      };
      const abort=()=>finish(signal?.reason||failure('VISUAL_DECODE_CANCELED'),null,true);
      slot.pending={id,abort,timer:setTimeout(()=>finish(failure('VISUAL_DECODE_TIMEOUT'),null,true),this.timeoutMs)};
      signal?.addEventListener('abort',abort,{once:true});
      worker.onerror=()=>finish(failure('VISUAL_DECODE_WORKER_FAILED'),null,true);
      worker.onmessageerror=()=>finish(failure('VISUAL_DECODE_MESSAGE_FAILED'),null,true);
      worker.onmessage=({data})=>{
        if(slot.pending?.id!==id||data?.id!==id)return;
        let geometry;
        try{
          if(data.error)throw Object.assign(new Error(data.error.message),{code:data.error.code});
          if(!Number.isFinite(data.decodeMs)||data.decodeMs<0)throw failure('VISUAL_DECODE_PACKET_INVALID');
          signal?.throwIfAborted();
          geometry=hydrateVisualPacket(data.packet,maxGeometryBytes);
          this.totals.workerDecoded++;this.totals.decodeMs+=data.decodeMs;
        }catch(error){geometry?.dispose();finish(error,null,true);return;}
        finish(null,geometry);
      };
      try{
        signal?.throwIfAborted();
        // The caller owns this one verified input copy. Transfer it rather
        // than clone it again; the pipeline still accounts for its reserved
        // encoded bytes until this operation has settled.
        const input=source.data;
        if(!(input instanceof Uint8Array)||!input.byteLength)throw failure('VISUAL_DECODE_INPUT_INVALID');
        const data=input.byteOffset===0&&input.byteLength===input.buffer.byteLength&&input.buffer instanceof ArrayBuffer?input:Uint8Array.from(input);
        worker.postMessage({id,source:{format:source.format,data},coordinateSystem,metersPerUnit,maxGeometryBytes},[data.buffer]);
      }catch(error){finish(error,null,true);}
    });
  }
  status(){return {mode:this.workerEnabled?'worker':'local',closed:this.closed,workers:this.slots.size,
    busy:[...this.slots].filter(s=>s.pending).length+this.localJobs.size,concurrency:this.concurrency,...this.totals};}
  dispose(){
    if(this.closed)return;
    this.closed=true;
    for(const slot of [...this.slots]){
      if(slot.pending)slot.pending.abort();else this.terminate(slot);
    }
    for(const controller of this.localJobs)controller.abort(failure('VISUAL_DECODE_CANCELED'));
  }
}
