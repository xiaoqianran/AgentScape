import * as z from 'zod/v4';
import {rankActions} from './ResidentUtility.mjs';
import {residentGrowthChoice} from './ResidentCommitments.mjs';
import {openDecision} from './ResidentExploration.mjs';

const listed=z.strictObject({actionId:z.string(),goal:z.unknown().optional()});

// Treat a policy response as a single proposal. Never commit a partial goal,
// a made-up action, or model-supplied evidence from a malformed response.
function readDecision(plan,value){
  const {view}=plan;
  if(view.exploration){
    const decision=openDecision(view,value,plan.procedures,plan.book,plan.researchHistory);
    if(decision)return {...decision,source:'model'};
  }
  const result=listed.safeParse(value);
  if(!result.success||!view.actions.includes(result.data.actionId))return null;
  const {actionId:action}=result.data;
  if(!Object.hasOwn(result.data,'goal'))return {action,source:'model'};
  const goal=residentGrowthChoice(plan.growth,result.data.goal);
  return goal?{action,source:'model',goal}:null;
}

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
    start(view,signal,screenObservations,visibleObjects){
      if(started||finished)throw Error('LIFE_POLICY_LEASE_INVALID');
      started=true;
      const task=Promise.resolve().then(()=>{
        signal.throwIfAborted();
        // Project once, synchronously in the last delivery turn. A revoke
        // after the local proof read must not leak a detached caption.
        if(screenObservations)view.screenObservations=screenObservations();
        if(visibleObjects)view.exploration={...view.exploration,...visibleObjects()};
        return policy(view,signal);
      });
      task.then(finish,finish); // Consume late rejection; never release on timeout alone.
      return task;
    },
    release(){if(!started)finish();}
  });
  policyFlights.set(policy,lease);
  return lease;
}
export async function choose(plan,policy,signal,{timeoutMs=defaultPolicyTimeoutMs,reservation,screenObservations,visibleObjects}={}){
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
    const value=await Promise.race([lease.start(structuredClone(view),request.signal,screenObservations,visibleObjects),stopped]);
    if(signal?.aborted)return null;
    if(!request.signal.aborted)return readDecision(plan,value)??fallback;
  }catch{/* Transport failure never grants a new action. */}
  finally{
    clearTimeout(timer);signal?.removeEventListener('abort',stop);lease.release();
  }
  return signal?.aborted?null:fallback;
}
