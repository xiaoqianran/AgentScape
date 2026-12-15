import * as THREE from 'three';

// Skeletal animation playback for GLB-backed entities (the embodied agent).
// Clips travel with the instantiated object on `object.animations` (attached
// by the asset loaders and preserved across SkeletonUtils clones by
// AssetLoader). Playback is a pure visual layer: it reads navigation state
// from the record and never writes world state, so headless hosts and
// behavior verification are unaffected.
const CLIP_BY_STATE = { idle: ['Idle'], walk: ['Walking', 'Walking_A'], run: ['Running', 'Running_A'] };
const findClip = (clips, state) => CLIP_BY_STATE[state].map(name => clips.get(name)).find(Boolean);
const FALLBACK_ORDER = ['run', 'walk', 'idle'];
const RUN_SPEED = 3.2;
const FADE_SECONDS = 0.2;

export class AnimationSystem {
  constructor({ store } = {}) {
    if (!store?.list || !store?.get) throw new TypeError('AnimationSystem requires an ObjectStore');
    this.store = store;
    this.entries = new Map();
    this.detach = store.observe?.((id, record) => {
      if (!record) this.drop(id);
    });
  }

  stateFor(record) {
    const navigation = record?.state?.navigation;
    if (navigation?.status === 'moving') return (navigation.speed ?? 0) >= RUN_SPEED ? 'run' : 'walk';
    return 'idle';
  }

  ensure(id, record) {
    let entry = this.entries.get(id);
    if (entry && entry.object !== record.object) { this.drop(id); entry = null; }
    if (entry) return entry;
    const clips = new Map((record.object.animations || []).map(clip => [clip.name, clip]));
    if (!clips.size) return null;
    entry = { object: record.object, mixer: new THREE.AnimationMixer(record.object), clips, actions: new Map(), current: null };
    this.entries.set(id, entry);
    return entry;
  }

  play(entry, state) {
    let clip = findClip(entry.clips, state);
    if (!clip) {
      for (const fallback of FALLBACK_ORDER) {
        clip = findClip(entry.clips, fallback);
        if (clip) break;
      }
    }
    if (!clip || entry.current === clip.name) return;
    let action = entry.actions.get(clip.name);
    if (!action) {
      action = entry.mixer.clipAction(clip);
      action.setLoop(THREE.LoopRepeat, Infinity);
      entry.actions.set(clip.name, action);
    }
    const previous = entry.current ? entry.actions.get(entry.current) : null;
    action.reset().fadeIn(FADE_SECONDS).play();
    if (previous && previous !== action) previous.fadeOut(FADE_SECONDS);
    entry.current = clip.name;
  }

  update(dt, activeIds = null, strides = null) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const seen = new Set();
    const records = activeIds && this.store.has
      ? Array.from(activeIds, id => [id, this.store.has(id) ? this.store.get(id) : null])
      : this.store.list();
    for (const [id, record] of records) {
      if (activeIds && !activeIds.has(id)) continue;
      if (!Array.isArray(record?.object?.animations) || !record.object.animations.length) continue;
      seen.add(id);
      const entry = this.ensure(id, record);
      if (!entry) continue;
      this.play(entry, this.stateFor(record));
      entry.elapsed = (entry.elapsed ?? 0) + dt;
      entry.frames = (entry.frames ?? 0) + 1;
      if (entry.frames >= (strides?.get(id) ?? 1)) {
        entry.mixer.update(entry.elapsed);
        entry.frames = 0;
        entry.elapsed = 0;
      }
    }
    for (const id of activeIds ?? [...this.entries.keys()]) if (!seen.has(id)) this.drop(id);
  }

  drop(id) {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.mixer.stopAllAction();
    entry.mixer.uncacheRoot(entry.object);
    this.entries.delete(id);
  }

  dispose() {
    this.detach?.();
    for (const id of [...this.entries.keys()]) this.drop(id);
  }
}
