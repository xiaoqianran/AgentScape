import {describe,it,expect} from 'vitest';
import {NpcDecisionScheduler} from '../../modules/world/runtime/NpcDecisionScheduler.js';

describe('deterministic weighted decision admission',()=>{
  it('matches the original single-lane round robin under changing membership and readiness',()=>{
    const scheduler=new NpcDecisionScheduler();
    let seed=57,next=null;
    const random=n=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n);
    for(let tick=0;tick<480;tick++){
      const entries=Array.from({length:80},(_,i)=>[String(i).padStart(3,'0'),random(5)===0]).filter(()=>random(4)!==0);
      const limit=1+random(7),expected=[],actual=[];
      let start=entries.findIndex(([id])=>next===null||id.localeCompare(next)>=0);
      if(start<0)start=0;
      for(let i=0;i<entries.length&&expected.length<limit;i++){
        const index=(start+i)%entries.length,[id,ready]=entries[index];
        if(ready){expected.push(id);next=entries[(index+1)%entries.length][0];}
      }
      scheduler.run(entries,()=> 'normal',(id,ready)=>{if(ready)actual.push(id);return ready;},limit);
      expect(actual).toEqual(expected);
    }
  });
  it('is work-conserving, bounded and unique for randomized tier membership and eligibility',()=>{
    const scheduler=new NpcDecisionScheduler();
    const tiers=['foreground','normal','background'];
    let seed=781;
    const random=n=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n);
    for(let tick=0;tick<640;tick++){
      const entries=Array.from({length:1+random(150)},(_,i)=>[String(i).padStart(3,'0'),{tier:tiers[random(3)],ready:random(7)<3}]).filter(()=>random(5)!==0);
      const limit=1+random(9),served=[];
      const count=scheduler.run(entries,(_,r)=>r.tier,(id,r)=>{if(r.ready)served.push(id);return r.ready;},limit);
      expect(count).toBe(Math.min(limit,entries.filter(([,r])=>r.ready).length));
      expect(new Set(served).size).toBe(count);
      expect(served.every(id=>entries.find(e=>e[0]===id)[1].ready)).toBe(true);
    }
  });
  it('repeats the same eight saturated slots and resets runtime-local cursors',()=>{
    const scheduler=new NpcDecisionScheduler();
    const entries=['background','foreground','normal'].flatMap(tier=>Array.from({length:24},(_,i)=>[tier+'_'+String(i).padStart(2,'0'),tier]));
    const measure=()=>{
      const selected=[];
      for(let i=0;i<2;i++)scheduler.run(entries,(_,tier)=>tier,(id,tier)=>{selected.push([id,tier]);return true;},4);
      return selected;
    };
    const selected=measure();
    expect(selected.slice(0,7).map(e=>e[1])).toEqual(['foreground','normal','foreground','background','foreground','normal','foreground']);
    expect(selected[7][0]).toBe('background_00');
    scheduler.reset();
    expect(measure()).toEqual(selected);
  });
});
