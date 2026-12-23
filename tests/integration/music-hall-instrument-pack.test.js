import { describe, expect, it } from 'vitest';
import { defaultPatch, midiTrackKey, openInstrumentPack } from '../../examples/music-hall/instrument-pack.js';

function fixtureWave(name,value) {
  const bytes=Buffer.alloc(46);
  bytes.write('RIFF'); bytes.writeUInt32LE(38,4); bytes.write('WAVEfmt ',8);
  bytes.writeUInt32LE(16,16); bytes.writeUInt16LE(1,20); bytes.writeUInt16LE(1,22);
  bytes.writeUInt32LE(44100,24); bytes.writeUInt32LE(88200,28);
  bytes.writeUInt16LE(2,32); bytes.writeUInt16LE(16,34);
  bytes.write('data',36); bytes.writeUInt32LE(2,40); bytes.writeUInt16LE(value,44);
  return new File([bytes],name);
}

const manifest=zones=>new File([JSON.stringify({version:1,name:"Test",attribution:"Synthetic fixture",
  instruments:[{id:"piano",label:"Test piano",zones}]})],"manifest.json");
const zone=(file,velocityRange=[0,127])=>({file,rootMidi:60,keyRange:[59,61],velocityRange});
const note=(midi,velocity)=>({midi,velocity});
const makeContext=()=>({sampleRate:44100,decodes:[],async decodeAudioData(bytes){
  this.decodes.push(new DataView(bytes).getUint16(44,true)); return {length:1,numberOfChannels:1};
}});

describe('Music Hall local instrument pack',()=>{
  it('decodes only selected pitch/velocity assets and reuses buffers for the same score',async()=>{
    const context=makeContext();
    const pack=await openInstrumentPack([manifest([zone('quiet.wav',[0,55]),zone('loud.wav',[56,127])]),
      fixtureWave('quiet.wav',10),fixtureWave('loud.wav',20)],context);
    expect(context.decodes).toEqual([]);
    const low=note(60,.35), high=note(61,.8), missing=note(78,.8);
    const first=await pack.prepare([high,missing],()=> 'piano');
    expect(context.decodes).toEqual([20]);
    expect(first.prepared.get("piano")[0].velocityRange).toEqual([56,127]);
    expect([...first.covered]).toEqual([high]);
    const next=await pack.prepare([low,high],()=> 'piano');
    expect(context.decodes).toEqual([20,10]);
    expect(next.prepared.get("piano")).toHaveLength(2);
  });

  it('does not decode after cancellation or accept invalid wave files and unsafe paths',async()=>{
    const context=makeContext(), valid=fixtureWave('ok.wav',5);
    const pack=await openInstrumentPack([manifest([zone("ok.wav")]),valid],context);
    await expect(pack.prepare([note(60,.4)],()=> 'piano',()=>false)).rejects.toMatchObject({name:"AbortError"});
    const malformed=await openInstrumentPack([manifest([zone("bad.wav")]),new File(["not-a-wave"],"bad.wav")],context);
    await expect(malformed.prepare([note(60,.4)],()=> 'piano')).rejects.toThrow(/PCM WAV/);
    await expect(openInstrumentPack([manifest([zone("../ok.wav")]),valid],context)).rejects.toThrow(/WAV/);
    expect(context.decodes).toEqual([]);
  });

  it('routes drum notes separately and keeps MIDI ports in track identity',()=>{
    expect(defaultPatch({percussion:true,program:42})).toBe('drums');
    expect(defaultPatch({program:42})).toBe('cello');
    expect(defaultPatch({program:73})).toBe('flute');
    expect(midiTrackKey({track:1,port:2,channel:9,program:0})).not.toBe(
      midiTrackKey({track:1,port:3,channel:9,program:0}));
  });
});
