// Fixture only. One short-lived server, two explicitly assigned desks. No shell, URL or DOM RPC.
import {randomUUID} from 'node:crypto';
const stop=(status,code)=>{throw Object.assign(new Error(code),{status})};
export class Control {
  constructor(registry,assignments,desks,visible){Object.assign(this,{registry,assignments,desks,visible});this.links=new Map();this.receipts=new Map();}
  principal(token,id){
    const r=this.registry.authenticate(token),p=r&&this.assignments.get(r.identity);
    if(!p)stop(401,'NO_ROLE');
    if(p.desk!==id||p.session!==r.worldSessionId||p.world!==r.worldId||p.generation!==r.generation)stop(403,'NOT_ASSIGNED');
    return r;
  }
  attach(r){const link=randomUUID();this.detach(r,this.links.get(r.identity));this.links.set(r.identity,link);return link;}
  detach(r,link){
    if(!link||this.links.get(r.identity)!==link)return;
    this.links.delete(r.identity);
    for(const s of this.desks.values())if(s.writer===r.identity){s.writer=null;s.epoch++;}
  }
  live(r,id,link){this.registry.assert(r);if(this.links.get(r.identity)!==link)stop(409,'LINK_CHANGED');
    if(!this.visible(id))stop(403,'NOT_VISIBLE');return this.desks.get(id);}
  lease(r,id,link,mode){
    const s=this.live(r,id,link),p=this.assignments.get(r.identity);
    if(s.holder&&!this.registry.active(s.holder)){this.detach(s.holder,this.links.get(s.holder.identity));s.holder=null;}
    if(p.kind==='observer')stop(403,'READ_ONLY');
    if(mode==='takeover'&&p.kind!=='operator')stop(403,'OPERATOR_ONLY');
    if(mode==='release'&&s.writer!==r.identity)stop(409,'NOT_WRITER');
    if(mode==='claim'&&s.writer&&s.writer!==r.identity)stop(409,'BUSY');
    if(s.unknown)stop(409,'NEEDS_RECONCILIATION');
    if(s.inflight?.issued)stop(409,'DISPATCH_UNRESOLVED');
    if(mode!=='claim'||s.writer!==r.identity){s.epoch++;s.writer=mode==='release'?null:r.identity;s.holder=mode==='release'?null:r;s.seq=0;}
    return {epoch:s.epoch,nextSeq:s.seq+1};
  }
  cancel(r,id,link,op){
    const s=this.live(r,id,link),entry=this.receipts.get(r.identity+':'+op);
    if(!entry||entry!==s.inflight||s.writer!==r.identity||entry.issued)stop(409,'NOT_CANCELLABLE');
    entry.cancelled=true;return {state:'cancelling'};
  }
  async frame(r,id,link){
    const s=this.live(r,id,link),v=s.view;
    const blob=await s.workspace.capture();await this.beforePublish?.();this.live(r,id,link);
    if(v!==s.view)stop(409,'VIEW_CHANGED');return {blob,view:v};
  }
  async click(r,id,link,a){
    const s=this.live(r,id,link);
    const guard=()=>{this.live(r,id,link);
      if(s.writer!==r.identity||a.epoch!==s.epoch||a.view!==s.view)stop(409,'STALE_CONTROL');};
    guard();
    if(!Number.isSafeInteger(a.seq)||a.seq<1||typeof a.op!=='string'||!/^[a-f0-9-]{36}$/.test(a.op)||
       ![0,1].includes(a.choice))stop(400,'INVALID');
    // Bound receipt to the issuing grant and complete request; never create an input from replay history.
    const key=r.identity+':'+a.op, fp=JSON.stringify([id,link,a.epoch,a.view,a.seq,a.choice]);
    const old=this.receipts.get(key);
    if(old){if(fp!==old.fp)stop(409,'CONFLICT');return {state:old.state,duplicate:true};}
    if(s.unknown)stop(409,'NEEDS_RECONCILIATION');
    if(s.inflight)stop(409,'BUSY');
    if(a.seq!==s.seq+1)stop(409,'BAD_SEQUENCE');
    if(this.receipts.size>=256)stop(429,'LIMIT');
    const entry={fp,state:'pending',issued:false};this.receipts.set(key,entry);s.inflight=entry;s.seq=a.seq;
    try{
      await s.arm(a);await this.beforeDispatch?.();guard();if(entry.cancelled)stop(409,'CANCELLED'); // may be cancelled or revoked while waiting
      // No await between the last authority check and calling the dispatching provider.
      entry.issued=true;await s.workspace.click({x:a.choice?240:80,y:104});
      await this.afterDispatch?.();if(!await s.proven(a))throw Error('no receipt');entry.state='confirmed';return {state:entry.state};
    }catch(e){entry.state=entry.issued?'unknown':'cancelled';if(entry.issued)s.unknown=a;throw e;}
    finally{s.inflight=null;}
  }
}
