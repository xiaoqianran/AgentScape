import {randomBytes,randomUUID} from 'node:crypto';
import {mkdir,writeFile,appendFile,rename} from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {setTimeout as sleep} from 'node:timers/promises';
import {startServer} from '../../../apps/mcp-server/main.mjs';
import {createAgentHost,getConfig,loadPrivateEnv} from '../../../apps/agent-host/AgentHost.mjs';
import {connectStudioMcp} from '../../../apps/agent-host/McpWorldTools.js';
import {runPiAgent} from '../../../apps/agent-host/PiAgentBackend.js';
import {captureStudioVisual} from '../../../apps/agent-host/VisualReview.js';
import {acceptedSceneChecks} from '../../../application/agent/TaskEvidence.js';
import {BLIND_TOOLS,fail,requireFact,invoke,observeProject,assertBinding,actionCatalog,
  assertCheckpoint,sourceDigest,compareRestoration,scorePhase,createBlindConnector,equal} from './open-world-protocol.mjs';

const {values}=parseArgs({options:{
  'studio-port':{type:'string',default:'15181'},'mcp-port':{type:'string',default:'39181'},
  'agent-port':{type:'string',default:'39182'},'timeout-ms':{type:'string',default:'900000'},
  'visual-revisions':{type:'string',default:'2'},'output':{type:'string',default:'artifacts/open-world'},
  'explorer-model':{type:'string'},'goal':{type:'string'}
}});
const integer=(key,min,max)=>{const v=Number(values[key]);requireFact(Number.isSafeInteger(v)&&v>=min&&v<=max,'EXPERIMENT_OPTION_INVALID');return v;};
const studioPort=integer('studio-port',1024,65535),mcpPort=integer('mcp-port',1024,65535),agentPort=integer('agent-port',1024,65535);
requireFact(new Set([studioPort,mcpPort,agentPort]).size===3,'EXPERIMENT_PORT_COLLISION');
const timeoutMs=integer('timeout-ms',10000,3600000),visualMaxRevisions=integer('visual-revisions',1,3);
loadPrivateEnv('.env.local');
const origin='http://127.0.0.1:'+studioPort, token=randomBytes(32).toString('hex');
const runId=randomUUID(),root=path.resolve(values.output,runId);
await mkdir(root,{recursive:true});
const config={...getConfig(process.env),mcpToken:token,mcpUrl:'http://127.0.0.1:'+mcpPort+'/agent-mcp',
  visualReviewMode:'on',visualMaxRevisions,taskAcceptanceMode:'world',
  // Previous live run exhausted the entire output budget on reasoning.
  // Experiment-only option; not a production AgentHost default.
  disableThinking:process.env.AGENTSCAPE_EXPERIMENT_DISABLE_THINKING!=='0'};
const explorerConfig={...config,modelId:values['explorer-model']||config.modelId};
const controller=new AbortController(),signal=AbortSignal.any([controller.signal,AbortSignal.timeout(timeoutMs)]);
const abort=()=>controller.abort();process.once('SIGINT',abort);process.once('SIGTERM',abort);
const report={schema:'agentscape.open-world-experiment',schemaVersion:1,runId,status:'incomplete',
  creatorModel:config.modelId,explorerModel:explorerConfig.modelId,visualModel:config.visualModelId,
  limits:{timeoutMs,visualMaxRevisions,maxActionsPerPhase:12},stages:{},startedAt:new Date().toISOString()};
