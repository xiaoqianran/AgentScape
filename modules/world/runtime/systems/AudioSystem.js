import * as THREE from 'three';
import { Instrument } from './Instrument.js';

const fail = (code, message) => Object.assign(new Error(message), { code });
const midiFrequency = midi => 440 * 2 ** ((midi - 69) / 12);
const isMidiByte = value => Number.isInteger(value) && value >= 0 && value <= 127;

function sampleRange(value) {
  if (value === undefined) return [0, 127];
  if (!Array.isArray(value) || value.length !== 2 || (!isMidiByte(value[0]) || !isMidiByte(value[1])) || value[0] > value[1]) {
    throw fail('AUDIO_SAMPLE_ZONE_INVALID', 'Invalid MIDI sample range');
  }
  return [...value];
}

function selectSample(bank, key, velocity) {
  let selected;
  let distance = Infinity;
  for (const zone of bank) {
    if (key < zone.keyRange[0] || key > zone.keyRange[1] ||
        velocity < zone.velocityRange[0] || velocity > zone.velocityRange[1]) continue;
    const offset = Math.abs(key - zone.rootMidi);
    if (offset < distance) {
      distance = offset;
      selected = zone;
    }
  }
  if (!selected) throw fail('AUDIO_SAMPLE_ZONE_NOT_FOUND', 'No sample for this note and velocity');
  return selected;
}

/** Spatial one-shot tones attached to host-owned Three.js entities. */
export class AudioSystem {
  constructor({ entities, listener, three = THREE, maxVoices = 128 } = {}) {
    if (!entities || typeof entities.get !== 'function') throw new TypeError('AudioSystem requires an entity registry');
    if (!listener?.context || typeof listener.context.createOscillator !== 'function' || typeof listener.getInput !== 'function') {
      throw new TypeError('AudioSystem requires a host-owned Three.js AudioListener');
    }
    if (typeof three.PositionalAudio !== 'function') throw new TypeError('AudioSystem requires Three.js PositionalAudio');
    this.entities = entities;
    this.listener = listener;
    this.context = listener.context;
    this.three = three;
    this.buses = new Map();
    this.volumes = new Map();
    if (!Number.isSafeInteger(maxVoices) || maxVoices<1) throw new RangeError('Invalid audio voice limit');
    this.maxVoices=maxVoices;
    this.voices=new Set();
    this.emitters = new Map();
    this.notes = new Set();
    this.instruments = new Set();
    this.disposed = false;
  }

  registerEmitter(id, object = this.entities.get(id)?.object, options = {}) {
    this.assertAvailable();
    const entity = this.entities.get(id);
    if (!entity) throw fail('AUDIO_ENTITY_NOT_FOUND', `Audio entity not found: ${id}`);
    if (entity.phase==='inactive') throw fail('AUDIO_ENTITY_INACTIVE','Activate the entity before attaching audio');
    if (!object?.isObject3D || object !== entity.object) throw fail('AUDIO_OBJECT_MISMATCH', 'Audio emitter must use its registered entity object');
    if (this.emitters.has(id)) throw fail('AUDIO_EMITTER_CONFLICT', `Audio emitter already registered: ${id}`);
    const refDistance=options.refDistance ?? 1;
    const rolloffFactor=options.rolloffFactor ?? 1;
    if (!Number.isFinite(refDistance) || refDistance<=0 || !Number.isFinite(rolloffFactor) || rolloffFactor<0) {
      throw new RangeError('Invalid spatial attenuation');
    }
    const bus = this.bus(options.bus ?? 'sfx');
    const sound = new this.three.PositionalAudio(this.listener);
    let input;
    try {
      sound.gain.disconnect();
      sound.gain.connect(bus);
      sound.setRefDistance(refDistance);
      sound.setRolloffFactor(rolloffFactor);
      input=this.context.createGain();
      sound.setNodeSource(input);
      object.add(sound);
    } catch(error) {
      input?.disconnect();
      sound.panner.disconnect();
      sound.gain.disconnect();
      sound.removeFromParent();
      throw error;
    }
    this.emitters.set(id, { object, sound, input, bus, slots:new Map(), previousPhase: entity.phase });
    this.entities.addCapabilities(id, ['audio-emitter']);
    this.entities.setPhase(id, 'audio-registered');
    return sound;
  }

