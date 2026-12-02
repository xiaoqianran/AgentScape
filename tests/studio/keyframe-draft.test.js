import {describe,it,expect} from 'vitest';
import {editKeyframeDraft} from '../../apps/studio/react/world/KeyframeDraft.js';
const original=()=>[{id:'weather',kind:'environment',interpolation:'linear',keyframes:[{tick:0,value:{weather:'clear',daylight:1}},{tick:30,value:{weather:'fog',daylight:.5}},{tick:60,value:{weather:'rain',daylight:.2}}]}];
describe('visual keyframe draft editing',()=>{
 it('retimes, changes interpolation and removes frames without mutating the original',()=>{
   const before=original(),snapshot=structuredClone(before);
   let next=editKeyframeDraft(before,'weather',{kind:'move',index:1,tick:45});
   next=editKeyframeDraft(next,'weather',{kind:'interpolation',value:'smooth'});
   next=editKeyframeDraft(next,'weather',{kind:'remove',index:2});
   expect(next[0]).toMatchObject({interpolation:'smooth',keyframes:[{tick:0},{tick:45}]});
   expect(before).toEqual(snapshot);
 });
 it('duplicates an independent frame value and inserts in sorted order',()=>{
   const before=original(),next=editKeyframeDraft(before,'weather',{kind:'duplicate',index:0,tick:15});
   expect(next[0].keyframes.map(f=>f.tick)).toEqual([0,15,30,60]);
   next[0].keyframes[1].value.daylight=0;expect(before[0].keyframes[0].value.daylight).toBe(1);
 });
 it('rejects crossing frames, first-frame removal, duplicate ticks and invalid modes',()=>{
   const before=original();
   for(const operation of [{kind:'move',index:0,tick:1},{kind:'move',index:1,tick:60},{kind:'move',index:1,tick:0},{kind:'remove',index:0},{kind:'duplicate',index:0,tick:30},{kind:'interpolation',value:'invalid'}]){
     expect(()=>editKeyframeDraft(before,'weather',operation)).toThrow();
   }
   expect(before).toEqual(original());
 });
});

it('edits weather and daylight without losing optional weather fields',()=>{
 const before=original();before[0].keyframes[1].value.wind=[1,2,3];
 const next=editKeyframeDraft(before,'weather',{kind:'environment',index:1,weather:'storm',daylight:.25});
 expect(next[0].keyframes[1].value).toEqual({weather:'storm',daylight:.25,wind:[1,2,3]});
 expect(before[0].keyframes[1].value.weather).toBe('fog');
 expect(()=>editKeyframeDraft(before,'weather',{kind:'environment',index:1,daylight:2})).toThrow();
});
