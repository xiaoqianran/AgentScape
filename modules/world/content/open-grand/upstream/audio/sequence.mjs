import {approach,resetTime,repeatApproach} from '../action/action.mjs'
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n))
export const KEY=0,HIT=1,UP=2,PEDAL=3
// Transfer one contiguous buffer for a long score instead of deserializing
// thousands of small arrays on the audio thread. Keep all four doubles,
// including sub-sample times, and leave extended live gestures untouched.
export function packEvents(events){
  if(events.length<256)return events
  const table=new Float64Array(events.length*4)
  for(let i=0;i<events.length;i++){
    const e=events[i]
    if(e.length!==4)return events
    table[4*i]=e[0];table[4*i+1]=e[1];table[4*i+2]=e[2];table[4*i+3]=e[3]
  }
  return {table,length:events.length}
}
// Score times are string onsets. The finger must begin *before* those times.
// The acoustic and visible paths consume the same plan.
export function plan(score,tempo=1,continuous=false){
  const events=[],strokes=[],last=new Map()
  for(const n of score.notes){
    const midi=n.midi,velocity=clamp(Math.round(n.velocity),1,127)
    const time=n.time/tempo,end=time+n.duration/tempo
    let p=approach(velocity),from=0
    const old=last.get(midi)
    if(old && time-p.delay<old.end+.074){
      if(time<old.time+.014){
        old.end=Math.max(old.end,end)
        continue
      }
      old.end=Math.min(old.end,Math.max(old.time+.006,time-p.delay-resetTime))
      const repeat=repeatApproach(midi,velocity,time,old)
      if(repeat){p=repeat;from=p.initialKey}
      // Imported performances can demand impossible same-key repetitions.
      // In that case preserve the sounding event, and flag the approximation.
      else old.fastRepeat=true
    }
    const start=time-p.delay
    const event={midi,velocity,start,time,end,from,delay:p.delay,pickup:p.pickup,speed:p.speed}
    last.set(midi,event);strokes.push(event)
  }
  for(const e of strokes){
    events.push([e.start+e.pickup,KEY,e.midi,0],[e.time,HIT,e.midi,e.speed],[e.end,UP,e.midi,0])
  }
  const tracks={64:[],66:[],67:[]}
  const pedalEvents=continuous&&score.continuousPedals||score.pedals
  for(const {time,down,cc=64} of pedalEvents) {
    if(!tracks[cc])continue
    const t=time/tempo
    tracks[cc].push({time:t,down})
    events.push([t,PEDAL,cc,+down])
  }
  events.sort((a,b)=>a[0]-b[0]||b[1]-a[1])
  strokes.sort((a,b)=>a.start-b.start)
  let latest=0
  for(const s of strokes){
    latest=Math.max(latest,s.end)
    s.latestEnd=latest
  }
  // Capture only the dampers already lifted at a sostenuto downstroke.
  if(tracks[66].length){
    const held=new Set()
    let i=0
    for(const [,kind,n,v] of events){
      if(kind===PEDAL&&n===66)tracks[66][i++].captured=v?new Set(held):new Set()
      if(kind===KEY||kind===HIT)held.add(n)
      if(kind===UP)held.delete(n)
    }
  }
  return {performanceID:score.performanceID,continuous,events,strokes,pedals:tracks[64],tracks,duration:score.duration/tempo,tempo}
}
export function atOrBefore(list,t,field='time'){
  let l=0,r=list.length
  while(l<r){const m=(l+r)>>>1;if(list[m][field]<=t)l=m+1;else r=m}
  return l-1
}
// Fixed listening gain. Reserve the top of the dial for quiet material.
// The default leaves space for fortissimo chords without gain reduction.
export function playerGain(volume){
  const x=clamp(volume/100,0,1)
  return x*(.25+.53*x**5)
}
export const settings={hall:2,concert:false,voice:0,mix:.38,mechanical:0,gain:playerGain(76)}

// The acoustic study's original room remains the reference point of the
// piano's dial. Above it the audience pair gets an extra reflected return.
export const concertPreset={...settings,mix:1,sustain:.10}
export const reflectionDelay=.043
export const reflectionLevel=mix=>Math.max(0,mix-settings.mix)*.45
