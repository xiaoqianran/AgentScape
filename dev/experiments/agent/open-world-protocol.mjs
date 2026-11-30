import {createHash,randomUUID} from 'node:crypto';
import {acceptedSceneChecks} from '../../../application/agent/TaskEvidence.js';

// Experiment policy, not a new runtime or security sandbox.
export const BLIND_TOOLS=Object.freeze(['scene_observe','scene_interact','scene_job','scene_verify']);
export const fail=code=>Object.assign(new Error(code),{code});
export function requireFact(condition,code){if(!condition)throw fail(code);}
export const canonical=value=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
export const equal=(a,b)=>canonical(a)===canonical(b);
export const digest=value=>createHash('sha256').update(canonical(value)).digest('hex');
export const sourceDigest=project=>digest({source:project.source,entry:project.entry??'main.js',files:project.files??{},resources:project.resources??{}});
export const actionKey=(target,name)=>JSON.stringify([target,name]);
const scalar=v=>v===null||['string','boolean','number'].includes(typeof v);

export function toolPayload(response){
  requireFact(!response?.isError,'EXPERIMENT_TOOL_FAILED');
  const text=response?.content?.find(v=>v.type==='text')?.text;
  requireFact(typeof text==='string','EXPERIMENT_TOOL_PAYLOAD_MISSING');
  return JSON.parse(text);
}
export async function invoke(connection,name,args={},signal){
  signal?.throwIfAborted();
  const tool=connection.tools.find(t=>t.name===name);
  requireFact(tool,'EXPERIMENT_TOOL_UNAVAILABLE');
  return toolPayload(await tool.execute(randomUUID(),args,signal));
}

export function readBinding(page){
  const b=page?.projectBinding;
  requireFact(b&&typeof b.projectId==='string'&&typeof b.runtimeId==='string'&&
    Number.isSafeInteger(b.projectRevision)&&b.projectRevision===b.runningRevision&&
    Number.isSafeInteger(page.revision),'EXPERIMENT_ACTIVE_PROJECT_REQUIRED');
  return {...b,sceneRevision:page.revision};
}
export function assertBinding(actual,expected,{sceneRevision=false}={}){
  for(const key of ['projectId','projectRevision','runtimeId',...(sceneRevision?['sceneRevision']:[])])
    if(expected?.[key]!=null)requireFact(actual[key]===expected[key],'EXPERIMENT_WORLD_CHANGED');
  return actual;
}

// Full observation, not the paginated object-only projection. Do not expose source,
// resources, project metadata, or the creator's transcript to the explorer.
export function projectSurface(observation){
  requireFact(observation?.schema==='agentscape.scene-observation'&&Array.isArray(observation.project?.entities),'EXPERIMENT_FULL_OBSERVATION_REQUIRED');
  const entities=observation.project.entities.map(e=>({
    id:e.id,label:e.label,description:e.description,state:e.stateProviders?.project??e.state,
    actions:(e.actions??[]).filter(a=>a.execution==='project-action').map(a=>({
      name:a.name,description:a.description,parameters:a.parameters,
      available:a.available===true,verification:a.verification
    })).sort((a,b)=>a.name.localeCompare(b.name))
  })).sort((a,b)=>a.id.localeCompare(b.id));
  requireFact(new Set(entities.map(e=>e.id)).size===entities.length,'EXPERIMENT_DUPLICATE_ENTITY');
  requireFact(Buffer.byteLength(JSON.stringify(entities))<=512*1024,'EXPERIMENT_SURFACE_LIMIT');
  return {revision:observation.revision,entities};
}
export function actionCatalog(surface){
  return new Map(surface.entities.flatMap(e=>e.actions.filter(a=>a.verification==='project-defined')
    .map(a=>[actionKey(e.id,a.name),{target:e.id,...a}])));
}
export async function observeProject(connection,expected,signal){
  const before=assertBinding(readBinding(await invoke(connection,'scene_observe',{limit:1},signal)),expected);
  const surface=projectSurface(await invoke(connection,'scene_observe',{},signal));
  const after=assertBinding(readBinding(await invoke(connection,'scene_observe',{limit:1},signal)),before,{sceneRevision:true});
  requireFact(surface.revision===after.sceneRevision,'EXPERIMENT_OBSERVATION_RACE');
  return {binding:after,surface};
}
export function assertCheckpoint(receipt,binding){
  const p=receipt?.value;
  requireFact(receipt?.status==='succeeded'&&receipt.projectId===binding.projectId&&
    receipt.runtimeId===binding.runtimeId&&receipt.projectRevision===binding.projectRevision&&receipt.revision===binding.sceneRevision&&
    p?.schema==='agentscape.code-project'&&p.id===binding.projectId&&/^[a-f0-9]{64}$/.test(p.integrity??''),
    'EXPERIMENT_CHECKPOINT_INVALID');
  return p;
}
const entity=(s,id)=>s.entities.find(e=>e.id===id);
const changedScalars=(before,after)=>Object.keys(after??{}).filter(key=>Object.hasOwn(before??{},key)&&scalar(after[key])&&!equal(before[key],after[key])).sort();

