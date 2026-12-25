import {createHomePerception} from './perception.js';
import {runWorldTurn} from '../../sdk/runtime/src/world-scheduler.js';

const error=code=>Object.assign(new Error(code),{code});
const fields=(v,keys)=>v!==null && typeof v==='object' && !Array.isArray(v) && Object.keys(v).every(k=>keys.includes(k));
const stale=()=>({status:'stale',code:'HOME_VIEW_STALE'});

// Trusted local composition. A policy receives only its own port, never the host or SceneFacade.
export function createSharedHome({world,api,owners,drive=run=>run(),computer}={}) {
  if(!world||!api||!Array.isArray(owners)||owners.length<2||owners.length>16)throw error('HOME_SHARED_BAD_CONFIG');
  const ports=new Map(),actors=new Set(),lifetime=new AbortController();
  let epoch=0;
  for(const {actorId,principal,places=[]} of owners){
    if(!principal||typeof principal!=='object'||ports.has(principal)||actors.has(actorId)||!world.agents.isAgent(actorId))
      throw error('HOME_SHARED_BAD_CONFIG');
    actors.add(actorId);
    const view=createHomePerception({world,api,actor:actorId,places});
    let observed=-1;
    const signalFor=s=>s?AbortSignal.any([s,lifetime.signal]):lifetime.signal;
    const observe=(options={})=>{
      if(!fields(options,['signal']))throw error('HOME_BAD_COMMAND');
      const signal=signalFor(options.signal);
      return runWorldTurn(world,()=>{const result=view.observe({signal});observed=epoch;return result;},signal);
    };
    const act=(input={})=>{
      if(!fields(input,['action','expectedRevision','signal'])||!fields(input.action,['id','verb','label','targetHandle','targetLabel','part','surface','ready','direction'])||
        typeof input.action.id!=='string'||!Number.isSafeInteger(input.expectedRevision))throw error('HOME_BAD_COMMAND');
      const action={id:input.action.id},expectedRevision=input.expectedRevision,signal=signalFor(input.signal);
      return runWorldTurn(world,async()=>{
        if(observed!==epoch)return stale();
        try{
          const result=await drive(()=>view.act({action,expectedRevision,signal}),signal);
          if(result.status==='applied'||result.status==='unknown')epoch++;
          return result;
        }catch(e){epoch++;throw e;}
      },signal);
    };
    const workspace=(command,options={})=>{
      if(!fields(options,['signal'])||!command||!['open','observe','click','type','close'].includes(command.action)||'actorId' in command||'principal' in command||'clientId' in command)
        throw error('HOME_BAD_COMMAND');
      const signal=signalFor(options.signal);signal.throwIfAborted();
      return computer.dispatch(principal,{...command,actorId},{signal});
    };
    ports.set(principal,Object.freeze({observe,act,...(computer?{workspace}:{})}));
  }
  return Object.freeze({
    bind(principal){if(!ports.has(principal))throw error('HOME_FORBIDDEN');return ports.get(principal);},
    close(){lifetime.abort();ports.clear();},
  });
}
