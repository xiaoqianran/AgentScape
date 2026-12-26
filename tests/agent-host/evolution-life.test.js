import {it, expect} from 'vitest';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {createLifeStudioCreator} from '../../apps/agent-host/LifeStudioCreator.js';
import {observatoryCandidate, observatoryCriteria, observatoryCases} from '../../examples/evolution/observatoryInstrument.mjs';

it('runs one isolated design after a verified studio visit without changing Life', async()=>{
  const directory=await mkdtemp(join(tmpdir(),'life-studio-')), principal={}, player={}, reader={};
  const propose=createLifeStudioCreator({provider:{kind:'synthetic',id:'studio-fixture',async propose(input){
    expect(input).not.toHaveProperty('memory');
    expect(input).not.toHaveProperty('cases');
    return observatoryCandidate;
  }}},{
    allowedEnvironments:['monument-hall'], criteria:observatoryCriteria, cases:observatoryCases,
    capabilities:[{source:'asset',name:'open'},{source:'asset',name:'close'}]
  });
  try {
    await withResidentShiftHost({directory,principal,playerPrincipal:player,grants:new Map([[reader,'life_resident_a']]),worldId:'town',ownerId:'owner',
      now:()=>1700000000000,pollMs:86400000,autonomy:{policy:async()=>({actionId:'creation_studio'})}
    }, async host=>{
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
      await expect(propose(brief)).rejects.toThrow('LIFE_STUDIO_VISIT_USED');
    });
  } finally { await rm(directory,{recursive:true,force:true}); }
},60000);
