import * as z from 'zod/v4';
import {rankActions} from './ResidentUtility.mjs';
import {residentGrowthChoice} from './ResidentCommitments.mjs';
import {openDecision} from './ResidentExploration.mjs';

const listed=z.strictObject({actionId:z.string(),goal:z.unknown().optional()});

// Treat a policy response as a single proposal. Never commit a partial goal,
// a made-up action, or model-supplied evidence from a malformed response.
function readDecision(plan,value,reject=()=>{}){
  const {view}=plan;
  if(view.exploration){
    const decision=openDecision(view,value,plan.procedures,plan.book,plan.researchHistory,message=>{reject(message);return null;});
    if(decision)return {...decision,source:'model'};
  }
  const result=listed.safeParse(value);
  if(!result.success||!view.actions.includes(result.data.actionId))return null;
  const {actionId:action}=result.data;
  if(!Object.hasOwn(result.data,'goal'))return {action,source:'model'};
  const goal=residentGrowthChoice(plan.growth,result.data.goal);
  return goal?{action,source:'model',goal}:null;
}

// Only two unambiguous compatibility cases. Never strip an operation,
// grant, success/measurement, or conflicting discriminator to make it valid.
export function normalizeProposal(value){
  if(!value||typeof value!=='object'||Array.isArray(value))return value;
  const result={...value};
  if(typeof result.action==='string'){
    const commands=['moveTo','returnTo','trySteps','repeat','retest'].filter(k=>Object.hasOwn(result,k));
    if(commands.length===0&&(!Object.hasOwn(result,'actionId')||result.actionId===result.action)){
      result.actionId=result.action;delete result.action;
    }else if(commands.length===1&&result.action===commands[0]&&!Object.hasOwn(result,'actionId')){
      delete result.action;
    }
  }
  if(result.intention&&typeof result.intention==='object'&&!Array.isArray(result.intention)){
    result.intention={...result.intention};
    for(const key of ['since','updated'])if(Number.isSafeInteger(result.intention[key])&&result.intention[key]>=0)delete result.intention[key];
  }
  return result;
}
export function inspectProposal(plan,value){
  let message='Select one currently offered actionId or a valid operation with only its input parameters.';
  const normalized=normalizeProposal(value);
  const decision=readDecision(plan,normalized,m=>{message=m;});
  return decision?{decision}:{message};
}
const structuredOpen=(policy,view)=>policy?.residentDecisionProtocol===1&&!!view.exploration;
const transportDiagnostic=error=>{
  if(error?.message==='TASK_COMPILER_TOOL_UNSUPPORTED')return {message:'Endpoint did not accept native tools. Return the same proposal using the JSON schema.',json:true};
  if(['TASK_COMPILER_RESPONSE_INVALID','TASK_COMPILER_OUTPUT_TRUNCATED','TASK_COMPILER_UNEXPECTED_TOOL_CALL','TASK_COMPILER_TOOL_REQUIRED'].includes(error?.message))
    return {message:'Response must contain exactly one complete proposal with the offered input parameters.'};
  return null;
};

// The host reserves the daily budget before sending. Direct callers use the same gate.
export const canRequestPolicy=({view,calls})=>calls<24&&(view.actions.length>1||!!view.exploration);
export const defaultPolicyTimeoutMs=25000;
export const validPolicyTimeout=ms=>Number.isSafeInteger(ms)&&ms>=1&&ms<=60000;

// A stopped wait is not proof that the callback's actual transport stopped.
// Reserve one flight per configured callback (including same-process reopen),
// and retain it until the underlying promise settles, even after cancellation.
const policyFlights=new WeakMap();
export function reservePolicyTransport(policy){
  if(typeof policy!=='function'||policyFlights.has(policy))return null;
  let started=false,finished=false;
  const finish=()=>{
    if(finished)return;finished=true;
    if(policyFlights.get(policy)===lease)policyFlights.delete(policy);
  };
  const lease=Object.freeze({
    start(view,signal,screenObservations,visibleObjects,respond){
      if(started||finished)throw Error('LIFE_POLICY_LEASE_INVALID');
      started=true;
      const request=context=>{
        signal.throwIfAborted();
        // Reproject synchronously in each delivery turn, including repair.
        const snapshot=structuredClone(view);
        if(screenObservations)snapshot.screenObservations=screenObservations();
        if(visibleObjects)snapshot.exploration={...snapshot.exploration,...visibleObjects()};
        return context===undefined?policy(snapshot,signal):policy(snapshot,signal,context);
      };
      const task=Promise.resolve().then(()=>respond?respond(request):request());
      task.then(finish,finish); // Consume late rejection; never release on timeout alone.
      return task;
    },
    release(){if(!started)finish();}
  });
  policyFlights.set(policy,lease);
  return lease;
}
export async function choose(plan,policy,signal,{timeoutMs=defaultPolicyTimeoutMs,reservation,screenObservations,visibleObjects,reserveRepair}={}){
  const {choice,view}=plan;
  if(!validPolicyTimeout(timeoutMs))throw Error('LIFE_POLICY_TIMEOUT_INVALID');
  if(signal?.aborted)return null;
  if(policy==='utility')return {action:rankActions(view,plan.utility)[0].action,source:'rule'};
  if(!policy||!canRequestPolicy(plan))return {action:choice,source:'rule'};
  const lease=reservation===undefined?reservePolicyTransport(policy):reservation;
  const fallback={action:choice,source:'fallback'};
  if(!lease)return fallback; // A previous noncooperative flight still owns the slot.
  const request=new AbortController();
  let interrupt;
  const stopped=new Promise(resolve=>{interrupt=resolve;});
  const stop=()=>{interrupt();request.abort();};
  signal?.addEventListener('abort',stop,{once:true});
  const timer=setTimeout(stop,timeoutMs);
  try{
    if(signal?.aborted){stop();return null;}
    // Keep history and approved choices host-owned. Race the actual transport
    // even when the callback never observes its abort signal.
    const structured=structuredOpen(policy,view);
    const respond=structured?async send=>{
      let diagnostic;
      for(let attempt=0;attempt<2;attempt++){
        request.signal.throwIfAborted();
        try{
          const result=inspectProposal(plan,await send({diagnostic:diagnostic?.message,json:diagnostic?.json===true}));
          request.signal.throwIfAborted();
          if(result.decision)return result.decision;
          diagnostic={message:result.message};
        }catch(error){
          request.signal.throwIfAborted();
          diagnostic=transportDiagnostic(error);
          if(!diagnostic)return {rejected:'Policy transport failed; no action executed.',source:'model'};
        }
        if(attempt||plan.calls>=23||!(await reserveRepair?.(request.signal)))break;
      }
      return {rejected:diagnostic.message,source:'model'};
    }:undefined;
    const value=await Promise.race([lease.start(view,request.signal,screenObservations,visibleObjects,respond),stopped]);
    if(signal?.aborted)return null;
    if(!request.signal.aborted)return structured?value:readDecision(plan,value)??fallback;
  }catch{/* Transport failure never grants a new action. */}
  finally{
    clearTimeout(timer);signal?.removeEventListener('abort',stop);lease.release();
  }
  return signal?.aborted?null:structuredOpen(policy,view)?{rejected:'Policy timed out; no action executed.',source:'model'}:fallback;
}
