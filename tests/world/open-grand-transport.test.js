import {it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {scoreEvents,scheduleFrom} from '../../modules/world/content/open-grand/GrandTransport.js';
const score={duration:3,notes:[{midi:21,time:0,duration:1,velocity:80},{midi:108,time:2,duration:.5,velocity:94}],pedals:[{time:.5,down:1},{time:2,down:0}]};
it('uses a piano-only timeline; restores the released sustained key, then releases the pedal at the rescaled time',()=>{
 const events=scoreEvents(score);
 expect(scheduleFrom(events,1.5,2)).toEqual([[0,3,64,1],[0,1,21,80],[0,2,21,0],[.25,3,64,0],[.25,1,108,94],[.5,2,108,0]]);
 expect(()=>scoreEvents({...score,notes:[{...score.notes[0],midi:109}]})).toThrow();
 expect(scoreEvents({...score,notes:[{midi:60,time:0,velocity:60,duration:1},{midi:60,time:.5,velocity:90,duration:1}]}).filter(e=>e[1]===2)).toEqual([[1.5,2,60,0]]);
});
it('loads the pinned real Lune ABI and model and renders nonzero stereo PCM at A0, middle, C8',()=>{
 const base='modules/world/content/open-grand/';
 const w=new WebAssembly.Instance(new WebAssembly.Module(readFileSync(base+'lune.wasm')),{env:Math}).exports;
 const data=readFileSync(base+'lune.bin');expect(w.parameterBytes()).toBe(data.length);
 new Uint8Array(w.memory.buffer,w.params(),data.length).set(data);w.init(48000);w.space(0);
 const pcm=new Float32Array(w.memory.buffer);
 for(const midi of [21,60,108]){
   w.reset();w.event(1,midi,80);let peak=0;
   for(let i=0;i<32;i++){const p=w.render(128)>>>2;for(const s of pcm.subarray(p,p+256)){expect(Number.isFinite(s)).toBe(true);peak=Math.max(Math.abs(s),peak);}}
   expect(peak).toBeGreaterThan(.00001);
 }
});

it('keeps soft, selective sostenuto and sustain distinct across seek; ending resets all held keys',()=>{
 const s={duration:3,notes:[{midi:60,time:0,duration:.8,velocity:88},{midi:62,time:.4,duration:.4,velocity:65}],
   pedals:[{time:.1,cc:67,down:1},{time:.3,cc:66,down:1},{time:2,cc:66,down:0},{time:2.5,cc:67,down:0}]};
 expect(scheduleFrom(scoreEvents(s),1,1)).toEqual([[0,1,60,88],[0,3,67,1],[0,3,66,1],[0,2,60,0],[1,3,66,0],[1.5,3,67,0]]);
 expect(scheduleFrom(scoreEvents(s),3,1).filter(e=>e[1]===1)).toEqual([]);
});

it('exports a standards-compliant piano-only MIDI preserving onset, key releases and distinct pedals',async()=>{
 const {exportPianoMidi}=await import('../../apps/life/domain/music/ScoreExport.js');
 const {readMidi}=await import('../../apps/life/domain/music/open-grand/src/score/midi.mjs');
 const fixture={...score,pedals:[...score.pedals,{time:.25,cc:66,down:1},{time:.4,cc:67,down:1},{time:1,cc:66,down:0},{time:1.3,cc:67,down:0}]};
 const reread=readMidi(exportPianoMidi(fixture),'round trip');
 expect(reread.notes.map(n=>[n.midi,n.time,n.duration,n.velocity])).toEqual(fixture.notes.map(n=>[n.midi,n.time,n.duration,n.velocity]));
 expect(new Set(reread.continuousPedals.map(p=>p.cc??64))).toEqual(new Set([64,66,67]));
});

it('lifts only unclosed pedals at score end, without cutting natural PCM tails',()=>{
 const s={...score,pedals:[{cc:64,time:0,down:.8},{cc:66,time:.5,down:1},{cc:67,time:1,down:.3}]};
 expect(scoreEvents(s).slice(-3)).toEqual([[3,3,64,0],[3,3,66,0],[3,3,67,0]]);
 expect(scheduleFrom(scoreEvents(s),3.01,1).filter(e=>e[1]===1)).toEqual([]);
});
