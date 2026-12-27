import {Lune} from './lune.mjs'
import {mechanismFromImage} from './image.mjs'
import {HIT,KEY,UP,PEDAL,settings} from './sequence.mjs'

// One sample clock for the AudioWorklet, local fallback, WAV and tests.
export class Transport {
  constructor(synth,rate,lune,part){
    this.rate=rate
    this.lune=lune?new Lune(lune,rate):null
    this.actionOnly=part==='mechanism'
    this.synth=synth
    this.watching=false
    this.keys=new Uint8Array(128)
    this.row=[0,0,0,0]
    this.scorePedals=new Float32Array(128)
    this.pedals=new Float32Array(128)
    this.fade=Math.min(512,Math.round(rate*.007))
    this.tailL=new Float32Array(this.fade)
    this.tailR=new Float32Array(this.fade)
    this.apply(settings)
    this.clear()
  }
  apply({mix,mechanical,gain,hall=settings.hall,concert=settings.concert,voice=settings.voice},live=false){
    const {d}=this.synth
    const wasActive=this.active
    this.mechanical=mechanical
    this.lune?.apply({mix,hall,gain,voice,concert},live)
    if(!d){
      if(this.active)throw Error('Missing mechanism for active job')
      return
    }
    this.configure({mix,mechanical,gain,hall,voice,concert},live)
    if(!wasActive&&this.active&&this.clock)this.wakeMechanics()
  }
  configure({mix,mechanical,gain,hall=settings.hall,concert=settings.concert,voice=settings.voice},live=false,d=this.synth.d){
    // Keep the mechanism available for contact studies and plate motion.
    const sound=this.lune||this.actionOnly?0:1
    if(!sound)mix=0
    d.layers(sound,sound,1,sound,sound)
    d.spaceType(+hall)
    d.shiftStop(+concert)
    d.voicing(voice)
    if(live)d.liveControls(mix,mechanical,gain)
    else d.controls(mix,mechanical,gain)
  }
  // The full mechanical study is needed for the live soundboard and
  // optional action noise. Avoid a second audio-rate solve at other times.
  get active(){return !this.lune||this.watching||this.mechanical>0}
  watch(enabled){
    if(enabled&&!this.synth.d)throw Error('Missing mechanism for plate motion')
    const wasActive=this.active
    this.watching=!!enabled
    if(!wasActive&&this.active&&this.clock)this.wakeMechanics()
  }
  wakeMechanics(d=this.synth.d){
    d.reset()
    for(const cc of [64,67])d.pedal(cc,Math.max(this.pedals[cc],this.scorePedals[cc]))
    d.settleTray()
    for(let m=21;m<=108;m++){
      if(this.keys[m])d.down(m-21)
      // Never replay a mechanical attack when enabling action noise.
      const v=this.mechanical?0:this.lune.w.motion(m)
      if(v){
        d.hit(m-21,this.lune.blows[v])
        if(!this.keys[m])d.up(m-21)
      }
    }
    d.pedal(66,Math.max(this.pedals[66],this.scorePedals[66]))
  }
  block(size){
    const {d,L,R}=this.synth
    if(this.active)d.render(size)
    this.lune?.render(L,R,size,this.mechanical)
  }
  quiet(){
    return (!this.lune||(!this.lune.w.ringing()&&this.lune.silence>this.rate*.16))&&(!this.active||this.synth.d.quiet())
  }
  clear(transition=false,remaining=this.fade){
    const {d,L,R}=this.synth
    this.cross=this.fade
    this.fadeIn=0
    // Decay the old state for seven milliseconds. If a pause has already
    // faded, finish only the part left to play. Never restart a silent tail.
    if(transition&&this.clock&&remaining){
      this.cross=this.fade-remaining
      for(let i=this.cross;i<this.fade;){
        const size=Math.min(this.fade-i,128)
        this.block(size)
        for(let j=0;j<size;j++,i++){
          const a=i/this.fade,w=1-a*a*(3-2*a)
          this.tailL[i]=L[j]*w;this.tailR[i]=R[j]*w
        }
      }
    }
    d?.reset()
    if(this.lune){this.lune.w.reset();this.lune.silence=0}
    this.origin=this.clock=this.index=0
    this.scorePedals.fill(0)
    this.keys.fill(0)
    this.schedule=[]
    this.live=[]
    if(!transition)this.pedals.fill(0)
    else{
      for(const k of [64,66,67])this.pedal(k,this.pedals[k])
      d?.settleTray()
    }
  }
  pedal(cc,value){
    this.synth.d?.pedal(cc,value)
    this.lune?.event(PEDAL,cc,value)
  }
  scoreEvent(){
    const {schedule,index}=this
    if(!schedule.table)return schedule[index]
    if(index>=schedule.length)return
    const table=schedule.table,i=index*4,row=this.row
    row[0]=table[i];row[1]=table[i+1];row[2]=table[i+2];row[3]=table[i+3]
    return row
  }
  scheduleFrom(events,at=0,state=null,manual){
    // A pedal can be set before the first audio callback, or change while
    // a seek worker is reconstructing the preceding music.
    if(manual)for(const cc of [64,66,67])this.pedals[cc]=+manual[cc]||0
    this.clear(true)
    this.origin=this.clock=Math.round(at*this.rate)
    this.schedule=events
    this.prepared=!!(state&&state.rate===this.rate&&
       (state.active===false?this.lune:state.active===true&&this.synth.d&&state.memory?.byteLength===this.synth.d.memory.buffer.byteLength)&&
       (!this.lune||state.luneMemory?.byteLength===this.lune.stateBytes))
    if(this.prepared){
      // A transient, same-module snapshot from our dedicated worker.
      // The C engine uses a fixed-size memory and no external allocations.
      // Keep the host-side playhead, pedal ownership and event cursor in sync.
      if(state.active){
        const {d}=this.synth
        if(d.restore)d.restore(state.memory)
        else new Uint8Array(d.memory.buffer).set(new Uint8Array(state.memory))
      }
      this.lune?.restore(state.luneMemory)
      this.clock=state.clock;this.origin=state.origin;this.index=state.index
      this.keys.set(state.keys);this.scorePedals.set(state.scorePedals)
      this.pedals.set(state.pedals)
      if(this.lune&&this.active&&!state.active)this.wakeMechanics()
      if(manual)for(const cc of [64,66,67])this.accept([0,PEDAL,cc,+manual[cc]||0],true)
      this.fadeIn=this.fade
      return
    }
    // Initial conditions at the start of a bounded pre-roll, or a
    // fallback if dedicated workers are unavailable.
    const held=new Map(),tails=new Map(),latched=new Map()
    while(this.index<events.length){
      const [t,type,n,v]=this.scoreEvent()
      if(t>=at)break
      this.index++
      if(type===PEDAL){
        this.scorePedals[n]=v
        if(n===64&&!v)tails.clear()
        if(n===66){
          latched.clear()
          if(v)for(const [key,note] of held)latched.set(key,note)
        }
      }
      if(type===HIT){held.set(n,[t,v]);tails.delete(n)}
      if(type===UP){
        if(this.scorePedals[64]&&held.has(n))tails.set(n,held.get(n))
        held.delete(n)
      }
    }
    const d=this.synth.d
    for(const k of [64,67])this.pedal(k,Math.max(this.pedals[k],this.scorePedals[k]))
    d?.settleTray()
    if(this.scorePedals[66]){
      for(const [m,[t,v]] of latched){
        this.lune?.event(HIT,m,v*Math.max(.16,.62*Math.exp(-(at-t)*.44)))
        d?.hit(m-21,v*Math.max(.16,.62*Math.exp(-(at-t)*.44)))
        tails.delete(m)
      }
      this.pedal(66,1)
      for(const m of latched.keys())if(!held.has(m)){d?.up(m-21);this.lune?.event(UP,m,0)}
    }
    for(const [n,[t,v]] of tails)if(at-t<2.4){
      this.lune?.event(HIT,n,v*.34*Math.exp(-(at-t)*.92));this.lune?.event(UP,n,0)
      d?.hit(n-21,v*.34*Math.exp(-(at-t)*.92));d?.up(n-21)
    }
    for(const [n,[t,v]] of held) {
      this.keys[n]=1
      if(!latched.has(n)){
        const speed=v*Math.max(.23,.76*Math.exp(-(at-t)*.38))
        d?.hit(n-21,speed)
        this.lune?.event(HIT,n,speed)
      }
    }
  }
  send(events,source='keys'){
    const owner=source==='midi'?4:source==='original'?8:2
    const t=this.clock/this.rate
    for(const [offset,type,n,v,bottom,caught,checkSpeed] of events){
      // A new gesture supersedes future releases of an older live gesture.
      if(type===KEY)this.live=this.live.filter(e=>e[7]!==owner||e[2]!==n||e[1]===PEDAL)
      this.live.push([offset+t,type,n,v,bottom,caught,checkSpeed,owner])
    }
    this.live.sort((a,b)=>a[0]-b[0])
  }
  accept([,type,n,v,bottom,caught,checkSpeed,owner=2],live){
    const {d}=this.synth
    if(type===PEDAL){
      if(live)this.pedals[n]=v
      else this.scorePedals[n]=v
      this.pedal(n,Math.max(this.scorePedals[n],this.pedals[n]))
      return
    }
    const bit=live?owner:1
    if(type===KEY||type===HIT){
      this.keys[n]|=bit
      this.lune?.event(type,n,v,bit===4)
      if(!this.active)return
      if(type===KEY)d.down(n-21)
      else {
        d.hit(n-21,v)
        if(Number.isFinite(bottom))d.keybed(n-21,bottom)
        if(Number.isFinite(caught))d.backcheck(n-21,caught,checkSpeed||0)
      }
    }else if(type===UP){
      this.keys[n]&=~bit
      if(!this.keys[n]){
        if(this.active)d.up(n-21)
        this.lune?.event(UP,n,0)
      }
    }
  }
  energy(array){
    for(let i=0;i<40;i++)array[i]=this.synth.d.boardEnergy(i)
    return array
  }
  render(left,right,offset=0,n=left.length){
    const {L,R}=this.synth
    const last=offset+n
    while(offset<last){
      const s=this.scoreEvent(),q=this.live[0]
      const live=q&&(!s||q[0]<s[0]),next=live?q:s
      // Split at the same 128-frame boundaries even when a worker is
      // handed a second of audio at once. The sub-block after a pedal
      // or key change ends at the next worklet boundary on both paths.
      const untilBoundary=128-((this.clock-this.origin)&127)
      const size=Math.min(untilBoundary,last-offset,next?Math.round(next[0]*this.rate)-this.clock:128)
      if(size<=0){
        this.accept(next,live)
        if(live)this.live.shift();else this.index++
        continue
      }
      this.block(size)
      if(!this.fadeIn&&this.cross>=this.fade){
        for(let i=0;i<size;i++){left[offset+i]=L[i];right[offset+i]=R[i]}
      }else for(let i=0;i<size;i++){
        let weight=1
        if(this.fadeIn){
          const t=1-this.fadeIn--/this.fade
          weight=t*t*(3-2*t)
        }
        if(this.cross<this.fade){
          left[offset+i]=weight*L[i]+this.tailL[this.cross]
          right[offset+i]=weight*R[i]+this.tailR[this.cross++]
        }else{left[offset+i]=weight*L[i];right[offset+i]=weight*R[i]}
      }
      this.clock+=size;offset+=size
    }
  }
}

// Browser render jobs get a clean copy of the calibrated mechanism. Keep
// the large tables and the fitting calculations out of the audio thread.
export function preparedEngine({module,image,lune,part},rate){
  // A worker rendering only the musical signal doesn't need a second
  // 9 MB instrument. The interactive engine always has both available.
  const synth=part==='piano'?{d:null,L:new Float32Array(128),R:new Float32Array(128)}
    :mechanismFromImage(module,image,rate)
  return new Transport(synth,rate,lune,part)
}
