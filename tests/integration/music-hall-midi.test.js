import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeMidi } from 'midi-file';
import { playMidi, readMidi } from '../../examples/music-hall/midi.js';

function file(format, ...tracks) {
  return new Uint8Array(writeMidi({header:{format,ticksPerBeat:480},tracks})).buffer;
}

const named = text=>({deltaTime:0,type:'trackName',text});
const end = deltaTime=>({deltaTime,type:'endOfTrack'});
const on = (deltaTime,channel,noteNumber,velocity=96)=>({deltaTime,channel,noteNumber,velocity,type:'noteOn'});
const off = (deltaTime,channel,noteNumber)=>({deltaTime,channel,noteNumber,velocity:0,type:'noteOff'});
const program = (deltaTime,channel,programNumber)=>({deltaTime,channel,programNumber,type:'programChange'});
const pedal = (deltaTime,channel,value)=>({deltaTime,channel,value,controllerType:64,type:'controller'});
const tempo = (deltaTime,microsecondsPerBeat)=>({deltaTime,microsecondsPerBeat,type:'setTempo'});

describe('music hall MIDI', ()=>{
  it('retains original tracks, MIDI channel/program/velocity and percussion across tempo changes', ()=>{
    const notes=readMidi(file(1,
      [tempo(0,500000),tempo(480,1000000),end(480)],
      [named('Keys'),program(0,2,4),on(240,2,60,96),program(260,2,5),off(220,2,60),
        on(0,2,67,64),off(240,2,67),end(0)],
      [named('Drums'),on(0,9,36,127),off(120,9,36),end(0)]));
    expect(notes).toHaveLength(3);
    expect(notes[0]).toMatchObject({time:0,duration:0.125,track:2,trackName:'Drums',
      channel:9,program:0,percussion:true,midi:36,velocity:1});
    expect(notes[1]).toMatchObject({time:0.25,duration:0.75,track:1,trackName:'Keys',
      channel:2,program:4,percussion:false,midi:60,velocity:96/127});
    expect(notes[2]).toMatchObject({time:1,duration:0.5,track:1,channel:2,program:5,midi:67,velocity:64/127});
  });

  it('honors a controller-only track on its actual channel after a program change', ()=>{
    const notes=readMidi(file(1,
      [named('Pedal'),pedal(120,2,64),pedal(360,2,63),end(0)],
      [named('Keys'),program(0,2,6),on(0,2,60),program(180,2,7),off(60,2,60),end(240)],
      [named('Unrelated'),on(0,4,40),off(240,4,40),end(240)]));
    expect(notes.map(({program,duration,channel})=>({program,duration,channel}))).toEqual([
      {program:6,duration:0.5,channel:2},{program:0,duration:0.25,channel:4}
    ]);
  });

  it('closes pedal-held and key-held notes at the song end without holding drums', ()=>{
    const notes=readMidi(file(0,[pedal(0,2,127),pedal(0,9,127),on(0,2,60),on(0,9,36),
      off(120,2,60),off(0,9,36),on(120,2,64),end(240)]));
    expect(notes.map(({midi,duration})=>[midi,duration])).toEqual([[60,0.5],[36,0.125],[64,0.25]]);
  });

  it('rejects asynchronous format 2 and malformed or empty input with user-readable errors', ()=>{
    expect(()=>readMidi(file(2,[on(0,2,60),off(120,2,60),end(0)]))).toThrow('只支持 MIDI 格式 0 和 1');
    expect(()=>readMidi(new ArrayBuffer(2))).toThrow('无法读取 MIDI 文件');
    expect(()=>readMidi(file(0,[end(0)]))).toThrow('文件中没有可演奏的音符');
  });
});

describe('music hall MIDI playback', ()=>{
  afterEach(()=>vi.useRealTimers());

  function testClock() {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    return {get currentTime(){return Date.now()/1000;}};
  }
  const originNote = {time:0,duration:0.1,midi:69,velocity:0.8,track:1,channel:2,program:4,percussion:false};

  it('routes MIDI/velocity to sample banks, and stops active and pre-scheduled voices only once', ()=>{
    const clock = testClock();
    const stopA = vi.fn();
    const stopB = vi.fn();
    const a = {play:vi.fn(()=>({stop:stopA}))};
    const b = {play:vi.fn(()=>({stop:stopB}))};
    const notes = [{...originNote,duration:1},{...originNote,time:0.05,program:5}];
    const onEnd = vi.fn();
    const stop = playMidi(notes,note=>note.program===4?a:b,clock,onEnd);
    expect(a.play).toHaveBeenCalledWith({midi:69,velocity:0.8,gain:0.2,duration:1,startAt:0.05});
    expect(b.play.mock.calls[0][0]).toMatchObject({midi:69,velocity:0.8,startAt:0.1});
    stop();
    stop();
    vi.advanceTimersByTime(1000);
    expect(stopA).toHaveBeenCalledTimes(1);
    expect(stopB).toHaveBeenCalledTimes(1);
    expect(onEnd).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('preserves old single-instrument frequency signature and ends naturally', ()=>{
    const clock = testClock();
    const stopVoice = vi.fn();
    const play = vi.fn(()=>({stop:stopVoice}));
    const onEnd = vi.fn();
    playMidi([originNote],{play},clock,onEnd);
    expect(play.mock.calls[0][0]).toMatchObject({frequency:440,gain:0.2,startAt:0.05});
    expect(play.mock.calls[0][0]).not.toHaveProperty('midi');
    vi.advanceTimersByTime(200);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(stopVoice).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('can skip a muted route or a bank with no selected sample', ()=>{
    const clock = testClock();
    const onEnd = vi.fn();
    const play = vi.fn();
    const notes = [originNote,{...originNote,program:5}];
    playMidi(notes,note=>note.program===4 ? null : {play},clock,onEnd)();
    expect(play).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cleans up already-scheduled voices when one routed instrument throws', ()=>{
    const clock = testClock();
    const stopVoice = vi.fn();
    const notes = [originNote,{...originNote,program:5}];
    expect(()=>playMidi(notes,note=>note.program===4 ? {play:()=>({stop:stopVoice})}
      : {play(){throw new Error('sample unavailable');}},clock,vi.fn())).toThrow('sample unavailable');
    expect(stopVoice).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
