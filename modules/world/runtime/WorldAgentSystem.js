import {WorldPerception} from './WorldPerception.js';

export const MAX_RUNTIME_AGENTS=64;

const fail=(code,message=code)=>Object.assign(new Error(message),{code});
const active=record=>Boolean(record&&record.active!==false&&!['inactive','removing','removed'].includes(record.phase));

export class WorldAgentSystem {
  constructor(runtime){
    if(!runtime)throw new TypeError('WorldAgentSystem requires a WorldRuntime');
    this.runtime=runtime;this.perception=new WorldPerception(runtime);
    this.reservations=new Map();this.actorReservations=new Map();this.nextReservation=0;
  }
  isAgent(id){return Boolean(id&&this.runtime.store?.has(id)&&this.runtime.store.get(id).manifest?.type==='agent');}
  record(id){return this.runtime.store.has(id)?this.runtime.store.get(id):this.runtime.entities?.get?.(id);}
  describeAgent(id,record){
    const runtime=this.runtime;
    return {id,assetId:record.assetId,active:record.active!==false,
      position:runtime.physics?.getPosition?.(id)||(record.transform?.position.slice() ?? record.object?.position?.toArray?.())||null,
      rotation:runtime.physics?.getRotation?.(id)||(record.transform?.quaternion.slice() ?? record.object?.quaternion?.toArray?.())||null,
      navigation:runtime.locomotion?.status?.(id)||{status:'idle'},
      heldObject:runtime.interactions?.heldByAgent?.(id)||null,
      reservationCount:this.liveLease(this.actorReservations,id)?1:0};
  }
  list(){
    return this.runtime.store.list().filter(([,record])=>record.manifest?.type==='agent')
      .map(([id,record])=>this.describeAgent(id,record)).sort((a,b)=>a.id.localeCompare(b.id));
  }
  get(id){return this.isAgent(id)?this.describeAgent(id,this.runtime.store.get(id)):null;}
  countAgents(){
    let count=0;
    for(const record of this.runtime.store.values())if(record.manifest?.type==='agent')count++;
    return count;
  }
  async spawn({id,position=[0,0,0],quaternion=[0,0,0,1],scale=1,signal}={}){
    if(this.runtime.ready!==true)throw fail('WORLD_RUNTIME_NOT_READY');
    if(this.countAgents()>=(this.runtime.maxAgents ?? MAX_RUNTIME_AGENTS))throw fail('AGENT_LIMIT_REACHED');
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

  // One lease owns both endpoints. Registry identity, not just an ID, is
  // authoritative across deletion, recreation and native host changes.
  releaseLease(lease){
    if(!lease||this.reservations.get(lease.targetId)!==lease)return false;
    this.reservations.delete(lease.targetId);
    if(lease.partnerId&&this.actorReservations.get(lease.partnerId)===lease)this.actorReservations.delete(lease.partnerId);
    if(this.actorReservations.get(lease.actorId)===lease)this.actorReservations.delete(lease.actorId);
    return true;
  }
  liveLease(index,id){
    const lease=index.get(id);
    if(!lease)return null;
    if(this.isAgent(lease.actorId)&&this.runtime.store.get(lease.actorId)===lease.actor&&
       active(lease.actor)&&this.record(lease.targetId)===lease.target&&active(lease.target)&&
       (!lease.partnerId||(this.record(lease.partnerId)===lease.partner&&active(lease.partner))))return lease;
    this.releaseLease(lease);
    return null;
  }
  reserveTarget(actorId,targetId,kind='interaction',partnerId=null){
    if(!this.isAgent(actorId))throw fail('ACTOR_NOT_AGENT');
    const actor=this.runtime.store.get(actorId),target=this.record(targetId);
    if(!active(actor))return {acquired:false,reason:'ACTOR_INACTIVE',actorId,targetId};
    if(!target)return {acquired:false,reason:'TARGET_NOT_FOUND',actorId,targetId};
    if(!active(target))return {acquired:false,reason:'TARGET_INACTIVE',actorId,targetId};
    if(actorId===targetId)return {acquired:false,reason:'TARGET_SELF',actorId,targetId};
    const existing=this.liveLease(this.reservations,targetId)||this.liveLease(this.actorReservations,targetId);
    if(existing)return {acquired:false,reason:existing.actorId===actorId?'TARGET_ALREADY_RESERVED':'TARGET_RESERVED',
      actorId,targetId,owner:existing.actorId,kind:existing.kind};
    const occupied=this.liveLease(this.actorReservations,actorId)||this.liveLease(this.reservations,actorId);
    if(occupied)return {acquired:false,reason:'ACTOR_BUSY',actorId,targetId,owner:occupied.actorId,kind:occupied.kind};
    if(partnerId&&(!this.isAgent(partnerId)||partnerId===actorId||partnerId===targetId||
      !active(this.record(partnerId))||this.blockingLease(partnerId)))return {acquired:false,reason:'PARTNER_UNAVAILABLE'};
    const lease={actorId,targetId,actor,target,kind,token:++this.nextReservation,partnerId,partner:partnerId&&this.record(partnerId)};
    if(partnerId)this.actorReservations.set(partnerId,lease);
    this.reservations.set(targetId,lease);this.actorReservations.set(actorId,lease);
    lease.handle=Object.freeze({acquired:true,actorId,targetId,kind,token:lease.token,
      isCurrent:()=>this.liveLease(this.reservations,targetId)===lease,
      release:()=>this.releaseLease(lease)});
    return lease.handle;
  }
  blockingLease(id){
    const lease=this.liveLease(this.reservations,id)||this.liveLease(this.actorReservations,id);
    return lease?{actorId:lease.actorId,targetId:lease.targetId,kind:lease.kind}:null;
  }
  assertAvailable(id,reservation=null){
    const lease=this.liveLease(this.reservations,id)||this.liveLease(this.actorReservations,id);
    if(reservation&&(!lease||reservation!==lease.handle||!reservation.isCurrent()))
      throw fail('TARGET_RESERVATION_INVALID');
    if(lease&&!reservation)throw fail('TARGET_RESERVED','Entity is reserved by '+lease.actorId);
  }
  releaseAgent(actorId){return this.releaseLease(this.actorReservations.get(actorId))?1:0;}
  releaseTarget(targetId){return this.releaseLease(this.reservations.get(targetId));}
  clear(){this.reservations.clear();this.actorReservations.clear();}
  status(){
    for(const id of this.reservations.keys())this.liveLease(this.reservations,id);
    return {maxAgents:this.runtime.maxAgents ?? MAX_RUNTIME_AGENTS,agents:this.countAgents(),
      reservations:[...this.reservations.values()].map(({actorId,targetId,kind})=>({actorId,targetId,kind})).sort((a,b)=>a.targetId.localeCompare(b.targetId))};
  }
}
