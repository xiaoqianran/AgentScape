import {describe,it,expect,vi} from 'vitest';
import {writeMidi} from 'midi-file';
import {loadPianoScore} from '../../apps/life/domain/music/ScoreImport.js';

const event=(deltaTime,type,extras={})=>({deltaTime,type,channel:0,...extras});
const smf=tracks=>new Uint8Array(writeMidi({header:{format:1,ticksPerBeat:480},tracks}));
const file=bytes=>({name:'exercise.mid',size:bytes.length,arrayBuffer:async()=>bytes.buffer});

describe('Open Grand local score import',()=>{
  it('keeps exact tempo, velocity, end points and pedal depth, while projecting separate staff cues',async()=>{
    const bytes=smf([
      [event(0,'setTempo',{microsecondsPerBeat:500000}),event(480,'setTempo',{microsecondsPerBeat:1000000}),event(480,'endOfTrack')],
      [event(60,'noteOn',{noteNumber:21,velocity:23}),event(180,'controller',{controllerType:64,value:92}),event(240,'noteOff',{noteNumber:21,velocity:0}),event(0,'noteOn',{noteNumber:108,velocity:115}),event(480,'noteOff',{noteNumber:108,velocity:0}),event(0,'endOfTrack')]
    ]);
    const s=await loadPianoScore(file(bytes));
    expect(s.title).toBe('exercise');expect(s.duration).toBe(1.5);
    expect(s.notes).toMatchObject([{time:.0625,duration:.4375,midi:21,velocity:23},{time:.5,duration:1,midi:108,velocity:115}]);
    expect(s.pedals.map(p=>p.down)).toEqual([92/127,0]);
    expect(s.cues).toEqual([{index:0,q:.25,time:.0625},{index:0,q:1,time:.5}]);
    expect(s.xml).toContain('<staves>2</staves>');
  });
  it('rejects broken chunks before reading their event stream, rejects tracks with no playable keys',async()=>{
    const bytes=smf([[event(0,'endOfTrack')]]);
    await expect(loadPianoScore(file(bytes))).rejects.toThrow('没有可演奏');
    bytes[18]=0xff;await expect(loadPianoScore(file(bytes))).rejects.toThrow('已截断');
  });
  it('rejects oversize before reading and rejects entity declarations',async()=>{
    const f={size:3*1024*1024,arrayBuffer:vi.fn()};await expect(loadPianoScore(f)).rejects.toThrow('2 MiB');
    expect(f.arrayBuffer).not.toHaveBeenCalled();
    const bytes=new TextEncoder().encode('<!DOCTYPE x [<!ENTITY a "b">]><score-partwise/>');
    await expect(loadPianoScore(file(bytes))).rejects.toThrow('无实体声明');
  });
});

