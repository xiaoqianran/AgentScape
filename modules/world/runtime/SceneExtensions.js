import { z } from 'zod';

const volume = z.number().min(0).max(1);
const mix = z.object({music:volume.optional(),ambience:volume.optional(),sfx:volume.optional(),voice:volume.optional()}).strict();
const envelope = z.object({version:z.number().int().positive(),required:z.boolean(),state:z.json()}).passthrough();
const extensionMap = z.record(z.string().min(1),envelope);

export function validateSceneExtensions(input,runtime) {
  if (input === undefined) return;
  const extensions = extensionMap.parse(input);
  for (const [id,entry] of Object.entries(extensions)) {
    if (id==='agentscape.audio' && entry.version===1) {
      mix.parse(entry.state);
      if (runtime && entry.required && !runtime.audio) throw new Error('Required audio output unavailable');
    }
    else if (entry.required || id==='agentscape.audio') throw new Error('Unsupported scene extension: '+id+' v'+entry.version);
  }
}

export function captureSceneExtensions(runtime) {
  const extensions=structuredClone(runtime.preservedSceneExtensions ?? {});
  if (runtime.audio) {
    const state=runtime.audio.snapshotMix();
    if (Object.keys(state).length || extensions['agentscape.audio']) {
      extensions['agentscape.audio']={...extensions['agentscape.audio'],version:1,required:extensions['agentscape.audio']?.required ?? false,state};
    }
  }
  return Object.keys(extensions).length ? {extensions} : {};
}

export function restoreSceneExtensions(runtime,extensions) {
  const audio=extensions?.['agentscape.audio'];
  if (audio?.required && !runtime.audio) throw new Error('Required audio output unavailable');
  runtime.audio?.restoreMix(audio?.state ?? {});
  runtime.preservedSceneExtensions=structuredClone(extensions ?? {});
}
