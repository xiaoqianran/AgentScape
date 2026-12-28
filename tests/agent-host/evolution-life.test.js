import {it, expect} from 'vitest';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {approveLifeInstrument,approveLifeObject,createLifeStudioCreator} from '../../apps/agent-host/LifeStudioCreator.js';
import {observatoryCandidate, observatoryCriteria, observatoryCases} from '../../examples/evolution/observatoryInstrument.mjs';

// The original wide dial would overlap the jamb and the resident at the
// old handoff position. Author and independently trial a compact footprint.
const compactCandidate=structuredClone(observatoryCandidate);
compactCandidate.world.models[0].asset.name='Compact sky-dial calibration bench';
for(const component of compactCandidate.world.models[0].asset.components){
  component.position=component.position.map((v,i)=>i===1?v:v*.65);
  if(component.shape!=='group')component.size=component.size.map((v,i)=>i===1&&component.shape!=='sphere'?v:v*.65);
}

it('requires approval before handing an isolated studio design to B and respects revocation', async()=>{
  const directory=await mkdtemp(join(tmpdir(),'life-studio-')), principal={}, player={}, reader={};
  let instrument,permitted=true;
  const propose=createLifeStudioCreator({provider:{kind:'synthetic',id:'studio-fixture',async propose(input){
    expect(input).not.toHaveProperty('memory');
    expect(input).not.toHaveProperty('cases');
    return compactCandidate;
  }}},{
    allowedEnvironments:['monument-hall'], criteria:observatoryCriteria, cases:observatoryCases,
    capabilities:[{source:'asset',name:'open'},{source:'asset',name:'close'}]
  });
  try {
    const options={directory,principal,playerPrincipal:player,grants:new Map([[reader,'life_resident_a']]),worldId:'town',ownerId:'owner',
      now:()=>1700000000000,pollMs:86400000,autonomy:{policy:async()=>({actionId:'creation_studio'})}
    };
    await withResidentShiftHost(options, async host=>{
      const brief={host,principal,id:'studio-instrument',summary:'Build a working observatory instrument.'};
      await expect(propose(brief)).rejects.toThrow('LIFE_STUDIO_VISIT_REQUIRED');
      await host.wake(principal);
      const before=host.observe(principal);
      expect(before.autonomy.history.at(-1)).toMatchObject({action:'creation_studio',status:'verified'});
      for(const actor of [player,reader]) await expect(propose({...brief,principal:actor})).rejects.toThrow('LIFE_STUDIO_FORBIDDEN');
      const result=await propose(brief);
      expect(result.status,JSON.stringify(result.attempts)).toBe('awaiting-approval');
      expect(result.report.trials.every(t=>t.passed)).toBe(true);
      expect(host.observe(principal)).toEqual(before);
      const approval={id:'sky_dial',position:[12,0,2.63],expectedDigest:result.report.digest,
        authorize:()=>true,allowUse:({actor})=>permitted&&actor==='life_resident_b'};
      await expect(approveLifeInstrument(structuredClone(result.report),approval)).rejects.toThrow('LIFE_INSTRUMENT_INVALID');
      await expect(approveLifeInstrument(result.report,{...approval,authorize:()=>false})).rejects.toThrow('SKILL_TRIAL_APPROVAL_DENIED');
      await expect(approveLifeObject(result.report,approval)).rejects.toThrow('LIFE_CREATION_PURPOSE_MISMATCH');
      instrument=await approveLifeInstrument(result.report,approval);
      await expect(propose(brief)).rejects.toThrow('LIFE_STUDIO_VISIT_USED');
    });
    await withResidentShiftHost(options, async host=>{
      await expect(propose({host,principal,id:'retry',summary:'Retry after restart.'})).rejects.toThrow('LIFE_STUDIO_VISIT_USED');
    });
    const peer={},duo={...options,grants:new Map([[peer,'life_resident_b']]),
      autonomy:{policy:'duo',peerProfile:{music:0,sociability:0,curiosity:0},affordances:instrument}};
    await withResidentShiftHost(duo,async host=>{
      await host.wake(principal);
      const v=host.observe(peer);
      expect(v.autonomy).toBeUndefined();
      const event=v.peerState.history.at(-1);
      expect(event,JSON.stringify(event)).toMatchObject({action:'use:sky_dial:cycle_azimuth_observation@1.0.0',status:'verified'});
      expect(new Set(event.use.jobs).size).toBe(2);
    });
    permitted=false;
    await withResidentShiftHost({...duo,now:()=>1700000000000+240*60000},async host=>{
      await host.wake(principal);
      const events=host.observe(peer).peerState.history;
      expect(events.filter(e=>e.action.startsWith('use:sky_dial'))).toHaveLength(1);
      expect(events.at(-1).minute).toBe(240);
    });
  } finally { await rm(directory,{recursive:true,force:true}); }
},60000);
