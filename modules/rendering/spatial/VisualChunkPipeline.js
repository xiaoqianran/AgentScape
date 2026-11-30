// Per-world staged visual work. VisualChunkStream remains the sole owner
// of geometry reservations, scene attachment and resident resource release.
// Here we account for encoded input separately until decoding has settled.
const positive=v=>Number.isSafeInteger(v)&&v>0;
const failure=code=>Object.assign(new Error(code),{code});
export class VisualChunkPipeline {
  constructor({download,decode,releaseDecoded,measureEncoded=value=>value.data.byteLength,
    downloadConcurrency=2,decodeConcurrency=1,maxEncodedBytes,maxJobs}={}){
    if(![download,decode,releaseDecoded,measureEncoded].every(f=>typeof f==='function')||
       ![downloadConcurrency,decodeConcurrency,maxEncodedBytes,maxJobs].every(positive))
      throw new RangeError('Invalid visual pipeline configuration');
    Object.assign(this,{download,decode,releaseDecoded,measureEncoded,downloadConcurrency,decodeConcurrency,maxEncodedBytes,maxJobs});
    this.jobs=new Set();this.downloading=0;this.decoding=0;this.encodedBytes=0;
    this.closed=false;this.faulted=false;
    this.totals={downloaded:0,decoded:0,canceled:0,errors:0,disposeErrors:0,peakEncodedBytes:0,peakDownloading:0,peakDecoding:0,downloadMs:0,decodeMs:0};
  }

  load(source,signal,reservation){
    if(this.closed||this.faulted)return Promise.reject(failure('VISUAL_PIPELINE_CLOSED'));
    if(signal?.aborted)return Promise.reject(signal.reason);
    if(!positive(reservation)||reservation>this.maxEncodedBytes||this.jobs.size>=this.maxJobs)
      return Promise.reject(failure('VISUAL_PIPELINE_BUDGET'));
    return new Promise((resolve,reject)=>{
      const controller=new AbortController();
      const job={source,controller,signal,reservation,reserved:0,stage:'download-queued',resolve,reject,value:null};
      job.abort=()=>this.cancel(job,signal?.reason);
      this.jobs.add(job);signal?.addEventListener('abort',job.abort,{once:true});
      this.pump();
    });
  }

  cancel(job,reason=failure('VISUAL_PIPELINE_CANCELED')){
    if(!this.jobs.has(job)||job.controller.signal.aborted)return;
    this.totals.canceled++;job.controller.abort(reason);
    // In-flight providers may ignore the signal. Keep their permits and
    // encoded reservations until actual settlement.
    if(job.stage.endsWith('-queued'))this.finish(job,job.controller.signal.reason);
  }

  finish(job,error,value){
    if(!this.jobs.delete(job))return;
    job.signal?.removeEventListener('abort',job.abort);
    this.encodedBytes-=job.reserved;job.reserved=0;job.value=null;
    if(error){
      if(!job.controller.signal.aborted)this.totals.errors++;
      job.reject(error);
    }else job.resolve(value);
    this.pump();
  }

  startDownload(job){
    job.stage='downloading';job.reserved=job.reservation;this.encodedBytes+=job.reserved;this.downloading++;
    this.totals.peakEncodedBytes=Math.max(this.totals.peakEncodedBytes,this.encodedBytes);
    this.totals.peakDownloading=Math.max(this.totals.peakDownloading,this.downloading);
    const started=performance.now(),signal=job.controller.signal;
    Promise.resolve().then(()=>{signal.throwIfAborted();return this.download(job.source,signal);}).then(value=>{
      signal.throwIfAborted();
      const bytes=this.measureEncoded(value);
      if(!positive(bytes)||bytes>job.reserved)throw failure('VISUAL_PIPELINE_ENCODED_LIMIT');
      this.encodedBytes-=job.reserved-bytes;job.reserved=bytes;job.value=value;job.stage='decode-queued';
      this.totals.downloaded++;
    }).then(()=>{
      this.downloading--;this.totals.downloadMs+=performance.now()-started;this.pump();
    },error=>{
      this.downloading--;this.totals.downloadMs+=performance.now()-started;this.finish(job,error??failure('VISUAL_PIPELINE_DOWNLOAD_FAILED'));
    });
  }

  startDecode(job){
    job.stage='decoding';this.decoding++;
    this.totals.peakDecoding=Math.max(this.totals.peakDecoding,this.decoding);
    const started=performance.now(),signal=job.controller.signal;
    Promise.resolve().then(()=>{signal.throwIfAborted();return this.decode(job.value,signal);}).then(value=>{
      this.decoding--;this.totals.decodeMs+=performance.now()-started;
      if(signal.aborted||this.closed||this.faulted){
        try{this.releaseDecoded(value);}catch{this.faulted=true;this.totals.disposeErrors++;this.dispose();}
        this.finish(job,signal.reason||failure('VISUAL_PIPELINE_CLOSED'));
      }else{
        this.totals.decoded++;this.finish(job,null,value);
      }
    },error=>{
      this.decoding--;this.totals.decodeMs+=performance.now()-started;this.finish(job,error??failure('VISUAL_PIPELINE_DECODE_FAILED'));
    });
  }

  pump(){
    if(this.closed||this.faulted)return;
    // Prioritize decoding already downloaded inputs to release byte budget.
    for(const job of this.jobs){
      if(this.decoding>=this.decodeConcurrency)break;
      if(job.stage==='decode-queued')this.startDecode(job);
    }
    for(const job of this.jobs){
      if(this.downloading>=this.downloadConcurrency)break;
      if(job.stage==='download-queued'&&this.encodedBytes+job.reservation<=this.maxEncodedBytes)this.startDownload(job);
    }
  }

  status(){
    let queuedDownload=0,queuedDecode=0;
    for(const job of this.jobs){
      if(job.stage==='download-queued')queuedDownload++;
      if(job.stage==='decode-queued')queuedDecode++;
    }
    return {closed:this.closed,faulted:this.faulted,queuedDownload,queuedDecode,downloading:this.downloading,decoding:this.decoding,
      encodedBytes:this.encodedBytes,maxEncodedBytes:this.maxEncodedBytes,maxJobs:this.maxJobs,
      downloadConcurrency:this.downloadConcurrency,decodeConcurrency:this.decodeConcurrency,...this.totals};
  }

  dispose(){
    if(this.closed)return;
    this.closed=true;
    for(const job of [...this.jobs])this.cancel(job);
  }
}
