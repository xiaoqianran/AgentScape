import { parseMidi } from 'midi-file'
import { midiSustain } from '../action/pedals.mjs'

export function readMidi(bytes, title) {
  let data
  try { data = parseMidi(bytes) }
  catch { throw new Error('Could not decode MIDI. Please export a standard MIDI file.') }
  const {header, tracks} = data
  if (header.format > 1) throw new Error('Please export MIDI format 0 or 1.')
  const fps = header.framesPerSecond === 29 ? 30000/1001 : header.framesPerSecond
  const events = []
  for (const track of tracks) {
    let tick = 0
    for (const e of track) {
      tick += e.deltaTime
      if (e.deltaTime < 0 || events.length > 400000) throw new Error('Invalid or oversized MIDI.')
      events.push({...e,tick})
    }
  }
  events.sort((a,b)=>a.tick-b.tick)
  const notes = [], pedals = [], held = new Map()
  const continuousPedals=[]
  const controls = new Map([64,66,67].map(cc=>[cc,new Map()]))
  function pedal(cc,channel,value,t) {
    const channels=controls.get(cc)
    const before=Math.max(0,...channels.values())
    if(value)channels.set(channel,value)
    else channels.delete(channel)
    const after=Math.max(0,...channels.values())
    if(after===before)return
    const down=midiSustain(after)
    if(cc===64)continuousPedals.push({time:t,down:midiSustain(after,true)})
    if(midiSustain(before)===down)return
    const e=cc===64?{time:t,down}:{time:t,down,cc}
    pedals.push(e)
    if(cc!==64)continuousPedals.push(e)
  }
  let tick = 0, time = 0, seconds = .5
  function release(n, end) { n.duration = Math.max(.015, end - n.time); n.beats = Math.max(.0625, (header.ticksPerBeat ? tick/header.ticksPerBeat : end*2)-n.beat) }
  for (const event of events) {
    time += (event.tick-tick) * (fps ? 1/(fps*header.ticksPerFrame) : seconds/header.ticksPerBeat)
    tick = event.tick
    const {type, noteNumber:midi, velocity, channel, controllerType, value} = event
    if (type === 'setTempo' && event.microsecondsPerBeat > 0) seconds = event.microsecondsPerBeat/1e6
    if (channel === 9) continue
    if (midi >= 21 && midi <= 108 && (type === 'noteOn' || type === 'noteOff')) {
      const key = channel*128 + midi
      if (held.has(key)) release(held.get(key),time)
      held.delete(key)
      if (type === 'noteOn' && velocity > 0) {
        const note = {midi,time,velocity,channel,beat:header.ticksPerBeat ? tick/header.ticksPerBeat : time*2}
        notes.push(note)
        held.set(key,note)
      }
    }
    if (type === 'controller') {
      if (controls.has(controllerType)) pedal(controllerType,channel,value,time)
      if (controllerType===121) for(const cc of controls.keys())pedal(cc,channel,false,time)
    }
    if (type === 'controller' && (controllerType === 120 || controllerType === 123)) {
      for (const [key,n] of held) if (n.channel === channel) { release(n,time); held.delete(key) }
    }
  }
  for (const n of held.values()) release(n,time > n.time ? time : time+.45)
  const duration = notes.reduce((t,n)=>Math.max(t,n.time+n.duration),continuousPedals.at(-1)?.time || 0)
  for(const [cc,channels] of controls)for(const c of channels.keys())pedal(cc,c,0,Math.max(time,duration))
  return {title,composer:'MIDI',notes,pedals,continuousPedals,duration:Math.max(duration,continuousPedals.at(-1)?.time||0)}
}