  /** A plugin's sound goes through the entity panner/bus and dies with its owner. */
  attachInstrumentOutput(id,onClose) {
    this.assertAvailable();
    if(typeof onClose!=='function')throw new TypeError('Instrument output requires a cleanup callback');
    const emitter=this.emitters.get(id);
    if(!emitter)throw fail('AUDIO_EMITTER_NOT_FOUND','Instrument requires an active emitter');
    const binding={entityId:id,dispose:()=>{if(this.instruments.delete(binding))onClose();}};
    this.instruments.add(binding);
    return {input:emitter.input,stereoInput:emitter.bus,release:binding.dispose};
  }

  unregisterEmitter(id) {
    const emitter = this.emitters.get(id);
    if (!emitter) return false;
    for (const slot of emitter.slots.values()) slot.stop();
    emitter.slots.clear();
    this.stopEntityNotes(id);
    for (const instrument of [...this.instruments]) {
      if (instrument.entityId === id) instrument.dispose();
    }
    this.emitters.delete(id);
    emitter.sound.disconnect();
    emitter.sound.gain.disconnect();
    emitter.sound.removeFromParent();
    if (this.entities.has(id)) {
      this.entities.removeCapabilities(id, ['audio-emitter']);
      this.entities.setPhase(id, emitter.previousPhase);
    }
    return true;
  }

  bus(name) {
    this.assertAvailable();
    if (!['music','ambience','sfx','voice'].includes(name)) throw fail('AUDIO_BUS_INVALID','Unknown audio bus');
    if (!this.buses.has(name)) {
      const bus = this.context.createGain();
      bus.connect(this.listener.getInput());
      this.buses.set(name,bus);
    }
    return this.buses.get(name);
  }

  setBusVolume(name, volume) {
    if (!Number.isFinite(volume) || volume < 0 || volume > 1) throw new RangeError('Volume must be within [0,1]');
    this.bus(name).gain.setValueAtTime(volume,this.context.currentTime);
    this.volumes.set(name,volume);
  }

  reserveVoice(stop) {
    if (this.voices.size>=this.maxVoices) this.voices.values().next().value();
    this.voices.add(stop);
  }

  snapshotMix() { return Object.fromEntries(this.volumes); }

  restoreMix(state) {
    for (const name of this.volumes.keys()) {
      if (!Object.hasOwn(state,name)) this.bus(name).gain.setValueAtTime(1,this.context.currentTime);
    }
    this.volumes.clear();
    for (const [name,value] of Object.entries(state)) this.setBusVolume(name,value);
  }

  async loadSlot(id, name, bytes, {loop=false}={}) {
    this.assertAvailable();
    const emitter = this.emitters.get(id);
    if (!emitter) throw fail('AUDIO_EMITTER_NOT_FOUND','Missing audio emitter');
    if (!name || emitter.slots.has(name)) throw fail('AUDIO_SLOT_CONFLICT','Slot requires a unique name');
    let level;
    let source = null, offset = 0, started = 0, buffer;
    const context = this.context;
    const runtime = this;
    const stop = () => {
      if (source) {
        source.onended = null;
        source.stop();
        source.disconnect();
        level.disconnect();
        source = null;
      }
      runtime.voices.delete(stop);
      offset = 0;
    };
    const slot = {
      play({at=context.currentTime,fade=0}={}) {
        if (!Number.isFinite(at) || at<0 || !Number.isFinite(fade) || fade<0) throw new RangeError('Invalid audio timing');
        if (emitter.slots.get(name) !== slot) throw fail('AUDIO_SLOT_RELEASED','Sound slot was released');
        if (source) return;
        source = context.createBufferSource();
        source.buffer = buffer;
        source.loop = loop;
        level = context.createGain();
        source.connect(level);
        level.connect(emitter.input);
        level.gain.setValueAtTime(fade ? 0 : 1,at);
        if (fade) level.gain.linearRampToValueAtTime(1,at+fade);
        source.onended = () => { runtime.voices.delete(stop); level.disconnect(); source.disconnect(); source = null; offset = 0; };
        started = Math.max(at,context.currentTime);
        runtime.reserveVoice(stop);
        try { source.start(started,offset); }
        catch(error) { source.onended=null; level.disconnect(); source.disconnect(); source=null; runtime.voices.delete(stop); throw error; }
      },
      fadeOut(at,duration) {
        if (!source) return;
        if (!Number.isFinite(at) || at<0 || !Number.isFinite(duration) || duration<0) throw new RangeError('Invalid audio timing');
        level.gain.cancelAndHoldAtTime(at);
        level.gain.linearRampToValueAtTime(0,at+duration);
        source.stop(at+duration);
      },
      pause() {
        if (!source) return;
        const elapsed = offset + Math.max(0,context.currentTime - started);
        stop();
        offset = loop ? elapsed % buffer.duration : Math.min(elapsed,buffer.duration);
      },
      stop
    };
    emitter.slots.set(name,slot);
    try {
      buffer = await context.decodeAudioData(bytes.slice(0));
      if (emitter.slots.get(name) !== slot) throw fail('AUDIO_SLOT_RELEASED','Emitter removed during decode');
      return slot;
    } catch (error) {
      emitter.slots.delete(name);
      throw error;
    }
  }

