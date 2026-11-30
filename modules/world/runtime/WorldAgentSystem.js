import {WorldPerception} from './WorldPerception.js';

export const MAX_RUNTIME_AGENTS=64;

const fail=(code,message=code)=>Object.assign(new Error(message),{code});

export class WorldAgentSystem {
  constructor(runtime){
    if(!runtime)throw new TypeError('WorldAgentSystem requires a WorldRuntime');
    this.runtime=runtime;this.perception=new WorldPerception(runtime);
    this.reservations=new Map();this.nextReservation=0;
  }
  isAgent(id){return Boolean(id&&this.runtime.store?.has(id)&&this.runtime.store.get(id).manifest?.type==='agent');}
  list(){
    const runtime=this.runtime;
    return runtime.store.list().filter(([,record])=>record.manifest?.type==='agent').map(([id,record])=>({
      id,assetId:record.assetId,active:record.active!==false,
      position:runtime.physics?.getPosition?.(id)||record.object?.position?.toArray?.()||null,
      rotation:runtime.physics?.getRotation?.(id)||record.object?.quaternion?.toArray?.()||null,
      navigation:runtime.locomotion?.status?.(id)||{status:'idle'},
      heldObject:runtime.interactions?.heldByAgent?.(id)||null,
      reservationCount:[...this.reservations.values()].filter(value=>value.actorId===id).length
    })).sort((a,b)=>a.id.localeCompare(b.id));
  }
  get(id){return this.list().find(agent=>agent.id===id)||null;}
  async spawn({id,position=[0,0,0],quaternion=[0,0,0,1],scale=1,signal}={}){
    if(this.runtime.ready!==true)throw fail('WORLD_RUNTIME_NOT_READY');
    if(this.list().length>=MAX_RUNTIME_AGENTS)throw fail('AGENT_LIMIT_REACHED');
    return this.runtime.commands.spawn('agent',{...(id?{id}:{}),position,quaternion,scale,signal});
  }
  remove(id){
    if(!this.isAgent(id))throw fail('ACTOR_NOT_AGENT');
    if(this.runtime.interactions?.heldByAgent?.(id))throw fail('AGENT_HANDS_FULL');
    return this.runtime.commands.remove(id);
  }
  navigate(id,target,options={}){
    if(!this.isAgent(id))throw fail('ACTOR_NOT_AGENT');
    return this.runtime.commands.navigate(id,target,options);
  }
  observe(id,options={}){return this.perception.observe(id,options);}
  observeMany(ids,options={}){return this.perception.observeMany(ids,options);}
  canSee(id,targetId,options={}){return this.perception.canSee(id,targetId,options);}

  reserveTarget(actorId,targetId,kind='interaction'){
    if(!this.isAgent(actorId))throw fail('ACTOR_NOT_AGENT');
    const actor=this.runtime.store.get(actorId);
    const target=this.runtime.store.has(targetId)?this.runtime.store.get(targetId):this.runtime.entities?.get?.(targetId);
    if(actor.active===false)return {acquired:false,reason:'ACTOR_INACTIVE',actorId,targetId};
    if(!target)
      return {acquired:false,reason:'TARGET_NOT_FOUND',actorId,targetId};
    if(target.active===false||target.phase==='inactive'||target.phase==='removed')return {acquired:false,reason:'TARGET_INACTIVE',actorId,targetId};
    const existing=this.reservations.get(targetId);
    if(existing)return {acquired:false,reason:existing.actorId===actorId?'TARGET_ALREADY_RESERVED':'TARGET_RESERVED',
      actorId,targetId,owner:existing.actorId,kind:existing.kind};
    const occupied=[...this.reservations.values()].find(value=>value.actorId===actorId);
    if(occupied)return {acquired:false,reason:'ACTOR_BUSY',actorId,targetId,owner:actorId,kind:occupied.kind};
    const lease={actorId,targetId,kind,token:++this.nextReservation};
    this.reservations.set(targetId,lease);
    let released=false;
    return {acquired:true,actorId,targetId,kind,token:lease.token,
      isCurrent:()=>!released&&this.reservations.get(targetId)===lease&&this.runtime.store.has(actorId)&&
        this.runtime.store.get(actorId)===actor&&actor.active!==false&&
        (this.runtime.store.has(targetId)?this.runtime.store.get(targetId):this.runtime.entities?.get?.(targetId))===target&&
        target.active!==false&&target.phase!=='inactive'&&target.phase!=='removed',
      release:()=>{
        if(released)return false;released=true;
        if(this.reservations.get(targetId)!==lease)return false;
        this.reservations.delete(targetId);return true;
      }};
  }
  assertAvailable(id,reservation=null){
    const lease=this.reservations.get(id)||[...this.reservations.values()].find(value=>value.actorId===id);
    if(lease&&!(reservation?.token===lease.token&&reservation.isCurrent()))throw fail('TARGET_RESERVED','Entity is reserved by '+lease.actorId);
  }
  releaseAgent(actorId){
    let count=0;
    for(const [targetId,lease] of this.reservations)if(lease.actorId===actorId){this.reservations.delete(targetId);count++;}
    return count;
  }
  releaseTarget(targetId){return this.reservations.delete(targetId);}
  clear(){this.reservations.clear();}
  status(){
    return {maxAgents:MAX_RUNTIME_AGENTS,agents:this.list().length,
      reservations:[...this.reservations.values()].map(({actorId,targetId,kind})=>({actorId,targetId,kind})).sort((a,b)=>a.targetId.localeCompare(b.targetId))};
  }
}
