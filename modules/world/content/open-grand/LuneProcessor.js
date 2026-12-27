import {makeEngine} from './Performance.js';
import {KEY,HIT,UP} from './upstream/audio/sequence.mjs';
import {approach} from './upstream/action/action.mjs';

class LuneProcessor extends AudioWorkletProcessor {
  constructor({processorOptions:{module,parameters,value}}) {
    super();
    const e=this.engine=makeEngine(module,parameters,sampleRate,value);
    this.running=false;this.closed=false;this.pauseLeft=undefined;this.report=false;
    this.port.onmessage=({data})=>{
      if(data.kind==='dispose'){this.closed=true;return;}
      if(data.kind==='stop'){e.clear(true,this.pauseLeft);this.pauseLeft=undefined;this.running=false;this.when=0;return;}
      if(data.kind==='pause'){
        this.pauseLeft=this.running?e.fade:0;
        return;
      }
      if(data.kind==='release'){
        e.live=e.live.filter(q=>q[2]!==data.midi);
        e.send([[0,UP,data.midi,0]]);this.pauseLeft=undefined;this.running=true;return;
      }
      if(data.kind==='strike'){
        const p=approach(data.velocity),t=Math.max(0,data.startAt-currentTime);
        e.send([[Math.max(0,t-p.delay+p.pickup),KEY,data.midi,0],[t,HIT,data.midi,p.speed],[t+data.duration,UP,data.midi,0]]);
        this.pauseLeft=undefined;this.running=true;this.report=true;return;
      }
      if(data.kind==='play'){
        if(data.resume){e.fadeIn=e.fade-(this.pauseLeft??e.fade);}
        else{e.scheduleFrom(data.events,data.start,data.state);e.apply(data.value);}
        this.id=data.id;this.pauseLeft=undefined;this.when=data.origin;this.running=true;this.report=true;
        this.port.postMessage({kind:'anchor',id:data.id,pos:e.clock/sampleRate,context:Math.max(currentTime,this.when)});
      }
    };
    this.port.postMessage({kind:'ready'});
  }
  process(_,outputs) {
    if(this.closed)return false;
    const e=this.engine;
    if(!this.running&&e.cross>=e.fade)return true;
    const [l,r]=outputs[0];
    const skip=Math.max(0,Math.round(((this.when||0)-currentTime)*sampleRate));
    if(skip>=l.length)return true;
    this.when=0;
    e.render(l,r,skip,l.length-skip);
    if(this.pauseLeft!==undefined){
      for(let i=skip;i<l.length;i++){
        const t=this.pauseLeft/e.fade,w=t*t*(3-2*t);
        l[i]*=w;r[i]*=w;if(this.pauseLeft)this.pauseLeft--;
      }
      if(!this.pauseLeft&&this.running){
        this.running=false;
        this.port.postMessage({kind:'paused',id:this.id,pos:e.clock/sampleRate});
      }
    }
    if(this.report){
      let peak=0;for(let i=skip;i<l.length;i++)peak=Math.max(peak,Math.abs(l[i]),Math.abs(r[i]));
      if(peak>.00001){this.report=false;this.port.postMessage({kind:'signal',peak});}
    }
    if(e.index>=e.schedule.length&&!e.live.length&&e.quiet())this.running=false;
    return true;
  }
}
registerProcessor('agentscape-lune-physical',LuneProcessor);
