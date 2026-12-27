import { inspectObjectAffordances } from './ObjectAffordances.js';

const clone=value=>structuredClone(value);
const failure=(id,reason,extra={})=>({status:'world-action-blocked',targetId:id,verified:false,reason,...extra});

export class WorldAffordances {
  constructor(runtime) {this.runtime=runtime;this.pending=new Map();this.sequence=0;this.lastResult=null;this.epoch=0;}
  contracts() {return this.runtime.environment?.affordances || [];}
  get(id) {return this.contracts().find(entry=>entry.id===id);}
  position(entry) {
    if(entry.position) return [...entry.position];
    const position=entry.getPosition?.() ?? this.runtime.sceneHost?.boundsCenter?.(entry.object);
    if(!position)throw Object.assign(new Error('AFFORDANCE_POSITION_UNAVAILABLE'),{code:'AFFORDANCE_POSITION_UNAVAILABLE'});
    return position;
  }
  access(entry,actorId,position=null) {
    const runtime=this.runtime;
    if(!runtime.store?.has(actorId)) return {available:false,reason:'ACTOR_NOT_FOUND'};
    const actor=runtime.store.get(actorId);
    if(actor.manifest?.type!=='agent') return {available:false,reason:'ACTOR_NOT_AGENT'};
    const feet=position || runtime.physics?.getPosition(actorId);
    if(!feet) return {available:false,reason:'ACTOR_PHYSICS_UNAVAILABLE'};
    const target=this.position(entry);
    const origin=[feet[0],feet[1]+1.2,feet[2]];
    const distance=Math.hypot(...target.map((v,i)=>v-origin[i]));
    if(distance>1.5) return {available:false,reason:'OUT_OF_REACH',distance,targetPosition:target,maxDistance:1.5};
    if(!runtime.physics.hasCapability?.('scene-query')) return {available:false,reason:'VISIBILITY_UNAVAILABLE'};
    const hit=runtime.physics.raycast(origin,target,{excludeId:actorId});
    if(hit && hit.distance < distance-.12 && !(entry.colliderId && hit.provenance?.environmentId===entry.colliderId)) return {available:false,reason:'OCCLUDED',blocker:hit.provenance || {id:hit.id},distance};
    return {available:true,distance};
  }
  inspect(id,{actorId=null}={}) {
    const entry=this.get(id);
    if(!entry) return inspectObjectAffordances(this.runtime,id,actorId);
    const access=actorId?this.access(entry,actorId):{available:null,reason:'ACTOR_REQUIRED_FOR_REACH_CHECK'};
    const state=entry.kind==='text' && actorId && !access.available ? {text:null,reason:access.reason} : clone(entry.read());
    return {schema:'agentscape.object-affordances',schemaVersion:1,source:'environment',id:entry.id,label:entry.label,kind:entry.kind,position:this.position(entry),state,
      actions:entry.actions.map(action=>{const reason=entry.precondition?.(action);return {action,parameters:clone(entry.parameters?.[action] || {}),execution:'world-action',...access,
        canApproach:!reason && ['OUT_OF_REACH','OCCLUDED'].includes(access.reason) && Boolean(this.runtime.navigation?.findPath && this.runtime.locomotion?.navigate),
        ...(reason?{available:false,reason}:{}),...(this.pending.has(id)?{available:false,reason:'ACTION_IN_PROGRESS',canApproach:false}:{}),...(this.runtime.simulation?.running===false && entry.evidenceKind==='animated-transform'?{available:false,reason:'SIMULATION_PAUSED',canApproach:false}:{})};}),evidenceKind:entry.evidenceKind,
      physicsVerified:false,pending:this.pending.has(id)};
  }
  list({query='',actorId=null,limit=40}={}) {
    const term=String(query).toLocaleLowerCase();
    const entries=[...this.contracts()];
    const ids=new Set(entries.map(entry=>entry.id));
    for(const [id,record] of this.runtime.store?.list?.() || []) if(!ids.has(id)) entries.push({id,label:record.manifest.label || record.manifest.id,kind:record.manifest.type});
    const matches=entries.filter(entry=>`${entry.id} ${entry.label} ${entry.kind}`.toLocaleLowerCase().includes(term));
    return {schema:'agentscape.affordances.v1',total:matches.length,entities:matches.slice(0,Math.min(100,Math.max(1,limit))).map(entry=>this.inspect(entry.id,{actorId}))};
  }
  execute({targetId,action,args={},actorId=null},{editor=false}={}) {
    const entry=this.get(targetId);
    if(!entry) return failure(targetId,'TARGET_NOT_FOUND');
    if(!entry.actions.includes(action)) return failure(targetId,'ACTION_UNSUPPORTED');
    if(!editor) {const access=this.access(entry,actorId);if(!access.available)return failure(targetId,access.reason,{access});}
    const precondition=entry.precondition?.(action);
    if(precondition)return failure(targetId,precondition);
    const invalid=entry.validate?.(action,args);
    if(invalid) return failure(targetId,invalid);
    if(action==='read') return {status:'world-state-read',targetId,state:clone(entry.read()),evidenceKind:entry.evidenceKind};
    if(this.pending.has(targetId)) return failure(targetId,'ACTION_IN_PROGRESS');
    const before=clone(entry.read());
    const commandId=`world-action-${++this.sequence}`;
    const complete=()=>{
      const result={status:'world-action-completed',commandId,targetId,action,verified:true,physicsVerified:false,evidenceKind:entry.evidenceKind,before,after:clone(entry.read())};
      this.lastResult=result;
      this.runtime.events?.emit('world.action.completed',result);
      return result;
    };
    if(this.runtime.simulation?.running===false && entry.evidenceKind==='animated-transform') return failure(targetId,'SIMULATION_PAUSED');
    entry.request(action,args);
    if(entry.verify(action,args)) return complete();
    return new Promise(resolve=>{
      const pending={entry,action,args,elapsed:0,resolve,complete,commandId};
      pending.timer=setTimeout(()=>this.finishUnverified(targetId,'SIMULATION_NOT_ADVANCING'),12000);
      pending.timer.unref?.();
      this.pending.set(targetId,pending);
    });
  }
  async approachAndExecute(command) {
    const {targetId,actorId,action,args={}}=command,entry=this.get(targetId),epoch=this.epoch;
    if(!entry)return failure(targetId,'TARGET_NOT_FOUND');
    if(!entry.actions.includes(action))return failure(targetId,'ACTION_UNSUPPORTED');
    if(this.runtime.simulation?.running===false && entry.evidenceKind==='animated-transform')return failure(targetId,'SIMULATION_PAUSED');
    const invalid=entry.precondition?.(action) || entry.validate?.(action,args);
    if(invalid)return failure(targetId,invalid);
    const finish=result=>{
      const changed=['world-action-completed','world-action-unverified'].includes(result.status);
      if(changed)this.runtime.navigation?.invalidate?.('environment-contract-changed');
      return {...result,navigationInvalidated:changed};
    };
    const current=this.access(entry,actorId);
    if(current.available)return finish(await this.execute(command));
    if(!['OUT_OF_REACH','OCCLUDED'].includes(current.reason))return failure(targetId,current.reason);
    const runtime=this.runtime,start=runtime.physics.getPosition(actorId),target=this.position(entry);
    if(!runtime.navigation?.findPath || !runtime.locomotion?.navigate)return failure(targetId,'NAVIGATION_UNAVAILABLE');
    const poses=[];
    for(const height of [...new Set([start[1],target[1]-1.2])]) for(const radius of [.7,1.05,1.3]) for(let i=0;i<8;i++) {
      if(epoch!==this.epoch)return failure(targetId,'ACTION_CANCELLED');
      const angle=i*Math.PI/4,candidate=[target[0]+Math.cos(angle)*radius,height,target[2]+Math.sin(angle)*radius];
      const route=await runtime.navigation.findPath(start,candidate);
      if(!route.reachable || !Array.isArray(route.end?.snapped))continue;
      const position=route.end.snapped;
      if(this.access(entry,actorId,position).available)poses.push({position,cost:route.cost ?? Infinity});
    }
    if(epoch!==this.epoch)return failure(targetId,'ACTION_CANCELLED');
    if(this.get(targetId)!==entry)return failure(targetId,'TARGET_CHANGED');
    poses.sort((a,b)=>a.cost-b.cost);
    if(!poses.length)return failure(targetId,'NO_APPROACH_POSE',{access:current});
    const locomotion=await runtime.locomotion.navigate(actorId,poses[0].position);
    if(epoch!==this.epoch)return failure(targetId,'ACTION_CANCELLED');
    if(this.get(targetId)!==entry)return failure(targetId,'TARGET_CHANGED');
    if(locomotion.status!=='arrived')return failure(targetId,'APPROACH_FAILED',{locomotion});
    return {...finish(await this.execute(command)),approach:poses[0].position,locomotion};
  }
  finishUnverified(id,reason) {
    const item=this.pending.get(id);if(!item)return;
    clearTimeout(item.timer);this.pending.delete(id);
    const result={status:'world-action-unverified',commandId:item.commandId,targetId:id,verified:false,reason,after:clone(item.entry.read())};
    this.lastResult=result;item.resolve(result);
  }
  update(dt) {
    for(const [id,item] of this.pending) {
      item.elapsed+=dt;
      if(item.entry.verify(item.action,item.args)) {clearTimeout(item.timer);this.pending.delete(id);item.resolve(item.complete());}
      else if(item.elapsed>=8)this.finishUnverified(id,'POSTCONDITION_TIMEOUT');
    }
  }
  cancel(reason='WORLD_REPLACED') {this.epoch++;for(const id of [...this.pending.keys()])this.finishUnverified(id,reason);}
}
