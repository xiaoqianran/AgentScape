import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {createLifeStudioCreator} from '../../apps/agent-host/LifeStudioCreator.js';
import {observatoryCriteria,observatoryCases} from '../../examples/evolution/observatoryInstrument.mjs';

if(process.argv[2]!=='--live') throw Error('Pass --live for billable New API requests');
const modelId=process.argv[3] || 'nvidia/nemotron-3.5-super-vl-120b-a12b';
const {AGENTSCAPE_TEST_LLM_BASE_URL:baseUrl,AGENTSCAPE_TEST_LLM_API_KEY:apiKey}=process.env;
if(!baseUrl||!apiKey) throw Error('Missing New API configuration');
const propose=createLifeStudioCreator({
  configuration:{modelId,baseUrl,apiKey,jsonOutput:true},timeoutMs:60000,maxAttempts:2,
  async request(url,options){
    const start=Date.now();
    const response=await fetch(url,options);
    const data=await response.clone().json().catch(()=>null);
    console.log({http:response.status,ms:Date.now()-start,model:data?.model,usage:data?.usage?.total_tokens,finish:data?.choices?.[0]?.finish_reason});
    return response;
  }
},{
  allowedEnvironments:['monument-hall'],criteria:observatoryCriteria,cases:observatoryCases,
  capabilities:[{source:'asset',name:'open'},{source:'asset',name:'close'}]
});
const directory=await mkdtemp(join(tmpdir(),'studio-live-')),principal={};
try {
  await withResidentShiftHost({directory,principal,playerPrincipal:{},worldId:'town',ownerId:'owner',
    now:()=>1700000000000,pollMs:86400000,autonomy:{policy:async()=>({actionId:'creation_studio'})}
  },async host=>{
    await host.wake(principal);
    const before=host.observe(principal);
    const result=await propose({host,principal,id:'studio-instrument',
      summary:'Design a compact azimuth instrument in monument-hall. One interactive model instrument at [0,0,7]. Use a fixed pedestal and a rotating group with a solid horizontal pointer clear of the pedestal. Group size [1,1,1], collision false. Motion azimuth_pointer around [0,1,0], limits [0,1.45], open 1.35, mass 1, stiffness 80, damping 12. Cycle it open then close using partName azimuth_pointer for both steps. Design the color palette, name and dial markings. Follow these mechanical dimensions in metres: Base box center [0,0.075,0] size [1.4,0.15,1.4], column cylinder [0,0.55,0] size [0.34,0.8,0.34], dial cylinder [0,0.95,0] size [1.48,0.1,1.48], Pivot group [0,1.14,0] parent null, child Pointer box local [0.32,0,0] size [0.58,0.065,0.075], child Spindle cylinder local [0,0,0] size [0.14,0.12,0.14]. Solid parts collision true. Motion node Pivot friction 0.6. All components need parent, shape, position, size, color, collision, id. Use this exact JSON envelope, replacing only the string DRAFT with your own mechanical-draft object. {"schema":"agentscape.skill-candidate","schemaVersion":1,"recipe":{"schema":"agentscape.skill-recipe","schemaVersion":1,"id":"observe_azimuth","version":"1.0.0","description":"Rotate and reset the pointer.","slots":["instrument"],"steps":[{"slot":"instrument","source":"asset","name":"open","partName":"azimuth_pointer","args":{}},{"slot":"instrument","source":"asset","name":"close","partName":"azimuth_pointer","args":{}}]},"world":{"name":"Polar station","environment":{"type":"builtin","id":"monument-hall"},"models":[{"id":"instrument","asset":"DRAFT","position":[0,0,7],"level":"interactive"}]}}'});
    assert.deepEqual(host.observe(principal),before);
    console.log(JSON.stringify({status:result.status,attempts:result.attempts,trials:result.report?.trials?.map(t=>t.passed),usage:result.usage}));
    if(result.status!=='awaiting-approval')process.exitCode=1;
  });
} finally {await rm(directory,{recursive:true,force:true});}
