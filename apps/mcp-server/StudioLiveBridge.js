import { createRequestWindow } from '../../application/scene/RequestWindow.js';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

const issue = (code) => Object.assign(new Error(code), {code});
const secret = () => randomBytes(32).toString('hex');
const equal = (left, right) => typeof left === 'string' && typeof right === 'string'
  && left.length === right.length && timingSafeEqual(Buffer.from(left),Buffer.from(right));

/**
 * Ephemeral transport, not a second WorldRuntime.
 * Studio owns the only Runtime; MCP supplies authenticated and bounded commands.
 * Browser pairing requires a human-delivered one-time capability (not the MCP Bearer token).
 */
export class StudioLiveBridge {
  // Timing budget: this bridge is loopback-only and the Studio page is the
  // single source of truth. A busy page main thread (software-rendered GLB
  // compiles measured above 30s) must not expire a live session, and one
  // legitimate Studio operation may run longer than 30s; dead-tab detection
  // stays bounded by the same 60s heartbeat.
  constructor({now=()=>Date.now(),pairTtlMs=120000,heartbeatMs=60000,rpcTimeoutMs=60000,recoveryMs=60000}={}) {
    this.now=now;
    this.pairTtlMs=pairTtlMs;
    this.heartbeatMs=heartbeatMs;
    this.rpcTimeoutMs=rpcTimeoutMs;
    this.recoveryMs=recoveryMs;
    this.sessions=new Map();
    this.autoByInstance=new Map();
    this.autoOwnerHistory=new Map(); // Short-lived tab binding across disconnect/reconnect.
  }

  pair(owner) {
    if(!owner)throw issue('OWNER_REQUIRED');
    for(const [id,entry] of this.sessions)if(!entry.connected&&this.now()>entry.expiresAt)this.disconnect(id,'PAIR_CODE_EXPIRED');
    if([...this.sessions.values()].filter(entry=>entry.owner===owner).length>=4)throw issue('STUDIO_SESSION_LIMIT');
    if(this.sessions.size>=32)throw issue('STUDIO_SESSION_LIMIT');
    const worldSessionId=randomUUID(),pairCode=secret();
    this.sessions.set(worldSessionId,{owner,pairCode,expiresAt:this.now()+this.pairTtlMs,
      token:null,connected:false,lastSeen:0,pending:new Map(),requests:createRequestWindow({now:this.now}),queue:[],pollWaiter:null});
    return {worldSessionId,pairCode,expiresInSeconds:Math.ceil(this.pairTtlMs/1000),status:'awaiting-studio'};
  }

  /**
   * Loopback auto mode: an approved local Studio origin registers a live tab.
   * No MCP bearer is exposed to the browser; all Scene tools still require MCP auth.
   */
  registerAuto(instanceId,worldId,runtimeId=worldId) {
    if(typeof instanceId!=='string'||!/^[a-f0-9-]{36}$/i.test(instanceId))throw issue('STUDIO_INSTANCE_INVALID');
    if(typeof worldId!=='string'||worldId.length>128||!worldId.length)throw issue('STUDIO_WORLD_INVALID');
    for(const [id,session] of this.sessions) {
      if(session.auto && (!session.connected||this.now()-session.lastSeen>this.heartbeatMs))this.disconnect(id,'STUDIO_DISCONNECTED');
    }
    const previous=this.autoByInstance.get(instanceId);
    for(const [key,entry] of this.autoOwnerHistory)if(entry.expiresAt<=this.now())this.autoOwnerHistory.delete(key);
    const receiptScope=this.sessions.get(previous)?.receiptScope ?? this.autoOwnerHistory.get(instanceId)?.receiptScope ?? randomUUID();
    const previousOwner=(previous?this.sessions.get(previous)?.owner:null)??this.autoOwnerHistory.get(instanceId)?.owner??null;
    if(previous)this.disconnect(previous,'STUDIO_REPLACED');
    if(this.autoByInstance.size>=8)throw issue('STUDIO_TAB_LIMIT');
    const worldSessionId=randomUUID(),token=secret();
    this.sessions.set(worldSessionId,{
      owner:previousOwner,receiptScope,runtimeId,auto:true,instanceId,worldId,pairCode:null,expiresAt:0,
      token,connected:true,lastSeen:this.now(),pending:new Map(),requests:createRequestWindow({now:this.now}),queue:[],pollWaiter:null
    });
    this.autoByInstance.set(instanceId,worldSessionId);
    return {worldSessionId,studioToken:token,heartbeatMs:this.heartbeatMs,status:'connected',mode:'automatic',worldId};
  }

  /**
   * Enumerate live worlds visible to an MCP identity without claiming
   * unowned automatic tabs. Never disclose another identity's sessions.
   */
  listSessions(owner) {
    const active=[];
    for(const [id,s] of this.sessions){
      if(!s.connected)continue;
      if(this.now()-s.lastSeen>this.heartbeatMs){
        this.disconnect(id,'STUDIO_DISCONNECTED');
        continue;
      }
      if(s.owner!=null && s.owner!==owner)continue;
      active.push({worldSessionId:id,worldId:s.worldId||null,runtimeId:s.runtimeId||null,
        status:'connected',connected:true,mode:s.auto?'automatic':'paired'});
    }
    return active;
  }

