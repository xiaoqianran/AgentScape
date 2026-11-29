import { Midi } from '@tonejs/midi';

export function readMidi(bytes) {
  const midi = new Midi(bytes);
  const notes = midi.tracks.flatMap(track=>track.notes.map(note=>({
    time:note.time,duration:note.duration,velocity:note.velocity,midi:note.midi
  }))).filter(note=>note.duration>0).sort((a,b)=>a.time-b.time);
  if (!notes.length) throw new Error('文件中没有可演奏的音符');
  return notes;
}

export function playMidi(notes, instrument, clock, onEnd) {
  const origin = clock.currentTime + 0.05;
  const voices = new Map();
  let index = 0;
  let timer;
  function stop() {
    clearInterval(timer);
    for (const voice of voices.keys()) voice.stop();
    voices.clear();
  }
  function tick() {
    const now = clock.currentTime;
    for (const [voice,end] of voices) if (end<=now) voices.delete(voice);
    while (index<notes.length && origin+notes[index].time<=now+0.15) {
      const note = notes[index++];
      const end = origin+note.time+note.duration;
      if (end<=now) continue;
      const startAt = Math.max(now,origin+note.time);
      const voice = instrument.play({
        frequency:440*2**((note.midi-69)/12),gain:note.velocity*0.25,
        duration:end-startAt,startAt
      });
      voices.set(voice,end);
    }
    if (index===notes.length && !voices.size) {
      stop();
      onEnd();
    }
  }
  timer = setInterval(tick,40);
  tick();
  return stop;
}