// The creator's verifier alone is insufficient: independently compare the
// observed target state, the terminal receipt, and the exact live revision.
export function evaluateAction(record){
  const {target,name,job,before,after,checks}=record;
  const key=actionKey(target,name), result=job?.result, value=result?.value;
  const reject=reason=>({key,target,name,jobId:record.jobId,verified:false,reason});
  if(!job||job.id!==record.jobId||job.status!=='succeeded'||result?.status!=='succeeded'||
    result.verification?.status!=='verified'||value?.evidenceKind!=='project-defined'||
    value.verified!==true||value.targetId!==target||value.action!==name)return reject('TERMINAL_RECEIPT_UNVERIFIED');
  if(!before||!after||before.binding.runtimeId!==after.binding.runtimeId||
    before.binding.projectId!==after.binding.projectId||before.binding.projectRevision!==after.binding.projectRevision||
    result.revision!==after.binding.sceneRevision||after.binding.sceneRevision<=before.binding.sceneRevision)
    return reject('ACTION_BINDING_MISMATCH');
  const old=entity(before.surface,target)?.state, next=entity(after.surface,target)?.state;
  if(!old||!next||!equal(old,value.before)||!equal(next,value.after))return reject('OBSERVED_STATE_MISMATCH');
  const changed=changedScalars(old,next);
  if(!changed.length)return reject('NO_DURABLE_SCALAR_CHANGE');
  if(!Array.isArray(checks)||changed.some((k,i)=>!checks.some(c=>c.id==='state-'+i&&c.kind==='state-equals'&&
    c.targetId===target&&c.stateKey===k&&c.source==='project'&&c.verified===true&&equal(c.actual,next[k])&&equal(c.expected,next[k]))))
    return reject('INDEPENDENT_STATE_CHECK_FAILED');
  return {key,target,name,jobId:record.jobId,verified:true,changedKeys:changed,evidenceKind:'project-defined',physicsVerified:false};
}
export function stateCriteria(record){
  const old=entity(record.before.surface,record.target)?.state;
  const next=entity(record.after.surface,record.target)?.state;
  const changed=changedScalars(old,next);
  requireFact(changed.length<=32,'EXPERIMENT_STATE_CHECK_LIMIT');
  return changed.map((stateKey,i)=>({id:'state-'+i,kind:'state-equals',targetId:record.target,stateKey,source:'project',value:next[stateKey]}));
}
export function scorePhase(records,{minimum=2,exclude=[]}={}){
  const evaluated=records.map(evaluateAction);
  const forbidden=new Set(exclude), seenJobs=new Set(), seenActions=new Set();
  for(const r of evaluated){
    if(!r.verified||seenJobs.has(r.jobId)||forbidden.has(r.key))continue;
    seenJobs.add(r.jobId);seenActions.add(r.key);
  }
  return {passed:seenActions.size>=minimum,minimum,distinctVerified:seenActions.size,creditedActions:[...seenActions],evaluated};
}
export function compareRestoration(before,after,oldSource,newSource){
  const identity=before.binding.projectId===after.binding.projectId&&before.binding.runtimeId!==after.binding.runtimeId;
  const state=equal(before.surface.entities.map(e=>[e.id,e.state]),after.surface.entities.map(e=>[e.id,e.state]));
  const contracts=equal(before.surface.entities.map(e=>[e.id,e.actions]),after.surface.entities.map(e=>[e.id,e.actions]));
  const source=oldSource===newSource;
  return {passed:identity&&state&&contracts&&source,identity,state,contracts,source};
}

