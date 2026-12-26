// Browser-only adapter to Open Grand's MIT Lune Physical WebAssembly ABI.
// Only this audio thread owns the solver. Events are applied at sample boundaries.
class LuneProcessor extends AudioWorkletProcessor {
  constructor({processorOptions:{module,parameters}}) {
    super();
    const w=this.w=new WebAssembly.Instance(module,{env:Math}).exports;
    if(parameters.byteLength!==w.parameterBytes())throw Error('Open Grand parameter size mismatch');
    new Uint8Array(w.memory.buffer,w.params(),parameters.byteLength).set(new Uint8Array(parameters));
    w.init(sampleRate);w.space(0); // Dry piano; spatialization belongs to AgentScape.
    this.samples=new Float32Array(w.memory.buffer);
    this.events=[];this.i=0;this.live=false;this.closed=false;
    this.port.onmessage=({data})=>{
      if(data.kind==='dispose'){this.closed=true;return;}
      if(data.kind==='stop'){this.w.reset();this.events=[];this.i=0;this.live=false;return;}
      if(data.kind==='release'){this.events=this.events.slice(this.i).filter(e=>e[2]!==data.midi);this.i=0;w.event(2,data.midi,0);return;}
      if(data.kind==='strike'){
        if(!this.live){this.frame=currentFrame;this.events=[];this.i=0;}
        const t=Math.max(0,data.startAt-this.frame/sampleRate);
        this.events=this.events.slice(this.i).concat([[t,1,data.midi,data.velocity],[t+data.duration,2,data.midi,0]]).sort((a,b)=>a[0]-b[0]);
        this.i=0;this.live=true;this.report=true;return;
      }
      if(data.kind==='play'){
        this.w.reset();this.w.space(0);
        this.events=data.events;this.i=0;this.frame=Math.round(data.origin*sampleRate);
        this.live=true;this.report=true;
      }
    };
    this.port.postMessage({kind:'ready'});
  }
  process(_,outputs) {
    if(this.closed)return false;
    if(!this.live)return true;
    const [l,r]=outputs[0];let off=0,peak=0;
    while(off<l.length) {
      const frame=currentFrame+off;
      if(frame<this.frame){off+=Math.min(l.length-off,this.frame-frame);continue;}
      while(this.i<this.events.length&&this.frame+Math.round(this.events[this.i][0]*sampleRate)<=frame){
        const e=this.events[this.i++];this.w.event(e[1],e[2],e[3]);
      }
      const next=this.i<this.events.length?this.frame+Math.round(this.events[this.i][0]*sampleRate):Infinity;
      const size=Math.min(128,l.length-off,next-frame);
      const pos=this.w.render(size)>>>2;
      for(let j=0;j<size;j++){
        const a=this.samples[pos+2*j],b=this.samples[pos+2*j+1],p=Math.max(Math.abs(a),Math.abs(b));
        const g=p>.90?(.90+(p-.90)/Math.hypot(1,(p-.90)/.085))/p:1;
        l[off+j]=g*a;r[off+j]=g*b;peak=Math.max(peak,p);
      }
      off+=size;
    }
    if(this.report&&peak>.00001){this.report=false;this.port.postMessage({kind:'signal',peak});}
    if(this.i===this.events.length&&!this.w.ringing())this.live=false;
    return true;
  }
}
registerProcessor('agentscape-lune-physical',LuneProcessor);
