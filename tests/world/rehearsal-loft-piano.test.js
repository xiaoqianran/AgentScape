import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createRehearsalPiano } from '../../examples/rehearsal-loft/piano.js';

function audioFixture() {
  const voices = [];
  const context={state:'running',currentTime:1,sampleRate:8000,
    decodeAudioData:vi.fn(async()=>({length:80,numberOfChannels:1}))};
  const instrument=kind=>({
    dispose:vi.fn(),
    play:vi.fn(options=>{
      const voice={entityId:'piano',stop:vi.fn()};
      voices.push({voice,options,kind});
      return voice;
    })
  });
  const sampleBank=instrument('sample-pack');
  const makeTransport=async()=>({update(){},dispose(){},pause(){},strike(midi,velocity,startAt,duration){
    const voice={entityId:'piano',stop:vi.fn()};voices.push({voice,options:{midi,velocity,startAt,duration},kind:'open-grand'});return voice.stop;
  }});
  return {voices, context, makeTransport, sampleBank,
    audio:{attachInstrumentOutput:vi.fn((id,release)=>({input:{},release})),createSampleBankInstrument:vi.fn(()=>sampleBank)}};
}

function sampleFile(folder, name, data) {
  const file=new File([data],name);
  Object.defineProperty(file,'webkitRelativePath',{value:folder+'/'+name});
  return file;
}

function samplePack() {
  const bytes=new ArrayBuffer(44+160);
  const dv=new DataView(bytes);
  dv.setUint32(0,0x52494646);dv.setUint32(4,196,true);dv.setUint32(8,0x57415645);
  dv.setUint32(12,0x666d7420);dv.setUint32(16,16,true);dv.setUint16(20,1,true);
  dv.setUint16(22,1,true);dv.setUint32(24,8000,true);dv.setUint32(28,16000,true);
  dv.setUint16(32,2,true);dv.setUint16(34,16,true);dv.setUint32(36,0x64617461);dv.setUint32(40,160,true);
  const zone={file:'c4.wav',rootMidi:60,keyRange:[59,61],velocityRange:[0,127]};
  return [sampleFile('fixture','manifest.json',JSON.stringify({
    version:1,name:'Synthetic test fixture',attribution:'No recorded samples',
    instruments:[{id:'piano',label:'Synthetic fixture package',zones:[zone]}]
  })),sampleFile('fixture','c4.wav',bytes)];
}

const run = piano => { for (let i=0;i<25;i++) piano.update(1/60); };

describe('rehearsal loft keyboard',()=>{
  it('cancels before sounding when the contact is lost',async()=>{
    const piano=createRehearsalPiano(THREE,{motionOnly:true});
    try{
      let touch=true;
      const key=piano.pressKey(60,.7,{contact:()=>touch});
      piano.update(1/60);touch=false;piano.update(1/60);
      await expect(key).rejects.toMatchObject({code:'PIANO_CONTACT_LOST'});
      expect(piano.read().lastPress).toBeNull();
      expect(piano.read().keys.every(k=>k.travel<1e-9)).toBe(true);
    }finally{piano.dispose();}
  });
  it('moves the selected key before speaking, then releases it on a pitched independent sound',async()=>{
    const piano=createRehearsalPiano(THREE,{position:[3,1.92,-2],yaw:.68});
    const {audio,context,voices,makeTransport}=audioFixture();
    const playables=piano.read().keys;
    expect(playables.map(x=>x.midi)).toEqual(Array.from({length:88},(_,i)=>i+21));
    expect(playables.filter(x=>x.black)).toHaveLength(36);
    expect(piano.seatAnchor.getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(2.21);
    const releasedPoint=piano.keyPoint(63);
    expect(piano.keyPoint(109)).toBeNull();
    expect(piano.keyPoint(63)).not.toBe(releasedPoint);
    await piano.bindAudio(audio,{context},makeTransport);
    const press=piano.pressKey(63,.8);
    expect(voices).toHaveLength(0);
    piano.update(1/60);
    expect(voices).toHaveLength(0);
    expect(piano.read().keys.find(x=>x.midi===63).travel).toBeGreaterThan(0);
    for (let i=0;i<6 && !voices.length;i++) piano.update(1/60);
    expect(voices).toHaveLength(1);
    const pressing=piano.read();
    expect(pressing.keys.find(x=>x.midi===63).travel).toBeGreaterThanOrEqual(.006);
    expect(pressing.keys.find(x=>x.midi===64).travel).toBeCloseTo(0);
    expect(piano.keyPoint(63).y).toBeLessThan(releasedPoint.y-.006);
    expect(pressing.lastPress).toMatchObject({midi:63,source:'piano',released:false,physicsVerified:false});
    expect(voices[0].options).toMatchObject({midi:63,velocity:102});
    run(piano);
    expect(await press).toMatchObject({midi:63,keyId:'piano:key:63',timbre:'open-grand',released:true});
    expect(piano.read().keys.every(x=>x.travel<1e-10)).toBe(true);
    piano.dispose();
    expect(voices[0].voice.stop).toHaveBeenCalledOnce();
  });

  it('does not play on missing audio, invalid MIDI, a blocked visual key, or cancellation',async()=>{
    const piano=createRehearsalPiano(THREE);
    const {audio,context,voices,makeTransport}=audioFixture();
    await expect(piano.pressKey(60)).rejects.toHaveProperty('code','PIANO_AUDIO_REQUIRED');
    await piano.bindAudio(audio,{context},makeTransport);
    await expect(piano.pressKey(109)).rejects.toHaveProperty('code','PIANO_NOTE_UNAVAILABLE');
    const controller=new AbortController();
    const press=piano.pressKey(60,.4,{signal:controller.signal});
    const rejected=expect(press).rejects.toHaveProperty('code','PIANO_KEY_CANCELLED');
    piano.update(1/60);
    controller.abort();
    await rejected;
    // Disable only this key's transform propagation to model a visually blocked key.
    const pivot=piano.object.getObjectByName(piano.keyIds[60]);
    pivot.updateMatrix();
    pivot.matrixAutoUpdate=false;
    const blocked=piano.pressKey(60,.4);
    const notVerified=expect(blocked).rejects.toHaveProperty('code','PIANO_KEY_TRAVEL_UNVERIFIED');
    run(piano);
    await notVerified;
    expect(piano.read().revision).toBe(0);
    expect(voices).toEqual([]);
    piano.dispose();
  });

  it('uses the existing pack validator/decoder and labels each press by its actual route',async()=>{
    const piano=createRehearsalPiano(THREE);
    const {audio,context,voices,makeTransport}=audioFixture();
    await piano.bindAudio(audio,{context},makeTransport);
    const loaded=await piano.loadSamplePack(samplePack());
    expect(loaded).toMatchObject({coverage:384,total:11264});
    expect(context.decodeAudioData).toHaveBeenCalledOnce();
    const matched=piano.pressKey(60,.4);
    const fallback=piano.pressKey(66,.7);
    run(piano);
    expect(await matched).toMatchObject({midi:60,timbre:'sample-pack'});
    expect(await fallback).toMatchObject({midi:66,timbre:'open-grand'});
    expect(voices.map(x=>[x.options.midi,x.kind])).toEqual([[60,'sample-pack'],[66,'open-grand']]);
    piano.stop();
    for (const {voice} of voices) expect(voice.stop).toHaveBeenCalledOnce();
    piano.dispose();
  });
});
