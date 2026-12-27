import {describe,it,expect} from 'vitest';
import {buildPrefabDraft} from '../../apps/studio/react/world/PrefabDraft.js';
const prefab={schema:'agentscape.prefab',schemaVersion:1,name:'Portal station',members:[
 {id:'portal',asset:'builtin://agent',level:'physical',transform:{position:[0,0,0],quaternion:[0,0,0,1],scale:1}},
 {id:'beacon',asset:'builtin://chair',level:'physical',transform:{position:[2,0,0],quaternion:[0,0,0,1],scale:1}}
]};
describe('Prefab instance draft',()=>{
 it('previews the same composed world transforms as the runtime and keeps overrides local',()=>{
   const before=structuredClone(prefab);
   const draft=buildPrefabDraft(prefab,'station',['4','0','4'],'90','2',{beacon:{id:'beacon_custom',position:['3','0','0'],scale:'.5'}});
   expect(draft.request.overrides).toEqual([{memberId:'beacon',id:'beacon_custom',transform:{position:[3,0,0],quaternion:[0,0,0,1],scale:.5}}]);
   expect(draft.preview[0].transform.position).toEqual([4,0,4]);
   expect(draft.preview[1].transform.position[0]).toBeCloseTo(4);
   expect(draft.preview[1].transform.position[2]).toBeCloseTo(-2);
   expect(draft.preview[1].transform.scale).toBe(1);
   expect(prefab).toEqual(before);
 });
 it('rejects duplicate output IDs, stale member overrides and invalid composed scale',()=>{
   for(const [scale,edits] of [['1',{beacon:{id:'station_portal'}}],['1',{missing:{id:'extra'}}],['20',{beacon:{scale:'2'}}],['1',{beacon:{position:['','0','0']}}]])
     expect(()=>buildPrefabDraft(prefab,'station',['0','0','0'],'0',scale,edits)).toThrow();
 });
});

it('accepts defaults from the actual prefab schema instead of rejecting portable templates',()=>{
 const doc=structuredClone(prefab);doc.members[0].transform={};
 const draft=buildPrefabDraft(doc,'station',['0','0','0'],'0','1');
 expect(draft.preview[0].transform).toEqual({position:[0,0,0],quaternion:[0,0,0,1],scale:1});
});

it('keeps v2 purpose references in the exact instantiate request',()=>{
 const purposes=[{need:'curiosity',recipe:'inspect_station',version:'1.2.3'}];
 const doc={...prefab,schemaVersion:2,members:[prefab.members[0],{...prefab.members[1],purposes}]};
 const {request}=buildPrefabDraft(doc,'station',['0','0','0'],'0','1',{beacon:{id:'custom'}});
 expect(request.prefab).toEqual(doc);
 expect(request.overrides).toEqual([{memberId:'beacon',id:'custom'}]);
});

it('keeps authored local points unchanged when the v3 instance is rotated',()=>{
 const point={id:'operator',position:[0,0,1],forward:[0,0,-1]};
 const doc={...prefab,schemaVersion:3,members:[prefab.members[0],{...prefab.members[1],interactionPoints:[point]}]};
 const {request}=buildPrefabDraft(doc,'station',['2','0','4'],'90','1');
 expect(request.prefab).toEqual(doc);
});
