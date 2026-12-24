import { z } from 'zod';
import { audioMixExtension } from './systems/AudioMixExtension.js';
import { projectJson } from './ProjectCapabilities.js';

// The host supplies pure JSON codecs. Archives contain data, never callbacks.
const builtins=new Map([[audioMixExtension.id,audioMixExtension]]);
const envelope=z.object({version:z.number().int().positive(),required:z.boolean(),state:z.json()}).catchall(z.json());

const unsupported=(id,version)=>Object.assign(new Error('Unsupported scene extension: '+id+' v'+version),{code:'SCENE_EXTENSION_UNSUPPORTED'});

export function createExtensionCodecs(definitions=[]) {
  const codecs=new Map();
  for(const {id,version,parse,migrate={}} of definitions) {
    if(typeof id!=='string'||!id.trim()||builtins.has(id)||codecs.has(id)||typeof parse!=='function'||!Number.isSafeInteger(version)||version<1)
      throw new Error('Invalid or duplicate scene extension codec: '+id);
    for(const [from,convert] of Object.entries(migrate)) {
      if(!/^[1-9]\d*$/.test(from)||Number(from)>=version||typeof convert!=='function') throw new Error('Invalid scene extension migration: '+id);
    }
    codecs.set(id,Object.freeze({id,version,parse,migrate:Object.freeze({...migrate})}));
  }
  return codecs;
}

// Staging checks structure; the actual target validates support before mutation.
export function prepareSceneExtensions(input,runtime,requireSupport=Boolean(runtime)) {
  const extensions=input===undefined?{}:projectJson(input);
  if(!extensions || typeof extensions!=='object' || Array.isArray(extensions)) throw new TypeError('Scene extensions must be a map');
  for(const [id,entry] of Object.entries(extensions)) {
    if(!id.length) throw new TypeError('Scene extension id must not be empty');
    // Validate without replacing opaque JSON with a schema-normalized copy.
    envelope.parse(entry);
    const builtin=builtins.get(id), codec=builtin??runtime?.extensionCodecs?.get(id);
    const migrate=codec?.migrate && Object.hasOwn(codec.migrate,entry.version) && codec.migrate[entry.version];
    if(codec && (entry.version===codec.version || migrate)) {
      if(runtime && entry.required && builtin && !builtin.available(runtime)) throw new Error(builtin.unavailable);
      const value=migrate?migrate(structuredClone(entry.state)):entry.state;
      extensions[id]={...entry,version:codec.version,state:projectJson(codec.parse(value))};
    } else if(requireSupport && entry.required) throw unsupported(id,entry.version);
  }
  return extensions;
}

// Preserve the original standalone validation entry point. Staging uses prepare
// without a target; existing callers of validate still expect required-ID checks.
export function validateSceneExtensions(input,runtime) {
  prepareSceneExtensions(input,runtime,true);
}

export function readExtensionState(runtime,id) {
  const codec=runtime.extensionCodecs.get(id);
  const entry=Object.hasOwn(runtime.preservedSceneExtensions??{},id)?runtime.preservedSceneExtensions[id]:undefined;
  return codec && entry?.version===codec.version?structuredClone(entry.state):undefined;
}

export function writeExtensionState(runtime,id,state,{required}={}) {
  const codec=runtime.extensionCodecs.get(id);
  if(!codec) throw new Error('Scene extension codec not installed: '+id);
  const current=runtime.preservedSceneExtensions??{};
  const previous=Object.hasOwn(current,id)?current[id]:undefined;
  if(previous && previous.version!==codec.version) throw unsupported(id,previous.version);
  if(required!==undefined && typeof required!=='boolean') throw new TypeError('required must be boolean');
  const value=projectJson(codec.parse(projectJson(state)));
  runtime.preservedSceneExtensions={...current,[id]:{...previous,version:codec.version,required:required??previous?.required??false,state:value}};
}

export function captureSceneExtensions(runtime) {
  const extensions=structuredClone(runtime.preservedSceneExtensions??{});
  for(const binding of builtins.values()) {
    const previous=extensions[binding.id];
    if(previous && previous.version!==binding.version) continue;
    const state=binding.capture(runtime,previous);
    if(state!==undefined) extensions[binding.id]={...previous,version:binding.version,required:previous?.required??false,state};
  }
  return Object.keys(extensions).length?{extensions}:{};
}

export function restoreSceneExtensions(runtime,input) {
  applySceneExtensions(runtime,prepareSceneExtensions(input,runtime));
}

export function applySceneExtensions(runtime,prepared) {
  for(const binding of builtins.values()) {
    const entry=prepared[binding.id];
    binding.restore(runtime,entry?.version===binding.version?entry.state:undefined);
  }
  runtime.preservedSceneExtensions=prepared;
}
