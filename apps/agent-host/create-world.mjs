import {mkdir,writeFile,open} from 'node:fs/promises';
import {parseArgs} from 'node:util';
import {resolve,join} from 'node:path';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {installHeadlessAssetIO} from '../mcp-server/HeadlessAssetIO.js';

import {proposeWorldFromBrief,openApprovedWorld} from './WorldFromBrief.mjs';

const {values,positionals}=parseArgs({allowPositionals:true,options:{approve:{type:'boolean'},proposal:{type:'string'}}});
const [brief,destination]=positionals;
if(positionals.length!==2)
  throw Error('Usage: node [--env-file=.env.local] apps/agent-host/create-world.mjs "EXHIBIT BRIEF" NEW_DIRECTORY [--proposal CANDIDATE.json] [--approve]');
const {AGENTSCAPE_TEST_LLM_BASE_URL:baseUrl,AGENTSCAPE_TEST_LLM_API_KEY:apiKey,AGENTSCAPE_TEST_LLM_MODEL:modelId}=process.env;
let options,origin;
if(values.proposal){
  const f=await open(values.proposal,'r');
  let data;
  try{
    const s=await f.stat();if(!s.isFile()||s.size>131072)throw Error('WORLD_PROPOSAL_LIMIT');
    data=JSON.parse(await f.readFile('utf8'));
  }finally{await f.close();}
  origin='local-proposal';
  options={provider:{kind:'rule',id:'local_data_import',propose:()=>structuredClone(data)}};
}else{
  if(!baseUrl||!apiKey||!modelId)throw Error('WORLD_MODEL_UNCONFIGURED');
  origin='llm';options={configuration:{baseUrl,apiKey,modelId,jsonOutput:true,taskCompilerDisableThinking:true}};
}
const out=resolve(destination);
await mkdir(out); // Refuse to overwrite an existing project, even on failure.
const write=(file,value)=>writeFile(join(out,file),JSON.stringify(value,null,2),'utf8');
installHeadlessAssetIO();
const result=await proposeWorldFromBrief(brief,{...options,maxAttempts:1,maxTokens:3000,timeoutMs:55000});
await write('trial-report.json',result);
if(result.report?.candidate)await write('candidate.json',result.report.candidate); // Data only; a later run must retrial and reauthorize.
const model=origin==='llm'?modelId:null;
console.log(JSON.stringify({status:result.status,origin,model,usage:result.usage,attempts:result.attempts}));
if(result.status!=='awaiting-approval')process.exitCode=1;
else if(values.approve){
  const approved=await openApprovedWorld(result.report,{expectedDigest:result.report.digest,
    authorize:r=>r===result.report,allowUse:()=>true});
  const {scene,actorId,bundle:initial}=approved;
  let reopened,readOnly;
  try{
    // Sanity-check that opening content cannot implicitly restore a resident grant.
    const state={energy:85,enjoyment:30,profile:{curiosity:90},history:[]};
    readOnly=await approved.reopen(initial,()=>false);
    if(readOnly.rank(state,0).length)throw Error('WORLD_PERMISSION_LEAK');
    const session=await approved.reopen(initial,()=>true);reopened=session.scene;
    const [offer]=session.rank(state,0);
    if(!offer)throw Error('NO_PERCEIVED_USE');
    const use=await session.execute(offer.action,async({job})=>{
      for(let t=0;t<2400;t++){
        if(reopened.getJob(job.id).status!=='running')return;
        reopened.step();if(t%12===0)await yieldTurn();else await Promise.resolve();
      }
      throw Error('WORLD_JOB_BUDGET');
    });
    if(!use.verified)throw Error('RESIDENT_USE_FAILED: '+JSON.stringify(use));
    const after=(await reopened.save()).value;
    const evidence={actor:actorId,selected:offer.action,approach:offer.approach,objectCount:initial.project.objects.length,
      world:initial.project.name,contentLock:initial.lock.content,jobs:use.jobs.map(id=>reopened.getJob(id)),
      origin,model,usage:result.usage};
    await write('world.json',initial);
    await write('world-after-use.json',after);await write('resident-evidence.json',evidence);
    console.log(JSON.stringify({world:evidence.world,objectCount:evidence.objectCount,selected:evidence.selected,
      approach:evidence.approach,jobs:use.jobs,output:out}));
  }finally{readOnly?.scene.close();reopened?.close();scene.close();}
}else console.log('Trials only. No production world or resident permission was granted.');