let server,host,connection,creatorStarted=false,creatorFinished=false,phase='bootstrap';
const file=(name,ext='json')=>path.join(root,name+'.'+ext);
async function save(name,data){const dest=file(name);await writeFile(dest+'.tmp',JSON.stringify(data,null,2)+'\n');await rename(dest+'.tmp',dest);}
const event=async(type,data)=>appendFile(file('events','jsonl'),JSON.stringify({at:new Date().toISOString(),type,...data})+'\n');
async function mark(name,data){phase=name;report.stages[name]=data;await save('report',report);console.log(name,JSON.stringify(data));}
async function call(name,args={},s=signal){return invoke(connection,name,args,s);}
async function checkpoint(name,expected){
  const observed=await observeProject(connection,expected,signal);
  const receipt=await call('studio_project',{operation:'save'});
  const project=assertCheckpoint(receipt,observed.binding);
  const after=await observeProject(connection,expected,signal);
  assertBinding(after.binding,observed.binding,{sceneRevision:true});
  requireFact(equal(after.surface,observed.surface),'EXPERIMENT_STATE_CHANGED_DURING_SAVE');
  const {value,...metadata}=receipt;
  await save(name+'-world',project);await save(name+'-receipt',{...metadata,integrity:value.integrity});
  await save(name+'-observation',observed);
  return {observed,project};
}
async function capture(name,expected){
  const world={...expected,worldSessionId:connection.worldSessionId};
  const image=await captureStudioVisual({configuration:config,expectedWorld:world,signal});
  await writeFile(file(name,'jpg'),Buffer.from(image.imageBase64,'base64'));
  const {imageBase64,...metadata}=image;await save(name+'-capture',metadata);
  return metadata;
}
async function verifyWorld(name,expected){
  const before=await observeProject(connection,expected,signal);
  const value=await call('scene_verify',{criteria:[{id:'experiment-world-valid',kind:'world-valid'}]});
  const after=await observeProject(connection,expected,signal);
  assertBinding(after.binding,before.binding,{sceneRevision:true});
  await save(name+'-verification',value);
  requireFact(value.revision===before.binding.sceneRevision&&acceptedSceneChecks(value).some(c=>c.id==='experiment-world-valid'&&c.kind==='world-valid'),'EXPERIMENT_WORLD_UNVERIFIED');
}
async function verifyPlayback(expected){
  const args={command:'status',expectedRevision:expected.projectRevision,expectedRuntimeId:expected.runtimeId};
  const before=await call('scene_timeline',args);
  requireFact(before.runtimeId===expected.runtimeId&&before.paused===false&&Number.isSafeInteger(before.frames),'EXPERIMENT_PLAYBACK_UNAVAILABLE');
  const deadline=Date.now()+15000;
  while(Date.now()<deadline){
    await sleep(250,undefined,{signal});
    const after=await call('scene_timeline',args);
    if(after.runtimeId===expected.runtimeId&&after.paused===false&&after.frames>before.frames&&after.elapsedSeconds>before.elapsedSeconds){
      await save('restored-playback',{before,after});return {passed:true,frames:after.frames-before.frames};
    }
  }
  throw fail('EXPERIMENT_RESTORED_PLAYBACK_STALLED');
}
const goal=values.goal||'Invent an original, visually sophisticated surreal universe with unusual spatial laws, atmospheric lighting and coherent artistic direction. Give visitors meaningful discoveries and interaction, not a showcase of ordinary props.';
const creatorPrompt=[
  'Create a new world from a blank draft. '+goal,
  'Use the prepared project and native Three.js freely. No existing demo source, cups, cabinets, fixed levels or prescribed asset vocabulary.',
  'Build a complete small runnable core first, then iterate with focused file edits. Ensure good composition, depth, lighting, material contrast, animated effects and a legible main camera.',
  'Register at least three distinct discoverable custom actions with descriptions, JSON argument schemas and honest verify callbacks. Each must change at least one durable scalar field of its target entity, independently observable through read(). Public entity state is for durable interaction state, not wall clocks, frame counters, random samples, source code or secrets. Keep transient animation state private. Ensure at least three actions can be explored across the world, including after restoration.',
  'Serialize and restore all durable state. Run the revision, observe it, inspect geometry, save and verify world-valid. Use actual results, never invent evidence.',
  'Do not access external networks, host secrets, other browser storage or arbitrary host APIs from project code. Use only the world APIs and Three.js.'
].join('\n');
async function creatorRun(){
  creatorStarted=true;
  const response=await fetch('http://127.0.0.1:'+agentPort+'/run',{method:'POST',headers:{origin,'content-type':'application/json',accept:'application/x-ndjson'},
    body:JSON.stringify({runId:'open_'+runId,backend:'pi',prompt:creatorPrompt}),signal});
  requireFact(response.ok&&response.body,'EXPERIMENT_CREATOR_HTTP_FAILED');
  let result,buffer='';
  const handle=async line=>{
    if(!line.trim())return;
    const e=JSON.parse(line);
    if(e.type==='run.result'){result=e.result;await save('creator',result);}
    else if(e.type!=='text.delta'){await event('creator-event',{event:e});console.log('CREATOR',JSON.stringify(e));}
    if(e.type==='run.error')throw fail(e.code||'EXPERIMENT_CREATOR_FAILED');
  };
  for await(const chunk of response.body.pipeThrough(new TextDecoderStream())){
    buffer+=chunk;let n;while((n=buffer.indexOf('\n'))>=0){await handle(buffer.slice(0,n));buffer=buffer.slice(n+1);}
  }
  await handle(buffer);creatorFinished=true;
  requireFact(result?.world?.projectId,'EXPERIMENT_CREATOR_NO_WORLD');
  return result;
}
async function explore(name,expected,exclude=[],minimum=2){
  phase=name;const records=[];
  const prompt=[
    'You are an independent visitor in an unfamiliar world. You have no source code, no creator transcript and no solution.',
    'Use scene_observe without pagination to discover public entities and capabilities. Infer the meaning of available actions.',
    'Perform at least '+minimum+' distinct meaningful custom actions. Use the returned action schema, wait for each scene_job terminal result, then re-observe and verify actual state.',
    exclude.length?'Continue from the restored world. Discover a different action if possible. Already explored action identities (not solutions): '+exclude.join(', '):'Do not repeat the same action to inflate progress.',
    'Verify world-valid. Describe what you found; a text claim is not evidence.'
  ].join('\n');
  let journal=Promise.resolve(),journalError;
  const output=await runPiAgent({prompt,configuration:explorerConfig,signal,
    mcpConnector:createBlindConnector({connect:connectStudioMcp,expected,records,maxActions:12,onRecord:r=>save(name+'-actions',r)}),
    emit:e=>{if(e.type!=='text.delta'){journal=journal.then(()=>event(name+'-event',{event:e})).catch(error=>{journalError??=error;});console.log(name,JSON.stringify(e));}}
  });
  await journal;if(journalError)throw journalError;await save(name+'-agent',output);await save(name+'-actions',records);
  const score=scorePhase(records,{minimum,exclude});await save(name+'-score',score);
  requireFact(!output.error&&!output.retryLimit&&!['error','length','aborted','cancelled'].includes(output.finishReason)&&
    records.every(r=>r.job&&r.job.status!=='running'),'EXPERIMENT_EXPLORER_INCOMPLETE');
  await verifyWorld(name,expected);
  await mark(name,score);
  requireFact(score.passed,'EXPERIMENT_DISTINCT_ACTIONS_INSUFFICIENT');
  return score;
}
try{
  await save('report',report);await save('configuration',{goal,creatorPrompt,creatorModel:config.modelId,explorerModel:explorerConfig.modelId,
    visualModel:config.visualModelId,blindTools:BLIND_TOOLS,disableThinking:config.disableThinking,visualMaxRevisions,timeoutMs});
  requireFact(config.apiKey&&config.baseUrl&&config.modelId,'MODEL_UNCONFIGURED');
  server=await startServer({port:mcpPort,tokens:[{identity:'open-world-experiment',token}],root:path.join(root,'sessions'),
    dataRoot:path.join(root,'assets'),studioOrigins:[origin]});
  host=createAgentHost({config,port:agentPort,origins:new Set([origin])});await host.listen();
  console.log('READY',JSON.stringify({root,studio:origin+'/studio/?page=world&mcpPort='+mcpPort,model:config.modelId}));
  phase='connect';
  const deadline=Date.now()+120000;
  while(Date.now()<deadline&&!connection){signal.throwIfAborted();try{connection=await connectStudioMcp({url:config.mcpUrl,token,signal});}catch{await sleep(1000,undefined,{signal});}}
  requireFact(connection,'STUDIO_NOT_CONNECTED');
  await mark('connect',{worldSessionId:connection.worldSessionId});
  phase='creator';
  const creator=await creatorRun();
  await mark('creator',{taskStatus:creator.taskStatus,verified:creator.verified,visual:creator.visual?.status??null,usage:creator.usage??null,world:creator.world});
  requireFact(creator.taskStatus==='completed'&&creator.verified===true&&creator.visual?.status==='passed','EXPERIMENT_CREATOR_NOT_ADMITTED');
  const expected={...creator.world,worldSessionId:connection.worldSessionId};
  requireFact(creator.world.worldSessionId===connection.worldSessionId,'EXPERIMENT_SESSION_CHANGED');
  const created=await observeProject(connection,expected,signal);
  const catalog=actionCatalog(created.surface);
  await save('created-observation',created);
  requireFact(catalog.size>=3,'EXPERIMENT_ACTION_CATALOG_INSUFFICIENT');
  await verifyWorld('created',expected);
  await capture('created',created.binding);
  const first=await explore('explore',expected,[],2);
  phase='restore';
  const live=await observeProject(connection,expected,signal);
  await capture('explored',live.binding);
  // Code Project save already freezes writes and frames during capture.
  // Keep the simulation running so restoration does not inherit an artificial pause.
  const saved=await checkpoint('before-close',expected);
  const closed=await call('studio_project',{operation:'close'});
  requireFact(closed.status==='project-closed','EXPERIMENT_CLOSE_FAILED');
  const opened=await call('studio_project',{operation:'open',id:saved.project.id});
  requireFact(opened.status==='project-opened'&&opened.id===saved.project.id,'EXPERIMENT_OPEN_FAILED');
  const running=await call('studio_project',{operation:'run',expectedRevision:opened.revision});
  requireFact(running.status==='project-running'&&running.id===saved.project.id&&running.runtimeId!==saved.observed.binding.runtimeId,
    'EXPERIMENT_FRESH_RUNTIME_REQUIRED');
  const restoredExpected={worldSessionId:connection.worldSessionId,projectId:saved.project.id,projectRevision:running.revision,runtimeId:running.runtimeId};
  const restored=await checkpoint('after-reopen',restoredExpected);
  const restoration=compareRestoration(saved.observed,restored.observed,sourceDigest(saved.project),sourceDigest(restored.project));
  await save('restoration-comparison',restoration);
  requireFact(restoration.passed,'EXPERIMENT_RESTORE_MISMATCH');
  const oldJobs=[];
  for(const jobId of new Set(first.evaluated.filter(r=>r.verified).map(r=>r.jobId))){
    let rejected=false;
    try{await call('scene_job',{jobId});}catch{signal.throwIfAborted();rejected=true;}
    await observeProject(connection,restoredExpected,signal);
    oldJobs.push({jobId,rejected});
  }
  await save('old-jobs-after-reopen',oldJobs);
  requireFact(oldJobs.length>0&&oldJobs.every(j=>j.rejected),'EXPERIMENT_OLD_JOB_REUSED');
  await verifyWorld('restored',restoredExpected);
  const playback=await verifyPlayback(restoredExpected);
  await mark('restore',{...restoration,oldJobsRejected:oldJobs.length,playback});
  await capture('restored',restored.observed.binding);
  const second=await explore('continue',restoredExpected,first.creditedActions,1);
  phase='final';
  const final=await checkpoint('final',restoredExpected);
  await capture('final',final.observed.binding);
  await verifyWorld('final',restoredExpected);
  report.status='passed';report.score={createdActions:catalog.size,distinctVerified:first.distinctVerified+second.distinctVerified,
    restoration:{...restoration,oldJobsRejected:oldJobs.length,playback},visual:creator.visual.status,physicsVerified:false};report.finalWorld=final.observed.binding;
  await mark('final',report.score);
}catch(error){
  report.status=signal.aborted?'cancelled':'failed';report.failure={stage:phase,code:error.code||error.name||'EXPERIMENT_FAILED'};
  console.error('EXPERIMENT',JSON.stringify(report.failure));process.exitCode=1;
}finally{
  report.finishedAt=new Date().toISOString();
  try{await save('report',report);}catch(error){console.error('REPORT_WRITE_FAILED',error.code||error.name);process.exitCode=1;}
  if(creatorStarted&&!creatorFinished&&host){try{await fetch('http://127.0.0.1:'+agentPort+'/cancel',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({runId:'open_'+runId}),signal:AbortSignal.timeout(3000)});}catch{}}
  await connection?.close().catch(()=>{});await host?.close().catch(()=>{});await server?.close().catch(()=>{});
  process.removeListener('SIGINT',abort);process.removeListener('SIGTERM',abort);
  console.log('RESULT',JSON.stringify({status:report.status,root,score:report.score??null}));
}
