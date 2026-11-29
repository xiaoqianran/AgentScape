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
  return { listener, calls };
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
