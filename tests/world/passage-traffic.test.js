import {describe,it,expect} from 'vitest';
import {PassageTraffic} from '../../modules/world/runtime/systems/PassageTraffic.js';
const north={min:[-4,-1,-5],max:[4,2,-3]},south={min:[-4,-1,3],max:[4,2,5]};
const gate=(id,x=0,y=0)=>({id,min:[x-.5,y-.2,-2],max:[x+.5,y+2.5,2],waitingAreas:[{min:[x-4,y-1,-5],max:[x+4,y+2,-3]},{min:[x-4,y-1,3],max:[x+4,y+2,5]}],margin:.2});
const pos=(...pairs)=>new Map(pairs.map(([id,position])=>[id,{position}]));
const always=()=>true;
describe('authored passage traffic',()=>{
 it('retains an unchanged claim on a revised route and releases it when another gate is needed',()=>{
   const traffic=new PassageTraffic();traffic.register(gate('left'));traffic.register(gate('right',5));
   const a={id:'a'},b={id:'b'},start=[0,0,-4],end=[0,0,4];
   traffic.prepare(a,[start,end]);traffic.prepare(b,[end,start]);
   const actors=pos(['a',start],['b',end]);
   expect(traffic.waitOrAcquire(a,actors,always,.1).status).toBe('ready');
   traffic.prepare(a,[[0,0,-2.9],[.2,0,4]]);
   expect(traffic.permits(a,[0,0,-2.9],[0,0,0])).toBe(true);
   expect(traffic.waitOrAcquire(b,actors,always,.1).status).toBe('waiting');
   traffic.prepare(a,[[5,0,-4],[5,0,4]]);
   expect(traffic.claims.size).toBe(0);
   expect(traffic.waitOrAcquire(b,actors,always,.1).status).toBe('ready');
 });
 it('claims segment-crossed volumes, FIFO, exact task release and waiting bay validation',()=>{
   const traffic=new PassageTraffic();traffic.register(gate('lane'));
   const a={id:'a'},b={id:'b'},stale={id:'a'};
   const pa=[0,0,-4],pb=[0,0,4],endA=[0,0,4],endB=[0,0,-4];
   traffic.prepare(a,[pa,endA]);traffic.prepare(b,[pb,endB]);
   expect(traffic.waitOrAcquire(b,pos(['a',pa],['b',pb]),always,1/60).status).toBe('waiting');
   expect(traffic.waitOrAcquire(a,pos(['a',pa],['b',pb]),always,1/60).status).toBe('ready');
   expect(traffic.permits(a,[0,0,-3],[0,0,0])).toBe(true);
   expect(traffic.permits(b,[0,0,3],[0,0,0])).toBe(false);
   traffic.release(stale);
   expect(traffic.waitOrAcquire(b,pos(['a',pa],['b',pb]),always,1/60).status).toBe('waiting');
   expect(traffic.waitOrAcquire(b,pos(['a',pa],['b',[0,0,2.7]]),always,1/60)).toMatchObject({status:'blocked',reason:'PASSAGE_WAIT_POSE_REQUIRED'});
   traffic.release(a);
   expect(traffic.waitOrAcquire(b,pos(['a',[2,0,4]],['b',pb]),always,1/60).status).toBe('ready');
 });
 it('physical occupancy survives release and times out idle obstruction, occupant may evacuate ahead of queue',()=>{
   const traffic=new PassageTraffic();traffic.register(gate('lane'));
   const a={id:'a'},b={id:'b'};traffic.prepare(a,[[0,0,-4],[0,0,4]]);
   expect(traffic.waitOrAcquire(a,pos(['a',[0,0,-4]]),always,1/60).status).toBe('ready');
   traffic.release(a);traffic.prepare(b,[[0,0,4],[0,0,-4]]);
   const snapshot=pos(['a',[0,0,0]],['b',[0,0,4]]);
   expect(traffic.waitOrAcquire(b,snapshot,()=>false,.25).status).toBe('waiting');
   expect(traffic.waitOrAcquire(b,snapshot,()=>false,.25)).toMatchObject({status:'blocked',reason:'PASSAGE_OCCUPIED'});
   traffic.prepare(a,[[0,0,0],[0,0,4]]);
   expect(traffic.waitOrAcquire(a,snapshot,always,1/60).status).toBe('ready');
   expect(traffic.waitOrAcquire(b,snapshot,always,1/60).status).toBe('waiting');
 });
 it('claims two route gates atomically and ignores a different floor',()=>{
   const traffic=new PassageTraffic();traffic.register(gate('lane1'));traffic.register(gate('lane2',5));
   const a={id:'a'},b={id:'b'},c={id:'c'};
   traffic.prepare(a,[[0,0,-4],[0,0,4],[5,0,4],[5,0,-4]]);
   traffic.prepare(b,[[5,0,4],[5,0,-4]]);
   expect(traffic.waitOrAcquire(a,pos(['a',[0,0,-4]],['b',[5,0,0]]),always,1/60).status).toBe('waiting');
   expect(traffic.claims.size).toBe(0);
   // Different floor route does not acquire or conflict with either volume.
   traffic.prepare(c,[[0,4,-4],[0,4,4]]);
   expect(traffic.waitOrAcquire(c,pos(['c',[0,4,-4]]),always,1/60).status).toBe('ready');
   expect(traffic.permits(c,[0,4,-4],[0,4,4])).toBe(true);
   expect(traffic.claims.size).toBe(0);
 });
 it('rejects invalid boxes, overlapping wait bays and duplicate registration',()=>{
   const traffic=new PassageTraffic();expect(()=>traffic.register({id:'bad',min:[0,0,0],max:[0,1,1],waitingAreas:[north]})).toThrow('INVALID_PASSAGE');
   expect(()=>traffic.register({...gate('bad'),waitingAreas:[{min:[-.1,0,-1],max:[.1,1,1]}]})).toThrow('PASSAGE_BAY_OVERLAP');
   traffic.register({...gate('lane'),waitingAreas:[north,south]});expect(()=>traffic.register(gate('lane'))).toThrow('INVALID_PASSAGE');
 });
});
