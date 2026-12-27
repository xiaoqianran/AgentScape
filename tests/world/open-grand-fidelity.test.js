import {expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {makeEngine,performancePlan,prepareSeek,concertSettings,motionAt} from '../../modules/world/content/open-grand/Performance.js';
import {preparedEngine} from '../../modules/world/content/open-grand/upstream/audio/transport.mjs';
import {plan,concertPreset} from '../../modules/world/content/open-grand/upstream/audio/sequence.mjs';
import {strike} from '../../modules/world/content/open-grand/upstream/action/action.mjs';
const dir='modules/world/content/open-grand/',module=new WebAssembly.Module(readFileSync(dir+'lune.wasm')),parameters=readFileSync(dir+'lune.bin');
const v={duration:.7,notes:[{midi:21,time:.05,velocity:35,duration:.12},{midi:60,time:.13,velocity:101,duration:.25},{midi:60,time:.22,velocity:70,duration:.19},{midi:108,time:.31,velocity:90,duration:.1}],pedals:[{time:.1,cc:64,down:.7},{time:.25,cc:66,down:1},{time:.3,cc:67,down:.4},{time:.5,cc:64,down:0},{time:.6,cc:66,down:0},{time:.65,cc:67,down:0}]};
const rate=48000,create=()=>makeEngine(module,parameters,rate),events=performancePlan(v).events;
function render(e,n){const l=new Float32Array(n),r=new Float32Array(n);e.render(l,r);return [l,r];}
function equal(a,b){for(let ch=0;ch<2;ch++)expect(Buffer.from(a[ch].buffer).equals(Buffer.from(b[ch].buffer))).toBe(true);}
it('reuses the pinned upstream planner and piano-only engine for identical PCM',()=>{
  expect(events).toEqual(plan(v,1,true).events);
  const orig=preparedEngine({part:'piano',lune:{code:module,parameters,blows:Array.from({length:128},(_,i)=>strike(60,i).speed)}},rate);
  orig.apply(concertPreset);orig.scheduleFrom(events);
  const ours=create();ours.scheduleFrom(events);
  const a=render(ours,48000),b=render(orig,48000);equal(a,b);
  let peak=0,stereo=0;for(let i=0;i<a[0].length;i++){peak=Math.max(peak,Math.abs(a[0][i]));stereo+=Math.abs(a[0][i]-a[1][i]);}
  expect(peak).toBeGreaterThan(.00001);expect(stereo).toBeGreaterThan(0);
});
it('retains exact resonance across parked sample boundaries, and worker snapshot matches the continuous engine after crossfade',()=>{
  const ref=create(),ours=create();ref.scheduleFrom(events);ours.scheduleFrom(events);
  const at=128*150;
  const whole=render(ref,at+4096);
  render(ours,at);const tail=render(ours,4096);
  equal(tail,whole.map(c=>c.slice(at)));
  const state=prepareSeek(create(),events,at/rate,concertSettings);
  const restored=create();restored.scheduleFrom(events,at/rate,state);
  equal(render(restored,4096).map(c=>c.slice(restored.fade)),tail.map(c=>c.slice(restored.fade)));
});
it('preserves continuous CC64/66/67 and releases unclosed pedals at score end',()=>{
  const p=performancePlan({...v,pedals:[{time:.1,cc:64,down:.6},{time:.15,cc:66,down:1},{time:.2,cc:67,down:.5}]},2);
  expect(p.events.filter(e=>e[1]===3).slice(-3)).toEqual([[.35,3,64,0],[.35,3,66,0],[.35,3,67,0]]);
});

it('drives visible keys and hammers with the same continuous planned strike',()=>{
  const p=performancePlan(v),first=p.strokes[0];
  const early=motionAt(p,(first.start+first.time)/2,0).get(first.midi);
  const contact=motionAt(p,first.time,0).get(first.midi);
  expect(early.hammer).toBeGreaterThan(0);expect(early.hammer).toBeLessThan(contact.hammer);
  expect(contact.hammer).toBeCloseTo(1,5);
  expect(motionAt(p,p.duration+.5,0).size).toBe(0);
});
