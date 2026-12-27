import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { AudioSystem } from '../../modules/world/runtime/systems/AudioSystem.js';
import { EntityCapabilityRegistry } from '../../modules/world/runtime/EntityCapabilityRegistry.js';

function createAudioFixture() {
  const calls = [];
  const node = () => ({
    connect(target) { calls.push(['connect', target]); },
    disconnect() { calls.push(['disconnect']); },
  });
  const oscillator = () => ({
    type: 'sine', frequency: { setValueAtTime() {} },
    connect(target) { calls.push(['oscillator-connect', target]); }, disconnect() { calls.push(['oscillator-disconnect']); },
    start(time) { calls.push(['start', time]); }, stop(time) { calls.push(['stop', time]); }, onended: null,
  });
  const context = { currentTime: 10, createOscillator: oscillator, createGain: () => ({ gain: { setValueAtTime() {}, linearRampToValueAtTime() {} }, connect(target) { calls.push(['gain-connect', target]); }, disconnect() { calls.push(['gain-disconnect']); } }) };
  const listener = { context, getInput: () => node() };
  context.createPanner = () => ({ ...node(), setPosition(...xyz) { calls.push(['position', ...xyz]); }, setOrientation() {} });
  const sampleSources = [];
  context.createBufferSource = () => {
    const source = { ...node(), playbackRate:{ setValueAtTime(rate, at) { calls.push(['rate', rate, at]); } },
      start(time) { calls.push(['sample-start', time]); }, stop(time) { calls.push(['sample-stop', time]); },
      disconnect() { calls.push(['sample-disconnect']); } };
    sampleSources.push(source);
    return source;
  };
  return { listener, calls, sampleSources };
}

describe('AudioSystem', () => {
  it('registers a host-owned spatial emitter and schedules a one-shot note', () => {
    const registry = new EntityCapabilityRegistry();
    const object = new THREE.Group();
    registry.register({ id: 'bell', object, phase: 'visual-mounted' });
    const fixture = createAudioFixture();
    const audio = new AudioSystem({ entities: registry, ...fixture });
    audio.registerEmitter('bell', object, { refDistance: 4 });
    const note = audio.scheduleNote('bell', { frequency: 440, duration: 0.5 });

    expect(object.children).toHaveLength(1);
    expect(registry.get('bell')).toMatchObject({ phase: 'audio-registered', capabilities: ['audio-emitter'] });
    expect(note.entityId).toBe('bell');
    expect(fixture.calls).toEqual(expect.arrayContaining([['start', 10], ['stop', 10.5]]));

    object.position.set(2,3,4);
    object.updateMatrixWorld(true);
    expect(fixture.calls).toContainEqual(['position',2,3,4]);
    const disconnect = vi.spyOn(object.children[0].gain,'disconnect');
    audio.scheduleNote('bell',{frequency:880});
    audio.dispose();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(audio.notes.size).toBe(0);
    expect(object.children).toHaveLength(0);
    expect(registry.get('bell')).toMatchObject({ phase: 'visual-mounted', capabilities: [] });
    expect(() => audio.scheduleNote('bell', { frequency: 440 })).toThrow(expect.objectContaining({ code: 'AUDIO_RUNTIME_DISPOSED' }));
  });

  it('rejects a missing emitter and invalid note without creating nodes', () => {
    const registry = new EntityCapabilityRegistry();
    registry.register({ id: 'object', object: new THREE.Group() });
    const fixture = createAudioFixture();
    const audio = new AudioSystem({ entities: registry, ...fixture });
    expect(() => audio.scheduleNote('object', { frequency: 440 })).toThrow(expect.objectContaining({ code: 'AUDIO_EMITTER_NOT_FOUND' }));
    expect(() => audio.registerEmitter('object')).not.toThrow();
    expect(() => audio.scheduleNote('object', { frequency: -1 })).toThrow(expect.objectContaining({ code: 'AUDIO_NOTE_INVALID' }));
  });
});


it('preserves independent world mixes and rejects invalid emitter configuration before allocation',()=>{
  const entities=new EntityCapabilityRegistry();
  entities.register({id:'bell',object:new THREE.Group()});
  const first=new AudioSystem({entities,...createAudioFixture()});
  const second=new AudioSystem({entities:new EntityCapabilityRegistry(),...createAudioFixture()});
  expect(()=>first.registerEmitter('bell',undefined,{refDistance:-1})).toThrow();
  expect(first.buses.size).toBe(0);
  first.setBusVolume('voice',.25);
  second.restoreMix(first.snapshotMix());
  first.restoreMix({});
  expect(second.snapshotMix()).toEqual({voice:.25});
  first.dispose();
  second.dispose();
});

it('reclaims the oldest scheduled voice and releases the remaining budget on close',()=>{
  const entities=new EntityCapabilityRegistry();
  entities.register({id:'keys',object:new THREE.Group()});
  const audio=new AudioSystem({entities,...createAudioFixture(),maxVoices:2});
  audio.registerEmitter('keys');
  const first=audio.scheduleNote('keys',{frequency:220});
  audio.scheduleNote('keys',{frequency:330});
  audio.scheduleNote('keys',{frequency:440});
  expect(first.stop()).toBe(false);
  expect(audio.voices.size).toBe(2);
  audio.dispose();
  expect(audio.voices.size).toBe(0);
});

