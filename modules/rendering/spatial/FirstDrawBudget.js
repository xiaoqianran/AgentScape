/**
 * One cooperative first-draw budget for flat LOD and hierarchical cuts.
 * Bytes count nominal GPU payload, not driver VRAM. CPU submission feedback
 * is optional and never changes target LOD or the hard resident-byte limit.
 */
export class FirstDrawBudget {
  constructor({maxDraws,maxBytes,targetMs=null}){
    this.maxDraws=maxDraws;this.maxBytes=maxBytes;this.targetMs=targetMs;
    this.effectiveDraws=maxDraws;this.effectiveBytes=maxBytes;
    this.fastFrames=0;this.samples=0;this.lastCpuMs=null;
    this.begin();
  }
  begin(){
    this.frame={admitted:0,estimatedUploadBytes:0,oversize:false};
    this.measured=false;
    return this.frame;
  }
  admit(bytes){
    const f=this.frame;
    if(f.admitted>0&&(f.admitted>=this.effectiveDraws||f.estimatedUploadBytes+bytes>this.effectiveBytes))return false;
    f.admitted++;
    f.estimatedUploadBytes+=bytes;
    // One indivisible page can exceed the soft byte cap, but not the
    // stream's existing hard resident-memory ceiling.
    f.oversize=f.estimatedUploadBytes>this.maxBytes;
    return true;
  }
  observe(cpuMs){
    if(this.measured||!this.frame.admitted||!Number.isFinite(cpuMs)||cpuMs<0)return;
    this.measured=true;this.samples++;this.lastCpuMs=cpuMs;
    if(this.targetMs===null)return;
    if(cpuMs>this.targetMs){
      this.fastFrames=0;
      this.effectiveDraws=Math.max(1,Math.floor(this.effectiveDraws/2));
      this.effectiveBytes=Math.max(Math.ceil(this.maxBytes/4),Math.floor(this.effectiveBytes/2));
    }else if(cpuMs<this.targetMs*.75){
      if(++this.fastFrames>=3){
        this.fastFrames=0;
        this.effectiveDraws=Math.min(this.maxDraws,this.effectiveDraws+1);
        this.effectiveBytes=Math.min(this.maxBytes,this.effectiveBytes+Math.ceil(this.maxBytes/4));
      }
    }else this.fastFrames=0;
  }
  status(){
    return {targetMs:this.targetMs,effectiveDraws:this.effectiveDraws,effectiveBytes:this.effectiveBytes,
      samples:this.samples,lastCpuMs:this.lastCpuMs};
  }
}
