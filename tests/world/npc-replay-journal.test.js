import {describe,it,expect} from 'vitest';
import {NpcReplayJournal,verifyNpcReplay,replayNpcAt,diffNpcReplay} from '../../modules/world/runtime/NpcReplayJournal.js';
import {npcConfigSchema} from '../../modules/world/runtime/WorldNpcSystem.js';
import {initMission} from '../../modules/world/runtime/NpcMission.js';

function actor(actorId='a',completed=false){
 const config=npcConfigSchema.parse({goal:{kind:'mission',goals:[{id:'arrive',kind:'visit',destinations:[[0,0,0]]}]}});
 const missionProgress=initMission(config.goal);
 if(completed)missionProgress[0].evidence={kind:'visit',destinationIndex:0,position:[0,0,0]};
 return {actorId,active:true,state:{config,missionProgress,outcome:completed?'arrived':'idle'}};
}
describe('bounded NPC event replay',()=>{
 it('reconstructs atomic actor changes, retains exact evidence and is detached from caller state',()=>{
   const journal=new NpcReplayJournal(),a=actor(),b=actor('b');
   journal.start(9,[a]);journal.capture(10,[a]);expect(journal.read().events).toHaveLength(0);
   a.state.missionProgress[0].evidence={kind:'visit',destinationIndex:0,position:[0,0,0]};a.state.outcome='arrived';
   journal.capture(11,[a,b]);journal.capture(12,[b]);
   journal.stop();const archive=journal.read();
   expect(verifyNpcReplay(archive)).toMatchObject({ok:true,lastSeq:2,lastTick:12,dropped:0});
   expect(replayNpcAt(archive,0).actors).toEqual([actor()]);
   expect(replayNpcAt(archive,1).actors).toEqual([actor('a',true),b]);
   expect(replayNpcAt(archive,2).actors).toEqual([b]);
   expect(diffNpcReplay(archive,0,1).map(c=>[c.actorId,c.kind])).toEqual([['a','changed'],['b','added']]);
   expect(diffNpcReplay(archive,1,2).map(c=>[c.actorId,c.kind])).toEqual([['a','removed']]);
   a.state.missionProgress[0].evidence.position[0]=99;
   archive.events[0].changes[0].after.state.outcome='corrupt';
   expect(verifyNpcReplay(archive).ok).toBe(false);
   expect(verifyNpcReplay(journal.read()).ok).toBe(true);
   expect(()=>replayNpcAt(journal.read(),9)).toThrow('REPLAY_SEQUENCE_NOT_RETAINED');
 });
 it('keeps a rolling checkpoint, verifies retained states against an independent snapshot oracle',()=>{
   const journal=new NpcReplayJournal({maxEvents:7}),states=[[]];journal.start(0,[]);
   let seed=1249;
   const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed;};
   let current=[];
   for(let i=1;i<=250;i++){
     const a=actor('a'+(rand()%12),Boolean(rand()%2));
     current=current.filter(v=>v.actorId!==a.actorId);
     if(rand()%3!==0)current.push(a);
     current.sort((a,b)=>a.actorId.localeCompare(b.actorId));
     journal.capture(i,current);
     const archive=journal.read();states[archive.lastSeq]=structuredClone(current);
     expect(archive.events.length).toBeLessThanOrEqual(7);
     expect(verifyNpcReplay(archive).ok).toBe(true);
     for(let seq=archive.checkpoint.seq;seq<=archive.lastSeq;seq++)expect(replayNpcAt(archive,seq).actors).toEqual(states[seq]);
   }
   const archive=journal.read();
   expect(archive.dropped).toBeGreaterThan(0);
   expect(()=>replayNpcAt(archive,archive.checkpoint.seq-1)).toThrow('REPLAY_SEQUENCE_NOT_RETAINED');
 }, 30_000);
 it('detects tampered checkpoint, removed/reordered events, tail and invalid semantic evidence',()=>{
   const journal=new NpcReplayJournal();journal.start(0,[actor()]);
   journal.capture(1,[actor('a',true)]);journal.capture(2,[actor('b')]);
   const base=journal.read();
   for(const tamper of [
     a=>{a.checkpoint.actors[0].state.config.enabled=false;},
     a=>{a.events.shift();},a=>{a.events.reverse();},
     a=>{a.lastHash='00000000';},a=>{a.dropped++;},
     a=>{a.events[0].tick=-1;}
   ]){const a=structuredClone(base);tamper(a);expect(verifyNpcReplay(a).ok).toBe(false);}
   const invalid=actor('a',true);invalid.state.missionProgress[0].evidence.position=[99,0,0];
   const malformed=new NpcReplayJournal();malformed.start(0,[invalid]);
   expect(verifyNpcReplay(malformed.read()).ok).toBe(false);
 });
 it('bounds archive size, explicitly stops on oversized state and retains a valid prior checkpoint',()=>{
   const journal=new NpcReplayJournal({maxChars:3000});
   journal.start(0,[actor()]);
   for(let i=0;i<20;i++){journal.capture(i+1,[actor('a',Boolean(i%2))]);}
   const prior=journal.read();
   expect(JSON.stringify(prior).length).toBeLessThanOrEqual(3000);
   expect(prior.dropped).toBeGreaterThan(0);
   journal.capture(22,Array.from({length:64},(_,i)=>actor('a'+i)));
   const archive=journal.read();
   expect(archive.status).toBe('capacity');expect(archive.lastSeq).toBe(prior.lastSeq);
   expect(verifyNpcReplay(archive).ok).toBe(true);
 });
 it('never joins a new epoch to a stopped archive and fails closed on clock reversal',()=>{
   const journal=new NpcReplayJournal();journal.start(20,[actor()]);
   expect(()=>journal.start(20,[])).toThrow('REPLAY_ALREADY_RECORDING');
   journal.capture(21,[actor('a',true)]);journal.capture(1,[actor()]);
   expect(journal.read().status).toBe('capture-error');
   const saved=journal.read();journal.capture(23,[]);
   expect(journal.read()).toEqual(saved);
   journal.start(0,[]);expect(journal.read()).toMatchObject({checkpoint:{tick:0,seq:0},lastSeq:0,dropped:0});
 });
});
