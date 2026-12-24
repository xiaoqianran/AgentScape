import { z } from 'zod';

const volume=z.number().min(0).max(1);
const mix=z.object({music:volume.optional(),ambience:volume.optional(),sfx:volume.optional(),voice:volume.optional()}).strict();

// Compatibility bridge: existing AudioSystem owns the mix, listeners and live playback.
export const audioMixExtension={
  id:'agentscape.audio',version:1,parse:state=>mix.parse(state),
  available:runtime=>Boolean(runtime.audio),unavailable:'Required audio output unavailable',
  capture(runtime,previous) {
    const state=runtime.audio?.snapshotMix();
    return state && (Object.keys(state).length || previous)?state:undefined;
  },
  restore(runtime,state) { runtime.audio?.restoreMix(state??{}); }
};