  createMusicDirector(states, {bpm=120,fade=0.25}={}) {
    this.assertAvailable();
    if (!Number.isFinite(bpm) || bpm<=0 || !Number.isFinite(fade) || fade<0) throw new RangeError('Invalid music timing');
    const origin = this.context.currentTime;
    const tracks = new Map(Object.entries(states));
    let current;
    return {
      transition: name => {
        this.assertAvailable();
        const next = tracks.get(name);
        if (!next) throw fail('AUDIO_STATE_UNKNOWN','Unknown music state');
        if (current === next) return;
        const now = this.context.currentTime;
        const beat = 60/bpm;
        const at = origin + Math.ceil((now-origin)/beat)*beat;
        next.stop();
        next.play({at,fade});
        current?.fadeOut(at,fade);
        current = next;
      },
      stop: () => {
        for (const slot of tracks.values()) slot.stop();
        current = null;
      }
    };
  }

  createInstrument(id, options = {}) {
    this.assertAvailable();
    if (!this.emitters.has(id)) throw fail('AUDIO_EMITTER_NOT_FOUND', `Audio emitter not registered: ${id}`);
    const instrument = new Instrument({ ...options, audio: this, entityId: id });
    this.instruments.add(instrument);
    return instrument;
  }

  async createSampleInstrument(id, bytes, {rootMidi=60}={}) {
    this.assertAvailable();
    if (!Number.isInteger(rootMidi) || rootMidi<0 || rootMidi>127) throw new RangeError('Invalid sample root note');
    const emitter = this.emitters.get(id);
    if (!emitter) throw fail('AUDIO_EMITTER_NOT_FOUND','Missing sample emitter');
    const buffer = await this.context.decodeAudioData(bytes.slice(0));
    if (this.emitters.get(id)!==emitter) throw fail('AUDIO_SLOT_RELEASED','Emitter removed during decode');
    const instrument = this.createInstrument(id);
    instrument.sample = {buffer, rootFrequency:midiFrequency(rootMidi)};
    return instrument;
  }

  /** Registers already decoded zones; fetching and decoding stay in the host loader. */
  createSampleBankInstrument(id, zones) {
    this.assertAvailable();
    if (!this.emitters.has(id)) throw fail('AUDIO_EMITTER_NOT_FOUND', 'Missing sample emitter');
    if (!Array.isArray(zones) || !zones.length) throw fail('AUDIO_SAMPLE_ZONE_INVALID', 'Missing sample zones');
    const bank = Array.from(zones, zone => {
      if (!zone || !isMidiByte(zone.rootMidi) || !Number.isFinite(zone.buffer?.duration) || zone.buffer.duration <= 0) {
        throw fail('AUDIO_SAMPLE_ZONE_INVALID', 'A zone requires a decoded sample and a MIDI root note');
      }
      return { buffer:zone.buffer, rootMidi:zone.rootMidi, rootFrequency:midiFrequency(zone.rootMidi),
        keyRange:sampleRange(zone.keyRange), velocityRange:sampleRange(zone.velocityRange) };
    });
    const instrument = this.createInstrument(id);
    instrument.sampleBank = bank;
    return instrument;
  }