it('selects the nearest root and matching velocity layer for decoded samples', () => {
  const entities = new EntityCapabilityRegistry();
  entities.register({ id:'keys', object:new THREE.Group() });
  const fixture = createAudioFixture();
  const audio = new AudioSystem({ entities, ...fixture, maxVoices:2 });
  audio.registerEmitter('keys');
  const soft = { duration:1 }, hard = { duration:1 }, high = { duration:1 };
  const bank = audio.createSampleBankInstrument('keys', [
    { buffer:soft, rootMidi:60, velocityRange:[0,63] },
    { buffer:hard, rootMidi:60, velocityRange:[64,127] },
    { buffer:high, rootMidi:72, keyRange:[66,84], velocityRange:[64,127] },
  ]);

  const first = bank.play({ midi:60, velocity:0.3 });
  bank.play({ midi:65, velocity:0.5, startAt:10.6 });
  const last = bank.trigger({ midi:67, velocity:0.8 });
  expect(fixture.sampleSources.map(source => source.buffer)).toEqual([soft, hard, high]);
  const rates = fixture.calls.filter(([kind]) => kind === 'rate');
  expect(rates[0]).toEqual(['rate', 1, 10]);
  expect(rates[1][1]).toBeCloseTo(2 ** (5 / 12));
  expect(rates[1][2]).toBe(10.6);
  expect(rates[2][1]).toBeCloseTo(2 ** (-5 / 12));
  expect(first.stop()).toBe(false);
  expect(audio.voices.size).toBe(2);
  bank.dispose();
  expect(last.stop()).toBe(false);
  expect(audio.voices.size).toBe(0);
  expect(fixture.calls.filter(([kind]) => kind === 'sample-disconnect')).toHaveLength(3);
  audio.dispose();
});

it('rejects invalid zones and missing notes without allocating voices', () => {
  const entities = new EntityCapabilityRegistry();
  entities.register({ id:'keys', object:new THREE.Group() });
  const fixture = createAudioFixture();
  const audio = new AudioSystem({ entities, ...fixture });
  audio.registerEmitter('keys');
  const buffer = { duration:1 };
  expect(() => audio.createSampleBankInstrument('keys', [{ buffer, rootMidi:128 }]))
    .toThrow(expect.objectContaining({ code:'AUDIO_SAMPLE_ZONE_INVALID' }));
  expect(() => audio.createSampleBankInstrument('keys', [{ buffer, rootMidi:60, keyRange:[62,60] }]))
    .toThrow(expect.objectContaining({ code:'AUDIO_SAMPLE_ZONE_INVALID' }));
  expect(() => audio.createSampleBankInstrument('keys', new Array(1)))
    .toThrow(expect.objectContaining({ code:'AUDIO_SAMPLE_ZONE_INVALID' }));
  expect(() => audio.createSampleBankInstrument('keys', [{ buffer, rootMidi:60, velocityRange:new Array(2) }]))
    .toThrow(expect.objectContaining({ code:'AUDIO_SAMPLE_ZONE_INVALID' }));
  expect(audio.instruments.size).toBe(0);

  const bank = audio.createSampleBankInstrument('keys', [{ buffer, rootMidi:60, keyRange:[60,60] }]);
  expect(() => bank.play({ midi:61 })).toThrow(expect.objectContaining({ code:'AUDIO_SAMPLE_ZONE_NOT_FOUND' }));
  expect(() => bank.play({ midi:60, velocity:1.1 })).toThrow(expect.objectContaining({ code:'AUDIO_NOTE_INVALID' }));
  expect(fixture.sampleSources).toHaveLength(0);
  expect(bank.play({ frequency:440 * 2 ** ((60 - 69) / 12) }).entityId).toBe('keys');
  audio.unregisterEmitter('keys');
  expect(() => bank.play({ midi:60 })).toThrow(expect.objectContaining({ code:'AUDIO_INSTRUMENT_DISPOSED' }));
  expect(audio.voices.size).toBe(0);
  audio.dispose();
});

it('continues decoding and transposing a legacy single-root sample', async () => {
  const entities = new EntityCapabilityRegistry();
  entities.register({ id:'keys', object:new THREE.Group() });
  const fixture = createAudioFixture();
  const decoded = { duration:2 };
  fixture.listener.context.decodeAudioData = async () => decoded;
  const audio = new AudioSystem({ entities, ...fixture });
  audio.registerEmitter('keys');
  const instrument = await audio.createSampleInstrument('keys', new ArrayBuffer(1), { rootMidi:69 });
  instrument.play({ frequency:880 });
  expect(fixture.sampleSources[0].buffer).toBe(decoded);
  expect(fixture.calls).toContainEqual(['rate', 2, 10]);
  audio.dispose();
});

it('owns the optional instrument output and releases it exactly once on world or emitter close',()=>{
 for(const close of ['world','emitter','explicit']){
  const entities=new EntityCapabilityRegistry();entities.register({id:'piano',object:new THREE.Group()});
  const audio=new AudioSystem({entities,...createAudioFixture()});audio.registerEmitter('piano');
  const cleaned=vi.fn(),binding=audio.attachInstrumentOutput('piano',cleaned);expect(binding.input).toBeTruthy();expect(binding.stereoInput).not.toBe(binding.input);expect(binding.stereoInput).toBe(audio.bus("sfx"));
  if(close==='emitter')audio.unregisterEmitter('piano');if(close==='explicit')binding.release();
  audio.dispose();binding.release();expect(cleaned).toHaveBeenCalledOnce();
 }
});
