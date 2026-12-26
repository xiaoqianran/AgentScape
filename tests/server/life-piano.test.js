import {it,expect} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {initial,plan} from '../../apps/life/domain/residents/ResidentRuntime.mjs';
import {lesson} from '../../apps/life/domain/music/Practice.mjs';

it('keeps visits distinct from practice and respects fatigue',()=>{
  expect(plan(initial(),0,'home').view.actions).not.toContain('practice_piano');
  expect(plan({...initial(),energy:15},0,'music_hall').view.actions).toEqual(['home']);
  expect(plan(initial(),0,'music_hall').choice).toBe('practice_piano');
});

it('reopens daily, verifies key travel, adapts touch, slows down and advances without duplicate credit',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'life-piano-')),principal={};
  let now=Date.now(),skill;
  try{
    for(let day=0;day<7;day++){
      await withResidentShiftHost({directory,principal,worldId:'town',ownerId:'owner',now:()=>now,pollMs:999999,autonomy:{}},async h=>{
        expect(h.observe(principal).autonomy.piano).toEqual(skill);
        for(let j=0;j<24;j++){
          await h.wake(principal);
          now+=3600000;
        }
        skill=h.observe(principal).autonomy.piano;
        expect(skill.sessions).toBe(day+1);
        expect(skill.history.at(-1).day).toBe(day);
        expect(skill.notes.every((n,i)=>n.peakMm>6&&(!i||n.atMs>skill.notes[i-1].atMs))).toBe(true);
        if(!day)expect(lesson(skill)).toMatchObject({bpm:70,focus:expect.any(Number)});
      });
    }
    expect(skill.history[2].errorMm).toBeLessThan(skill.history[0].errorMm);
    expect(skill.history.at(-1)).toMatchObject({level:3,hits:9,count:9});
    expect(skill.totalKeys).toBe(skill.history.reduce((n,r)=>n+r.count,0));
  }finally{await rm(directory,{recursive:true,force:true});}
},90000);
