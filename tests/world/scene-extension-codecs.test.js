import {expect,it} from 'vitest';
import {createExtensionCodecs,prepareSceneExtensions,captureSceneExtensions,restoreSceneExtensions} from '../../modules/world/runtime/SceneExtensions.js';

it('keeps unknown optional JSON and envelope metadata exactly, but never treats them as a codec',()=>{
  const input=JSON.parse('{"vendor.opaque":{"version":8,"required":false,"state":{"constructor":"word","__proto__":"verbatim"},"evidence":"historical only","migrate":"not executable"}}');
  const runtime={extensionCodecs:createExtensionCodecs()};
  restoreSceneExtensions(runtime,prepareSceneExtensions(input,runtime));
  expect(JSON.stringify(captureSceneExtensions(runtime).extensions)).toBe(JSON.stringify(input));
  input['vendor.opaque'].state.constructor='changed outside';
  expect(captureSceneExtensions(runtime).extensions['vendor.opaque'].state.constructor).toBe('word');
});

it('rejects duplicate/reserved codecs, invalid migration direction, non-JSON results, and malformed envelopes',()=>{
  const codec={id:'demo.labels',version:2,parse:s=>s};
  expect(()=>createExtensionCodecs([codec,codec])).toThrow();
  expect(()=>createExtensionCodecs([{...codec,id:'agentscape.audio'}])).toThrow();
  expect(()=>createExtensionCodecs([{...codec,migrate:{3:value=>value}}])).toThrow();
  const runtime={extensionCodecs:createExtensionCodecs([{...codec,parse:()=>new Date()}])};
  expect(()=>prepareSceneExtensions({[codec.id]:{required:false,version:2,state:{}}},runtime)).toThrow('PROJECT_VALUE_NOT_JSON');
  expect(()=>prepareSceneExtensions({[codec.id]:{version:2,required:false}},runtime)).toThrow();
});

it('does not mistake a newer optional audio version for the v1 mix',()=>{
  const future={'agentscape.audio':{version:5,required:false,state:{channels:['left']}}},runtime={
    extensionCodecs:createExtensionCodecs(),audio:{snapshotMix:()=>({music:.5}),restoreMix:state=>expect(state).toEqual({})}
  };
  restoreSceneExtensions(runtime,prepareSceneExtensions(future,runtime));
  expect(captureSceneExtensions(runtime).extensions).toEqual(future);
  expect(()=>prepareSceneExtensions({'agentscape.audio':{...future['agentscape.audio'],required:true}},runtime)).toThrow();
});
