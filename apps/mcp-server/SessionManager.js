import { createRequestWindow } from '../../application/scene/RequestWindow.js';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { HeadlessWorldHost } from './HeadlessWorldHost.js';
import { SceneObjectForge } from '../../application/object-forge/SceneObjectForge.js';
import { INLINE_WORLD_BYTES } from './TransferLimits.js';
export const DEFAULT_MAX_EXPORT_BYTES=INLINE_WORLD_BYTES;
export class SessionManager {
 constructor({root,maxSessions=4,maxRetiredHosts=maxSessions,ttlMs=900000,cleanupMs=500,maxExportBytes=DEFAULT_MAX_EXPORT_BYTES,hostOptions={},repository=null}={}) {
  this.root=path.resolve(root); this.maxSessions=maxSessions; this.ttlMs=ttlMs; this.maxExportBytes=maxExportBytes; this.hostOptions=hostOptions; this.sessions=new Map(); this.pending=0; this.creating=new Set();
  if(!Number.isSafeInteger(maxRetiredHosts)||maxRetiredHosts<0) throw new RangeError('Invalid retired host budget');
  this.retiredHosts=new Set();
  this.maxRetiredHosts=maxRetiredHosts;
  this.cleanupMs=cleanupMs;
  this.timer=setInterval(()=>this.reap().catch(()=>{}),Math.min(ttlMs,30000)); this.timer.unref();
  this.repository=repository;this.liveCreations=new Map();this.createRequests=createRequestWindow({limitCode:'CREATE_REQUEST_LIMIT'});this.restoreRequests=createRequestWindow({limitCode:'RESTORE_REQUEST_LIMIT'});
 }
 // Live successful IDs cannot be evicted by unrelated settled failures.
 // The bounded window remains for failed or closed requests; live records
 // belong to a session (and its owner) until that session is actually closed.
 createOnce(owner,kind,requestId,fingerprint,window,factory,{refresh=false}={}) {
  if(!requestId)return factory();
  const key=JSON.stringify([kind,owner,requestId]), live=this.liveCreations.get(key);
  if(live&&live.fingerprint!==fingerprint)throw new Error('IDEMPOTENCY_CONFLICT');
  const replay=live?.promise??window.replay(key,fingerprint);
  if(replay)return replay.then(value=>{
   const session=this.get(owner,value.worldSessionId);
   return refresh?this.describe(session):value;
  });
  window.ensureCapacity();
  const promise=factory();
  this.liveCreations.set(key,{fingerprint,promise,window});
  window.track(key,fingerprint,promise);
  void promise.then(value=>{
   const session=this.sessions.get(value.worldSessionId);
   if(session)session.creationKey=key;
   else this.liveCreations.delete(key);
  },()=>this.liveCreations.delete(key));
  return promise;
 }
 create(owner,options={}) {
  return this.createOnce(owner,'create',options.requestId,JSON.stringify(options.assetIds??[]),this.createRequests,()=>{
   const promise=this.createSession(owner,options);
   this.creating.add(promise);
   promise.then(()=>this.creating.delete(promise),()=>this.creating.delete(promise));
   return promise;
  });
 }
 async createSession(owner,{assetIds=[]}={}) {
  if(this.disposed) throw new Error('MANAGER_CLOSED');
  if(this.sessions.size+this.pending>=this.maxSessions) throw new Error('SESSION_LIMIT');
  if(this.sessions.size+this.pending+this.retiredHosts.size>=this.maxSessions+this.maxRetiredHosts) throw new Error('RETIRED_HOST_BUDGET');
  this.pending++;
  let host,directory;
  try {
   host=await HeadlessWorldHost.create({...this.hostOptions,owner,repository:this.repository,assetIds});
   if(this.disposed) throw new Error('MANAGER_CLOSED');
   const id=randomUUID();directory=path.join(this.root,id); await mkdir(directory,{recursive:true});
   if(this.disposed) throw new Error('MANAGER_CLOSED');
   this.sessions.set(id,{id,owner,host,forge:new SceneObjectForge(),directory,lastUsed:Date.now(),active:null,closing:false,requests:createRequestWindow()});
   return this.status(owner,id);
  } catch(e) { try { host?.close(); } finally { if(directory)await rm(directory,{recursive:true,force:true}); } throw e; } finally { this.pending--; }
 }
 get(owner,id) { const s=this.sessions.get(id); if(!s || s.owner!==owner || s.closing) throw new Error('SESSION_NOT_FOUND'); s.lastUsed=Date.now(); return s; }
 list(owner) {
  return {sessions:[...this.sessions.values()]
   .filter(s=>s.owner===owner&&!s.closing&&!s.host.closed)
   .map(s=>this.describe(s))};
 }
 status(owner,id) { return this.describe(this.get(owner,id)); }
 describe(s) { return {worldSessionId:s.id,actionBudget:s.host.actionBudget,environmentId:s.host.world.environment.id,tick:s.host.world.simulation.tick,execution:s.active || s.host.world.mutationOwner?'running':'idle',expiresAt:Number.isFinite(this.ttlMs)?s.lastUsed+this.ttlMs:null}; }
 async run(owner,id,operation,{requestId,fingerprint,signal}={}) {
  const s=this.get(owner,id);
  const replay=s.requests.replay(requestId,fingerprint);
  if(replay)return replay;
  if(s.active) throw new Error('SESSION_BUSY');
  if(requestId)s.requests.ensureCapacity();
  const controller=new AbortController();
  let deadline,grace;
  const abort=()=>controller.abort(new Error('ACTION_CANCELLED'));
  const interrupted=new Promise((_,reject)=>{
   controller.signal.addEventListener('abort',()=>{
    grace=setTimeout(()=>{
     s.host.isolate();
     reject(controller.signal.reason);
    },this.cleanupMs);
   },{once:true});
  });
  signal?.addEventListener('abort',abort,{once:true});
  if(signal?.aborted) abort();
  deadline=setTimeout(()=>controller.abort(new Error('ACTION_TIMEOUT')),s.host.timeoutMs);
  const work=s.host.track(Promise.resolve().then(()=>{
   controller.signal.throwIfAborted();
   return operation(s,controller.signal);
  }));
  const promise=Promise.race([work,interrupted]).then(value=>{
   controller.signal.throwIfAborted();
   return value;
  },error=>{throw controller.signal.aborted ? controller.signal.reason : error;});
  s.active={controller,promise};
  if(requestId) s.requests.track(requestId,fingerprint,promise);
  try { return await promise; }
  finally {
   clearTimeout(deadline);clearTimeout(grace);
   signal?.removeEventListener('abort',abort);
   s.active=null;s.lastUsed=Date.now();
   if(s.host.closed && !s.closing) await this.close(owner,id);
  }
 }
 async export(s) {
  if(s.host.world.mutationOwner) throw new Error('SESSION_BUSY');
  const snapshot=s.host.world.serialize({name:'Remote MCP snapshot'});
  return {...await this.writeExport(s,'snapshot',snapshot),snapshot,scope:'scene-json-only'};
 }
 async writeExport(s,prefix,value) {
  const json=JSON.stringify(value),bytes=Buffer.byteLength(json);
  if(bytes>this.maxExportBytes)throw new Error('EXPORT_LIMIT');
  const fileName=`${prefix}-${randomUUID()}.json`,temporary=path.join(s.directory,`${fileName}.tmp`),target=path.join(s.directory,fileName);
  try {await writeFile(temporary,json,{flag:'wx'});JSON.parse(await readFile(temporary,'utf8'));await rename(temporary,target);}
  finally {await rm(temporary,{force:true});}
  return {state:'exported',fileName,bytes};
 }
 async save(owner,s) {
  if(s.host.world.mutationOwner) throw new Error('SESSION_BUSY');
  if(!this.repository)throw new Error('PERSISTENCE_UNAVAILABLE');
  return this.repository.saveWorld(owner,s.host.world.serialize({name:'Saved MCP world'}));
 }
 async restore(owner,saveId,requestId) {
  if(!this.repository)throw new Error('PERSISTENCE_UNAVAILABLE');
  return this.createOnce(owner,'restore',requestId,saveId,this.restoreRequests,async()=>{
   const data=await this.repository.loadWorld(owner,saveId);
   const session=await this.create(owner,{assetIds:data.dependencies.map(d=>d.assetId)});
   try{await this.run(owner,session.worldSessionId,s=>s.host.world.restoreSnapshot(data.snapshot));return this.status(owner,session.worldSessionId);}
   catch(error){await this.close(owner,session.worldSessionId);throw error;}
  },{refresh:true});
 }
 async exportAuthoring(s) {
  const document=s.host.session.authoring.export();
  const draft={schema:'agentscape.remote-authoring',schemaVersion:1,sources:s.host.authoringSources,document,promotions:s.host.session.promotion.exportState()};
  return {...await this.writeExport(s,'authoring',draft),scope:'authoring-source-and-document-only',draft};
 }
 close(owner,id) {
  const s=this.sessions.get(id);
  if(!s || s.owner!==owner)return Promise.reject(new Error('SESSION_NOT_FOUND'));
  if(s.closePromise)return s.closePromise;
  s.closing=true;
  s.closePromise=Promise.resolve().then(async()=>{
   s.active?.controller.abort(new Error('ACTION_CANCELLED'));
   try { await s.active?.promise.catch(()=>{}); s.host.close(); }
   finally {
    if(s.host.writers?.size) {
     this.retiredHosts.add(s.host);
     Promise.allSettled([...s.host.writers]).then(()=>this.retiredHosts.delete(s.host));
    }
    this.sessions.delete(id);
    const record=this.liveCreations.get(s.creationKey);
    this.liveCreations.delete(s.creationKey);
    if(record){
     // Refresh the bounded closed-world tombstone. A saturated request
     // window must never prevent cleanup of real resources.
     try{
      record.window.ensureCapacity();
      record.window.track(s.creationKey,record.fingerprint,record.promise);
     }catch(error){if(!['CREATE_REQUEST_LIMIT','RESTORE_REQUEST_LIMIT'].includes(error.code))throw error;}
    }
    try { await s.archiveStorage?.dispose(); } finally { await rm(s.directory,{recursive:true,force:true}); } }
   if(s.host.disposalErrors?.length)throw new AggregateError(s.host.disposalErrors,'SESSION_CLEANUP_FAILED');
   return {worldSessionId:id,state:'closed'};
  });
  return s.closePromise;
 }
 async reap() { const results=await Promise.allSettled([...this.sessions.values()].filter(s=>s.host.closed || (!s.active && !s.host.world.mutationOwner && Date.now()-s.lastUsed>=this.ttlMs)).map(s=>this.close(s.owner,s.id)));const errors=results.filter(r=>r.status==="rejected").map(r=>r.reason);if(errors.length)throw new AggregateError(errors,"SESSION_CLEANUP_FAILED"); }
 dispose() {
  if(this.disposePromise)return this.disposePromise;
  this.disposed=true; clearInterval(this.timer); this.createRequests.clear(); this.liveCreations.clear();
  this.disposePromise=(async()=>{
   await Promise.allSettled([...this.creating]);
   const results=await Promise.allSettled([...this.sessions.values()].map(s=>this.close(s.owner,s.id)));
   const errors=results.filter(r=>r.status==='rejected').map(r=>r.reason);
   if(errors.length)throw new AggregateError(errors,'SESSION_CLEANUP_FAILED');
  })();
  return this.disposePromise;
 }
}
