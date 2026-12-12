// Owns only buffers created by this pool, never Three.js attributes.
// Reservations include in-flight uploads and releases until queue settlement.
// Callers retain immutable source bytes until upload settles, and must stop
// submitting uses of a published buffer before calling its release().
const aligned=n=>Math.ceil(n/4)*4;
const COPY_DST=8;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const yieldTask=()=>globalThis.scheduler?.yield?.()??new Promise(resolve=>setTimeout(resolve,0));
const canceled=()=>new Error('GPU_UPLOAD_CANCELED');

// WebGPU validation and allocation failures are often reported asynchronously.
// Scope each synchronous GPU call separately, popping before any await so
// concurrent pools cannot interleave their error scopes.
async function checkedGpuCall(device,operation){
  if(typeof device.pushErrorScope!=='function'||typeof device.popErrorScope!=='function')return operation();
  const filters=['validation','out-of-memory','internal'];
  for(const filter of filters)device.pushErrorScope(filter);
  let failure=null,result;
  try{result=operation();}catch(error){failure=error;}
  const reports=await Promise.all(filters.map(()=>device.popErrorScope()));
  if(failure)throw failure;
  const error=reports.find(Boolean);
  if(error)throw new Error('GPU_UPLOAD_FAILED: '+error.message);
  return result;
}

export class GpuBufferUploadPool {
  constructor(device,{maxBytes,segmentBytes=4*1024*1024,yieldToMain=yieldTask}={}){
    if(!device?.queue||!positive(maxBytes)||!positive(segmentBytes)||segmentBytes%4||typeof yieldToMain!=='function')throw new RangeError('GPU_UPLOAD_CONFIG');
    Object.assign(this,{device,maxBytes,segmentBytes,yieldToMain});
    this.entries=new Set();this.reservedBytes=0;this.peakBytes=0;this.closed=false;
  }
  status(){
    return {closed:this.closed,reservedBytes:this.reservedBytes,peakBytes:this.peakBytes,entries:this.entries.size,maxBytes:this.maxBytes};
  }
  async upload(source,{usage,label='stream-buffer',signal}={}){
    if(!ArrayBuffer.isView(source)||!positive(source.byteLength)||!positive(usage))throw new TypeError('GPU_UPLOAD_SOURCE');
    if(this.closed||signal?.aborted)throw canceled();
    const bytes=new Uint8Array(source.buffer,source.byteOffset,source.byteLength);
    const size=aligned(bytes.byteLength);
    if(size>this.device.limits.maxBufferSize||this.reservedBytes+size>this.maxBytes)throw new RangeError('GPU_UPLOAD_BUDGET');
    const entry={size,buffer:null,canceled:false,done:null,releaseTask:null};
    this.entries.add(entry);this.reservedBytes+=size;this.peakBytes=Math.max(this.peakBytes,this.reservedBytes);
    const abort=()=>{entry.canceled=true;};
    signal?.addEventListener('abort',abort,{once:true});
    const check=()=>{if(this.closed||entry.canceled||signal?.aborted)throw canceled();};
    const run=async()=>{
      check();
      await checkedGpuCall(this.device,()=>{entry.buffer=this.device.createBuffer({size,usage:usage|COPY_DST,label});});
      let segments=0;
      for(let offset=0;offset<bytes.length;offset+=this.segmentBytes){
        check();
        const part=bytes.subarray(offset,Math.min(bytes.length,offset+this.segmentBytes));
        await checkedGpuCall(this.device,()=>{
          if(part.byteLength%4){
            const tail=new Uint8Array(aligned(part.byteLength));tail.set(part);
            this.device.queue.writeBuffer(entry.buffer,offset,tail);
          }else this.device.queue.writeBuffer(entry.buffer,offset,part);
        });
        segments++;
        if(offset+part.length<bytes.length)await this.yieldToMain();
      }
      await this.device.queue.onSubmittedWorkDone();
      check();
      return segments;
    };
    entry.done=Promise.resolve().then(run);
    try{
      const segments=await entry.done;
      check();
      return {buffer:entry.buffer,size,segments,release:()=>this.release(entry)};
    }catch(error){
      await this.release(entry);
      throw error;
    }finally{signal?.removeEventListener('abort',abort);}
  }
  release(entry){
    if(entry.releaseTask)return entry.releaseTask;
    entry.canceled=true;
    entry.releaseTask=(async()=>{
      // An aborted upload may have already queued writes. Keep its allocation
      // reserved until those writes settle, even if a provider rejects.
      try{await entry.done;}catch{}
      if(entry.buffer){
        try{await this.device.queue.onSubmittedWorkDone();}
        catch{/* device loss still permits resource destruction */}
        entry.buffer.destroy();
      }
      this.entries.delete(entry);this.reservedBytes-=entry.size;
    })();
    return entry.releaseTask;
  }
  dispose(){
    this.closed=true;
    return Promise.all([...this.entries].map(entry=>this.release(entry)));
  }
}
