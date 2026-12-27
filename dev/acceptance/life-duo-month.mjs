import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';

// Isolated accelerated time, real navigation and rule decisions. No external providers.
const directory=await mkdtemp(join(tmpdir(),'life-duo-month-')),principal={},playerPrincipal={};
let minute=0,prior;
const blocked={};
const options={directory,principal,playerPrincipal,worldId:'month',ownerId:'fixture',pollMs:86400000,
  now:()=>1700000000000+minute*60000,autonomy:{policy:'duo',profile:{music:90},peerProfile:{music:90}}};
const progress=h=>{
  const {autonomy,peerState}=h.observe(principal);
  return [autonomy,peerState].map(s=>({...s.totals,practice:s.piano?.sessions??0,meetings:s.bond?.meetings??0}));
};
try{
  for(let day=1;day<=30;day++){
    await withResidentShiftHost(options,async h=>{
      if(prior)assert.deepEqual(progress(h),prior);
      const start=progress(h);
      while(minute<day*1440){
        await h.wake(principal);
        const v=h.observe(principal);
        assert.equal(v.fault,false);
        for(const resident of [v.autonomy,v.peerState]){
          const last=resident.history.at(-1);
          if(last?.minute===minute&&last.status==='blocked')blocked[last.action]=(blocked[last.action]??0)+1;
        }
        const next=Math.min(v.autonomy.next,v.peerState.next);
        assert.ok(next>minute,'resident clock stalled at '+minute);
        minute=Math.min(next,day*1440);
      }
      prior=progress(h);
      prior.forEach((s,i)=>assert.ok(s.verified>(start[i].verified??0)));
      assert.equal(prior[0].meetings,prior[1].meetings);
      if(day===1||day%5===0)console.log(JSON.stringify({day,residents:prior}));
    });
  }
  await withResidentShiftHost(options,async h=>assert.deepEqual(progress(h),prior));
  console.log({blocked});
  assert.ok(prior.every(s=>s.practice>0));
}finally{await rm(directory,{recursive:true,force:true});}