  currentSession(owner=null) {
    // Automatic routing only covers automatic tabs. Paired worlds require an ID.
    const active=this.listSessions(owner).filter(s=>s.mode==='automatic');
    if(!active.length)throw issue('STUDIO_NOT_CONNECTED');
    if(active.length>1)throw issue('STUDIO_MULTIPLE_WORLDS');
    if(owner!=null)this.ownerSession(owner,active[0].worldSessionId);
    return active[0];
  }
  /** Keep stable worldSessionId while Studio switches its active code project. */
  updateWorld(id,token,worldId,runtimeId=worldId) {
    const session=this.authorized(id,token);
    if(typeof worldId!=='string'||!worldId.length||worldId.length>128)throw issue('STUDIO_WORLD_INVALID');
    if(session.runtimeId!==runtimeId || session.worldId!==worldId){
      if(session.navigationActors){this.disconnect(id,'WORLD_RUNTIME_CHANGED');throw issue('WORLD_RUNTIME_CHANGED');}
      for(const request of session.queue.splice(0)){
        session.pending.get(request.requestId)?.reject(issue('WORLD_RUNTIME_CHANGED'));
        session.pending.delete(request.requestId);
      }
      session.requests=createRequestWindow({now:this.now});
      session.generation=(session.generation??0)+1;
    }
    session.runtimeId=runtimeId;
    session.worldId=worldId;
    return {worldSessionId:id,worldId,status:'connected'};
  }
  isStudioSession(id) {return this.sessions.has(id);}
  ownerSession(owner,id) {
    const s=this.sessions.get(id);
    if(!s||(s.owner!=null && s.owner!==owner))throw issue('SESSION_NOT_FOUND');
    if(s.auto && s.owner==null){if(!owner)throw issue('OWNER_REQUIRED');s.owner=owner;}
    return s;
  }
  status(owner,id) {
    const s=this.ownerSession(owner,id);
    if(s.connected&&this.now()-s.lastSeen>this.heartbeatMs)this.disconnect(id,'STUDIO_DISCONNECTED');
    return {worldSessionId:id,mode:s.auto?'automatic':'paired',worldId:s.worldId||null,runtimeId:s.runtimeId||null,status:s.connected?'connected':s.pairCode&&this.now()<s.expiresAt?'awaiting-studio':'disconnected',
      connected:s.connected,lastSeen:s.lastSeen||null};
  }
  connect(pairCode,runtimeId=null,{worldId,navigationActors}={}) {
    const candidate=[...this.sessions.entries()].find(([,s])=>s.pairCode&&equal(s.pairCode,pairCode));
    if(!candidate)throw issue('PAIR_CODE_INVALID');
    const [id,s]=candidate;
    if(this.now()>s.expiresAt) {this.disconnect(id,'PAIR_CODE_EXPIRED');throw issue('PAIR_CODE_EXPIRED');}
    if(navigationActors!==undefined){
      if(!Array.isArray(navigationActors)||!navigationActors.length||navigationActors.length>32||
        navigationActors.some(id=>typeof id!=='string'||!/^[-a-zA-Z0-9_]{1,128}$/.test(id))||
        new Set(navigationActors).size!==navigationActors.length||typeof worldId!=='string'||!worldId||worldId.length>128||typeof runtimeId!=='string'||!runtimeId||runtimeId.length>128)
        throw issue('STUDIO_ROLE_SCOPE_INVALID');
      s.navigationActors=Object.freeze([...navigationActors]);
      s.worldId=worldId;
    }
    s.runtimeId=runtimeId;
    s.pairCode=null;
    s.token=secret();
    s.connected=true;
    s.lastSeen=this.now();
    return {worldSessionId:id,studioToken:s.token,heartbeatMs:this.heartbeatMs,status:'connected'};
  }
  authorized(id,token) {
    const s=this.sessions.get(id);
    if(!s||!s.connected||!equal(s.token,token))throw issue('STUDIO_AUTH_FAILED');
    if(this.now()-s.lastSeen>this.heartbeatMs) {this.disconnect(id,'STUDIO_DISCONNECTED');throw issue('STUDIO_DISCONNECTED');}
    return s;
  }
  heartbeat(id,token) {
    this.authorized(id,token).lastSeen=this.now();
    return {status:'connected'};
  }
  async poll(id,token) {
    const s=this.authorized(id,token);
    s.lastSeen=this.now();
    if(s.queue.length)return {request:s.queue.shift()};
    // Poll has its own short deadline to allow rapid disconnect and heartbeat.
    if(s.pollWaiter)throw issue('STUDIO_POLL_CONFLICT');
    return new Promise(resolve=>{
      const timer=setTimeout(()=>{
        if(s.pollWaiter?.resolve===resolve)s.pollWaiter=null;
        resolve({request:null});
      },8000);
      timer.unref?.();
      s.pollWaiter={resolve,timer};
    });
  }
  reply(id,token,{requestId,result,error}) {
    const s=this.authorized(id,token);
    s.lastSeen=this.now();
    const pending=s.pending.get(requestId);
    if(!pending)throw issue('STUDIO_REQUEST_NOT_FOUND');
    s.pending.delete(requestId);
    clearTimeout(pending.timer);
    if(error)pending.reject(issue(typeof error.code==='string'&&/^[A-Z_]+$/.test(error.code)?error.code:'STUDIO_OPERATION_FAILED'));
    else pending.resolve(result);
    return {status:'accepted'};
  }
  async call(owner,id,method,args,{signal,requestId}={}) {
    const s=this.ownerSession(owner,id);
    if(!s.connected||this.now()-s.lastSeen>this.heartbeatMs){
      this.disconnect(id,'STUDIO_DISCONNECTED');
      throw issue('STUDIO_DISCONNECTED');
    }
    const fingerprint=requestId?JSON.stringify([method,args]):null;
    const replay=s.requests.replay(requestId,fingerprint);
    if(replay)return this.waitForReceipt(replay,signal);
    if(requestId)s.requests.ensureCapacity();
    if(s.pending.size>=1)throw issue('STUDIO_BUSY');
    if(signal?.aborted)throw issue('ACTION_CANCELLED');
    const transportId=randomUUID();
    const promise=new Promise((resolve,reject)=>{
      s.pending.set(transportId,{resolve,reject});
      const request={requestId:transportId,runtimeId:s.runtimeId,method,args};
      if(requestId)request.receiptKey=JSON.stringify([s.receiptScope || id, s.runtimeId, requestId]);
      if(s.pollWaiter){
        clearTimeout(s.pollWaiter.timer);
        const waiter=s.pollWaiter;s.pollWaiter=null;
        waiter.resolve({request});
      }else s.queue.push(request);
    });
    if(requestId){
      s.requests.track(requestId,fingerprint,promise);
    }
    return this.waitForReceipt(promise,signal,code=>{
      const index=s.queue.findIndex(item=>item.requestId===transportId);
      if(index<0){
        const pending=s.pending.get(transportId);
        if(pending && !pending.timer){
          pending.timer=setTimeout(()=>this.disconnect(id,'STUDIO_RESULT_UNKNOWN'),this.recoveryMs);
          pending.timer.unref?.();
        }
        return false;
      }
      s.queue.splice(index,1);
      s.pending.get(transportId)?.reject(issue(code));
      s.pending.delete(transportId);
      return true;
    });
  }
  waitForReceipt(receipt,signal,cancelQueued) {
    return new Promise((resolve,reject)=>{
      const stop=code=>reject(issue(cancelQueued?.(code)?code:'STUDIO_RESULT_UNKNOWN'));
      const abort=()=>stop('ACTION_CANCELLED');
      const timer=setTimeout(()=>stop('STUDIO_TIMEOUT'),this.rpcTimeoutMs);
      timer.unref?.();
      signal?.addEventListener('abort',abort,{once:true});
      if(signal?.aborted)abort();
      receipt.then(resolve,reject).finally(()=>{
        clearTimeout(timer);
        signal?.removeEventListener('abort',abort);
      });
    });
  }
  disconnect(id,reason='STUDIO_DISCONNECTED') {
    const s=this.sessions.get(id);
    if(!s)return false;
    this.sessions.delete(id);
    if(s.auto && this.autoByInstance.get(s.instanceId)===id)this.autoByInstance.delete(s.instanceId);
    if(s.auto && s.owner!=null){
      this.autoOwnerHistory.delete(s.instanceId);
      this.autoOwnerHistory.set(s.instanceId,{owner:s.owner,receiptScope:s.receiptScope,expiresAt:this.now()+10*60_000});
      while(this.autoOwnerHistory.size>64)this.autoOwnerHistory.delete(this.autoOwnerHistory.keys().next().value);
    }
    s.connected=false;
    if(s.pollWaiter){
      clearTimeout(s.pollWaiter.timer);s.pollWaiter.resolve({request:null});s.pollWaiter=null;
    }
    for(const pending of s.pending.values()){clearTimeout(pending.timer);pending.reject(issue(s.queue.some(item=>s.pending.get(item.requestId)===pending)?reason:'STUDIO_RESULT_UNKNOWN'));}
    s.pending.clear();s.queue.length=0;
    return true;
  }
  close(owner,id) {this.ownerSession(owner,id);this.disconnect(id);return {worldSessionId:id,status:'disconnected'};}
  dispose(){for(const id of [...this.sessions.keys()])this.disconnect(id);this.autoOwnerHistory.clear();}
}
