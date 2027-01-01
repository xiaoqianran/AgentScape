import {sceneError} from './SceneContracts.js';

const MAX_ACTIONS=8;
const LABEL='scene:actor-actions';
const busy=()=>sceneError('SCENE_BUSY');
const expectedFailure=new Set(['CARRY_UNAVAILABLE','PLACE_UNAVAILABLE','INTERACTION_UNAVAILABLE','ACTION_UNSUPPORTED','OBJECT_NOT_FOUND']);

/**
 * Concurrent role actions share ONE world-history transaction. Actor motion and
 * resource ownership are independent; snapshots, edit/undo and fatal rollback
 * stay globally exclusive. Receipts are published only after the cohort commits.
 */
export function createSceneActorActionBatch(world,{assertIdle,assertOpen}){
  let current=null;
  function admit(args){
    assertOpen();
    if(current){
      if(current.closed||current.entries.size>=MAX_ACTIONS||world.mutationOwner!==LABEL)throw busy();
    }else assertIdle();
    const {actor,target,action}=args;
    if(!world.agents.isAgent(actor))throw sceneError('ACTOR_NOT_AGENT');
    const held=world.interactions.heldByAgent(actor);
    if(action==='place'&&!held)throw sceneError('NOT_HOLDING_OBJECT');
    const supports=action==='pickup'?world.interactions.pickupSupportIds(target):[];
    const keys=new Set([actor,target,held,...supports].filter(Boolean));
    if(current&&[...keys].some(key=>current.keys.has(key)))throw busy();
    for(const key of keys){try{world.agents.assertAvailable(key);}catch{throw busy();}}
    const owner={},controller=new AbortController();
    const movement=world.locomotion.reserveMovement(actor,owner);
    if(!movement)throw busy();
    let reservation;
    try{
      if(target){
        reservation=world.agents.reserveTarget(actor,target,action);
        if(!reservation.acquired)throw busy();
      }
    }catch(error){movement();throw error;}
    let finished=false,released=false;
    const isCurrent=()=>!finished&&!released&&!controller.signal.aborted&&movement.isCurrent()&&
      (!reservation||reservation.isCurrent());
    const entry={
      release(){if(released)return;released=true;reservation?.release?.();movement();},
      cancel(){if(finished)return false;controller.abort();world.locomotion.cancelOwned(actor,owner,'SCENE_CANCELLED');return true;},
      async execute(run){
        if(!isCurrent())return {status:'cancelled',reason:'ACTION_CANCELLED'};
        return run({owner,signal:controller.signal,reservation});
      }};
    return {release:entry.release,cancel:entry.cancel,isCurrent,run(execute,recheck){
      let cohort=current;
      if(!cohort){
        let begin,finish;
        cohort={keys:new Set(),entries:new Set(),active:0,closed:false,
          begin:new Promise(r=>{begin=r;}),drain:new Promise(r=>{finish=r;}),finish};
        current=cohort;
        // The transaction starts before any member runs. If it cannot start,
        // reject all receipts and release reservations; no navigation starts.
        cohort.transaction=world.mutate(LABEL,async()=>{
          begin();
          await cohort.drain;
          if(cohort.fatal)throw cohort.fatal;
          for(const member of cohort.entries)member.recheck?.();
          return {status:'actor-actions-committed'};
        }).finally(()=>{
          cohort.closed=true;
          for(const member of cohort.entries)member.release();
          if(current===cohort)current=null;
        });
      }
      cohort.entries.add(entry);for(const key of keys)cohort.keys.add(key);cohort.active++;
      const perform=Promise.race([cohort.begin,cohort.transaction]).then(()=>{
        if(cohort.closed)throw busy();
        return entry.execute(execute);
      }).then(value=>{entry.recheck=()=>recheck?.(value);return {value};},error=>{
        // Expected physical refusals preserve the actual partial motion. An
        // unexpected exception is different: stop the cohort and roll back
        // its single snapshot before any success receipt can escape.
        if(!expectedFailure.has(error?.code)&&!cohort.fatal){
          cohort.fatal=error;cohort.closed=true;
          for(const member of cohort.entries)member.cancel();
        }
        return {error};
      }).finally(()=>{
        finished=true;
        if(--cohort.active===0){cohort.closed=true;cohort.finish();}
      });
      return perform.then(async outcome=>{
        await cohort.transaction;
        if(outcome.error)throw outcome.error;
        return outcome.value;
      });
    }};
  }
  return {admit};
}
