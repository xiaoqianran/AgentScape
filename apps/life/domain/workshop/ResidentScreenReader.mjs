// Trusted optional Hosted Life composition, never created by a saved document
// or a model. Roles originate from an existing authenticating host registry.
import {managedHostWorld} from '../../../../application/scene/ManagedHostBindings.js';
import {residentScreenObservation,isWorkshopScreenReader} from './LifeScreenObservation.mjs';
import {workshopDisplayId} from './WorkshopDisplay.js';

const readers=new WeakSet();
export const isResidentScreenReader=value=>readers.has(value);
const fail=()=>Object.assign(Error('LIFE_SCREEN_READER_CONFIG'),{code:'LIFE_SCREEN_READER_CONFIG'});
const denied=new Set(['LIFE_WORKSHOP_FORBIDDEN','LIFE_SCREEN_NOT_VISIBLE','PUBLICATION_FORBIDDEN']);
export function createResidentScreenReader({roles,readerRoles}={}){
  if(typeof roles?.active!=='function'||!Array.isArray(readerRoles)||readerRoles.length<1||readerRoles.length>32)throw fail();
  const first=readerRoles[0],byActor=new Map();
  for(const role of readerRoles){
    if(!role||typeof role.actorId!=='string'||!roles.active(role)||role.owner!==first.owner||
        role.worldId!==first.worldId||role.worldSessionId!==first.worldSessionId||byActor.has(role.actorId))throw fail();
    byActor.set(role.actorId,role);
  }
  const {owner,worldId}=first;
  let scene=null,workshop=null,generation=0;
  const observations=new WeakMap();
  const matchesScope=scope=>scope?.ownerId===owner&&scope?.worldId===worldId;
  const reader=Object.freeze({
    matchesScope,
    bind(current,scope){
      if(current!==null){
        if(!matchesScope(scope)||(scene!==null&&scene!==current))throw fail();
        managedHostWorld(current);
      }
      if(scene!==current){scene=current;generation++;}
    },
    screenScene:()=>scene,
    attach(current){
      if(current!==null&&(!isWorkshopScreenReader(current)||(workshop!==null&&isWorkshopScreenReader(workshop)&&workshop!==current)))throw fail();
      if(workshop!==current){workshop=current;generation++;}
    },
    async read(actorId,{signal}={}){
      const role=byActor.get(actorId),epoch=generation,current=scene,source=workshop;
      if(!role||role.actorId!==actorId||!roles.active(role)||!current||!isWorkshopScreenReader(source)||signal?.aborted)return [];
      // Only one small local CAS read is allowed. A late local read cannot
      // enter a model request after its policy slot or host scene was retired.
      const deadline=AbortSignal.timeout(1000),guard=signal?AbortSignal.any([signal,deadline]):deadline;
      let stop;
      const elapsed=new Promise(resolve=>{
        stop=()=>resolve(null);
        if(guard.aborted)stop();else guard.addEventListener('abort',stop,{once:true});
      });
      try{
        const proof=await Promise.race([source.readScreen(role,{signal:guard}),elapsed]);
        if(!proof||guard.aborted||epoch!==generation||scene!==current||workshop!==source||!isWorkshopScreenReader(source)||role.actorId!==actorId||!roles.active(role))return [];
        if(proof.displayId!==workshopDisplayId)throw fail();
        const result=Object.freeze([residentScreenObservation(proof)]);
        observations.set(result,()=>!guard.aborted&&epoch===generation&&scene===current&&workshop===source&&
          isWorkshopScreenReader(source)&&role.actorId===actorId&&roles.active(role)&&source.isScreenCurrent(proof));
        return result;
      }catch(error){
        if(guard.aborted||denied.has(error?.code)||epoch!==generation)return [];
        throw error;
      }finally{guard.removeEventListener('abort',stop);}
    },
    // Last synchronous delivery turn only: a detached or forged array cannot
    // carry observations after revocation, scene changes, or an expired slot.
    current(result){
      try{return observations.get(result)?.()===true?result:[];}catch{return [];}
    }
  });
  readers.add(reader);return reader;
}
