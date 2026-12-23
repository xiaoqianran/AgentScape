import { parseMidi } from 'midi-file';

const PLAYABLE_BYTES = 8 * 1024 * 1024;
const DEFAULT_TEMPO = 500000; // Microseconds per quarter note at 120 BPM.
const DRUM_CHANNEL = 9; // MIDI channels and program numbers are zero-based internally.

export function readMidi(bytes) {
  const data = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes;
  if (data?.length > PLAYABLE_BYTES) throw new Error('MIDI 文件超过 8 MiB 上限');
  let parsed;
  try {
    parsed = parseMidi(data);
  } catch {
    throw new Error('无法读取 MIDI 文件');
  }

  const {header, tracks} = parsed;
  if (header.format !== 0 && header.format !== 1) throw new Error('只支持 MIDI 格式 0 和 1');
  if (tracks.length !== header.numTracks || (header.format === 0 && tracks.length !== 1)) {
    throw new Error('MIDI 轨道数量无效');
  }
  const fps = header.framesPerSecond === 29 ? 30000 / 1001 : header.framesPerSecond;
  const fixedTick = header.framesPerSecond ? 1 / (fps * header.ticksPerFrame) : null;
  let secondsPerTick = fixedTick ?? DEFAULT_TEMPO / (header.ticksPerBeat * 1e6);
  if (!Number.isFinite(secondsPerTick) || secondsPerTick <= 0) throw new Error('MIDI 时间基准无效');

  const names = tracks.map(events=>events.find(event=>event.type==='trackName')?.text ?? '');
  const timeline = [];
  let endTick = 0;
  tracks.forEach((events,track)=>{
    let tick = 0;
    let port = 0;
    for (const event of events) {
      tick += event.deltaTime;
      if (!Number.isSafeInteger(tick) || tick<0) throw new Error('MIDI 时间戳无效');
      if (event.type==='portPrefix') port = event.port;
      if (event.type==='setTempo' || event.type==='programChange' ||
          event.type==='noteOn' || event.type==='noteOff' ||
          (event.type==='controller' && event.controllerType===64)) {
        timeline.push({tick,track,port,event});
      }
    }
    endTick = Math.max(endTick,tick);
  });
  // Preserve the source order within each track. At the same tick, order by track.
  timeline.sort((a,b)=>a.tick-b.tick || a.track-b.track);

  const notes = [];
  const channels = new Map();
  const finish = (note,time)=>{ note.duration = time-note.time; };
  let ticks = 0;
  let time = 0;
  for (const {tick,track,port,event} of timeline) {
    time += (tick-ticks)*secondsPerTick;
    ticks = tick;
    if (event.type==='setTempo') {
      if (fixedTick===null && event.microsecondsPerBeat>0) {
        secondsPerTick = event.microsecondsPerBeat/(header.ticksPerBeat*1e6);
      }
      continue;
    }
    const channel = event.channel;
    if (channel<0 || channel>15) continue;
    const percussion = channel===DRUM_CHANNEL;
    const key = port*16+channel;
    if (!channels.has(key)) channels.set(key,{program:0,sustain:false,pressed:new Map(),held:[]});
    const state = channels.get(key);
    if (event.type==='programChange') {
      state.program = event.programNumber;
    } else if (event.type==='controller') {
      if (percussion) continue;
      state.sustain = event.value>=64;
      if (!state.sustain) {
        for (const note of state.held) finish(note,time);
        state.held.length = 0;
      }
    } else if (event.type==='noteOn' && event.velocity>0) {
      const midi = event.noteNumber;
      if (midi<0 || midi>127 || event.velocity>127) continue;
      const note = {time,track,trackName:names[track],port,channel,program:state.program,percussion,
                    midi,velocity:event.velocity/127};
      notes.push(note);
      if (!state.pressed.has(midi)) state.pressed.set(midi,{notes:[],head:0});
      state.pressed.get(midi).notes.push(note);
    } else {
      const pressed = state.pressed.get(event.noteNumber);
      if (!pressed) continue;
      const note = pressed.notes[pressed.head++];
      if (pressed.head===pressed.notes.length) state.pressed.delete(event.noteNumber);
      if (state.sustain) state.held.push(note);
      else finish(note,time);
    }
  }
  // A file may never lift its pedal or release a key. Do not leak its notes.
  const end = time+(endTick-ticks)*secondsPerTick;
  for (const state of channels.values()) {
    for (const note of state.held) finish(note,end);
    for (const pressed of state.pressed.values()) {
      for (let i=pressed.head;i<pressed.notes.length;i++) finish(pressed.notes[i],end);
    }
  }
  const playable = notes.filter(note=>note.duration>0);
  if (!playable.length) throw new Error('文件中没有可演奏的音符');
  return playable;
}

export function playMidi(notes, instrument, clock, onEnd) {
  const origin = clock.currentTime + 0.05;
  const voices = new Map();
  const route = typeof instrument==='function' ? instrument : null;
  let index = 0;
  let timer;
  let stopped = false;
  function stop() {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    for (const voice of voices.keys()) voice.stop();
    voices.clear();
  }
  function tick() {
    if (stopped) return;
    const now = clock.currentTime;
    for (const [voice,end] of voices) if (end<=now) voices.delete(voice);
    while (index<notes.length && origin+notes[index].time<=now+0.15) {
      const note = notes[index++];
      const end = origin+note.time+note.duration;
      if (end<=now) continue;
      const player = route ? route(note) : instrument;
      if (!player) continue;
      const startAt = Math.max(now,origin+note.time);
      const options = {
        gain:note.velocity*0.25,
        duration:end-startAt,startAt
      };
      const voice = player.play(route
        ? {...options,midi:note.midi,velocity:note.velocity}
        : {...options,frequency:440*2**((note.midi-69)/12)});
      if (voice?.stop) voices.set(voice,end);
    }
    if (index===notes.length && !voices.size) {
      stop();
      onEnd?.();
    }
  }
  function advance() {
    try {
      tick();
    } catch (error) {
      stop();
      throw error;
    }
  }
  timer = setInterval(advance,40);
  advance();
  return stop;
}
