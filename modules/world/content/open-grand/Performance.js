// Adapter for the pinned Open Grand audio-only transport; no songs or mechanism study.
import {plan,concertPreset,atOrBefore} from './upstream/audio/sequence.mjs';
import {preparedEngine} from './upstream/audio/transport.mjs';
import {strike,stateAt} from './upstream/action/action.mjs';
const blows=Array.from({length:128},(_,i)=>strike(60,i).speed);
export const concertSettings=Object.freeze({...concertPreset});
export function makeEngine(module,parameters,rate,value=concertSettings){
  const e=preparedEngine({part:'piano',lune:{code:module,parameters,blows}},rate);
  e.apply(value);return e;
}
export function performancePlan(score,speed=1){
  const pedals=(score.continuousPedals??score.pedals??[]).map(p=>({...p,down:Number(p.down)}));
  const last=new Map();
  for(const p of pedals)last.set(p.cc??64,p.down);
  for(const [cc,down] of last)if(down>0)pedals.push({cc,time:score.duration,down:0});
  const notes=[...score.notes].sort((a,b)=>a.time-b.time);
  return plan({...score,notes,pedals,continuousPedals:pedals},speed,true);
}
// Same bounded 128-frame-aligned pre-roll as upstream seek.mjs, with no
// second mechanical study instrument. The worker transfers mutable state.
export function prepareSeek(e,events,start,value){
  const rate=e.rate;
  e.apply(value);
  const end=Math.floor(start*rate/128)*128;
  const begin=Math.max(0,end-128*Math.ceil(rate*8/128));
  e.scheduleFrom(events,begin/rate);
  const L=new Float32Array(4096),R=new Float32Array(4096);
  while(e.clock<end)e.render(L,R,0,Math.min(L.length,end-e.clock));
  const {clock,origin,index,scorePedals,pedals,keys}=e;
  return {active:false,rate,clock,origin,index,scorePedals,pedals,keys,memory:null,luneMemory:e.lune.snapshot()};
}

 // Display the same action trajectories as the score planner, not merely
 // a held key at a velocity-dependent fixed angle.
export function motionAt(plan,time,pedal){
  const active=new Map(),seen=new Set(),strokes=plan.strokes;
  for(let i=atOrBefore(strokes,time,'start');i>=0;i--){
    const s=strokes[i];
    if(s.latestEnd<time-.3)break;
    if(seen.has(s.midi))continue;
    seen.add(s.midi);
    const m=stateAt(s.midi,s.velocity,time-s.start,s.end-s.start,pedal,s.from);
    if(m.key||m.hammer)active.set(s.midi,m);
  }
  return active;
}