  releaseInstrument(instrument) {
    for (const note of this.notes) if (note.instrument===instrument) this.stopNote(note);
    this.instruments.delete(instrument);
  }

  scheduleNote(id, { midi, frequency, velocity = 1, duration = 0.25, gain = 0.2,
      startAt = this.context.currentTime, waveform = 'sine' } = {}, instrument) {
    this.assertAvailable();
    const emitter = this.emitters.get(id);
    if (!emitter) throw fail('AUDIO_EMITTER_NOT_FOUND', `Audio emitter not registered: ${id}`);
    if (frequency === undefined && isMidiByte(midi)) frequency = midiFrequency(midi);
    if ((midi !== undefined && !isMidiByte(midi)) || !Number.isFinite(velocity) || velocity < 0 || velocity > 1 ||
        !Number.isFinite(frequency) || frequency <= 0 || !Number.isFinite(duration) || duration <= 0 ||
        !Number.isFinite(gain) || gain < 0 || gain > 1 || !Number.isFinite(startAt) || startAt < 0 ||
        !['sine', 'square', 'sawtooth', 'triangle'].includes(waveform)) {
      throw fail('AUDIO_NOTE_INVALID', 'Note requires a valid MIDI key or frequency, positive duration, velocity and gain from 0 to 1, valid start time, and supported waveform');
    }
    const sample = instrument?.sampleBank
      ? selectSample(instrument.sampleBank, midi ?? Math.round(69 + 12 * Math.log2(frequency / 440)), Math.round(velocity * 127))
      : instrument?.sample;
    const source = sample ? this.context.createBufferSource() : this.context.createOscillator();
    const envelope = this.context.createGain();
    const note = { id, source, envelope, instrument };
    if (sample) {
      source.buffer = sample.buffer;
      source.playbackRate.setValueAtTime(frequency/sample.rootFrequency,startAt);
    } else {
      source.type = waveform;
      source.frequency.setValueAtTime(frequency,startAt);
    }
    envelope.gain.setValueAtTime(0, startAt);
    envelope.gain.linearRampToValueAtTime(gain, startAt + Math.min(0.01,duration/2));
    envelope.gain.setValueAtTime(gain, Math.max(startAt + Math.min(0.01,duration/2), startAt + duration - 0.02));
    envelope.gain.linearRampToValueAtTime(0, startAt + duration);
    source.connect(envelope);
    envelope.connect(emitter.input);
    source.onended = () => this.releaseNote(note);
    note.stop=()=>this.stopNote(note);
    this.notes.add(note);
    this.reserveVoice(note.stop);
    try {
      source.start(startAt);
      source.stop(startAt + duration);
    } catch(error) {
      this.stopNote(note);
      throw error;
    }
    return Object.freeze({ entityId:id, stop:note.stop });
  }

  stopNote(note) {
    if (!this.notes.has(note)) return false;
    try { note.source.stop(); } catch { /* It may already have ended. */ }
    this.releaseNote(note);
    return true;
  }

  stopEntityNotes(id) {
    for (const note of [...this.notes]) if (note.id === id) this.stopNote(note);
  }

  releaseNote(note) {
    if (!this.notes.delete(note)) return;
    this.voices.delete(note.stop);
    note.source.onended = null;
    note.source.disconnect();
    note.envelope.disconnect();
  }

  assertAvailable() {
    if (this.disposed) throw fail('AUDIO_RUNTIME_DISPOSED', 'AudioSystem has been disposed');
  }

  dispose() {
    if (this.disposed) return;
    for (const instrument of [...this.instruments]) instrument.dispose();
    for (const id of [...this.emitters.keys()]) this.unregisterEmitter(id);
    for (const note of [...this.notes]) this.stopNote(note);
    for (const bus of this.buses.values()) bus.disconnect();
    this.buses.clear();
    this.disposed = true;
  }
}