/** A fresh Pi context; only these four tools are delivered to the model.
 * Unscoped MCP is intentional: the current scoped server omits scene_interact/job.
 * Every action is guarded by the exact live project/runtime binding.
 * This is a benchmark role boundary, not isolation of arbitrary trusted JS.
 */
export function createBlindConnector({connect,expected,records,maxActions=12,onRecord=async()=>{}}){
  return async options=>{
    const c=await connect({...options,projectScope:undefined});
    try{
      requireFact(c.worldSessionId===expected.worldSessionId,'EXPERIMENT_SESSION_CHANGED');
      requireFact(BLIND_TOOLS.every(name=>c.tools.some(t=>t.name===name)),'EXPERIMENT_BLIND_TOOLS_UNAVAILABLE');
      await observeProject(c,expected,options.signal);
      const seen=new Map();
      const snapshot=signal=>observeProject(c,expected,signal);
      const persist=async()=>onRecord(records);
      const tools=c.tools.filter(t=>BLIND_TOOLS.includes(t.name)).map(tool=>({
        ...tool,
        description:tool.name==='scene_observe'?'Discover public project entities, state, action schemas and availability. Omit limit; no source is available.':tool.description,
        execute:async(callId,params={},signal)=>{
          const current=await snapshot(signal);
          if(tool.name==='scene_observe'){
            const target=params.target;
            const value=target?entity(current.surface,target):{schema:'agentscape.experiment-observation',...current.surface};
            requireFact(value,'EXPERIMENT_UNKNOWN_ENTITY');
            return {content:[{type:'text',text:JSON.stringify(value)}],details:{tool:tool.name,worldSessionId:c.worldSessionId,operationId:callId}};
          }
          if(tool.name==='scene_interact'){
            requireFact(records.length<maxActions,'EXPERIMENT_ACTION_BUDGET');
            requireFact(!records.some(r=>!r.job||r.job.status==='running'),'EXPERIMENT_WAIT_FOR_JOB');
            const {action,target,name,args}=params.interaction??{};
            requireFact(['invoke','custom'].includes(action)&&typeof target==='string'&&typeof name==='string'&&
              actionCatalog(current.surface).get(actionKey(target,name))?.available,'EXPERIMENT_ACTION_NOT_DISCOVERED');
            const result=await tool.execute(callId,{interaction:{action:'invoke',source:'project',target,name,args:args??{}}},signal);
            const job=toolPayload(result);
            requireFact(typeof job.id==='string'&&!seen.has(job.id),'EXPERIMENT_JOB_ID_INVALID');
            const record={target,name,jobId:job.id,before:current,job:null};
            records.push(record);seen.set(job.id,record);await persist();
            return result;
          }
          if(tool.name==='scene_job'){
            const record=seen.get(params.jobId);
            requireFact(record,'EXPERIMENT_FOREIGN_JOB');
            const response=await tool.execute(callId,{jobId:params.jobId},signal);
            const job=toolPayload(response);
            if(job.status!=='running'&&!record.job){
              record.job=job;
              record.after=await snapshot(signal);
              if(job.status==='succeeded'){
                const criteria=stateCriteria(record);
                if(criteria.length){
                  const verification=await invoke(c,'scene_verify',{criteria},signal);
                  requireFact(verification.revision===record.after.binding.sceneRevision,'EXPERIMENT_VERIFICATION_REVISION_MISMATCH');
                  record.checks=acceptedSceneChecks(verification);
                  assertBinding((await snapshot(signal)).binding,record.after.binding,{sceneRevision:true});
                }
              }
              await persist();
            }
            return response;
          }
          // No model-provided acceptance criteria can replace the evaluator.
          requireFact(Array.isArray(params.criteria)&&params.criteria.length>0&&params.criteria.length<=32&&
            params.criteria.every(c=>['world-valid','object-exists','state-equals','interaction-verified'].includes(c.kind)),
            'EXPERIMENT_CRITERIA_NOT_ALLOWED');
          const response=await tool.execute(callId,{criteria:params.criteria},signal);
          assertBinding((await snapshot(signal)).binding,current.binding,{sceneRevision:true});
          return response;
        }
      }));
      return {...c,tools};
    }catch(error){await c.close();throw error;}
  };
}
