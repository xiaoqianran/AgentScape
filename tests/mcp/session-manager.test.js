import { describe,it,expect } from 'vitest';
import { mkdtemp,rm,access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SessionManager } from '../../apps/mcp-server/SessionManager.js';
import { actionSchemas } from '../../apps/mcp-server/registerTools.js';
import { createSecurity } from '../../apps/mcp-server/security.js';

describe('Session limits and cleanup with real Runtime',()=>{
 it('enforces mutual exclusion, idempotency binding, TTL, cancellation, timeout and cleanup',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'mcp-limits-'));
  // Keep this real-runtime test independent of scheduler jitter. Age the session explicitly below to exercise TTL.
  const ttlMs=900000;
  const manager=new SessionManager({root,maxSessions:1,ttlMs});
  try {
   const {worldSessionId:id}=await manager.create('a'); const s=manager.get('a',id);
   await expect(manager.create('a')).rejects.toThrow('SESSION_LIMIT');
   let release; const active=manager.run('a',id,()=>new Promise(r=>{release=r;}),{requestId:'one',fingerprint:'a'});
   await Promise.resolve();
   s.lastUsed=Date.now()-ttlMs-1; await manager.reap();
   expect(manager.sessions.get(id)).toBe(s); // active work is never expired by the idle reaper
   await expect(manager.run('a',id,()=>{})).rejects.toThrow('SESSION_BUSY');
   await expect(manager.run('a',id,()=>{},{requestId:'one',fingerprint:'b'})).rejects.toThrow('IDEMPOTENCY_CONFLICT');
   release('ok');await active;
   await expect(s.host.execute('evil',{})).rejects.toThrow('SKILL_FORBIDDEN');
   expect(()=>actionSchemas.moveObject.parse({id:'cup',position:[NaN,0,0]})).toThrow();
   const abort=new AbortController();abort.abort();
   await expect(manager.run('a',id,(s,signal)=>s.host.execute('navigateTo',{id:'agent_01',end:[4,0,4]},signal),{signal:abort.signal})).rejects.toThrow('ACTION_CANCELLED');
   s.host.maxSteps=1;
   await expect(manager.run('a',id,s=>s.host.execute('navigateTo',{id:'agent_01',end:[4,0,4]}))).rejects.toThrow('ACTION_TIMEOUT');
   expect(s.host.world.mutationOwner).toBe(null);
   await manager.reap(); expect(manager.sessions.get(id)).toBe(s); expect(s.host.world.ready).toBe(true);
   await expect(manager.run('a',id,()=>{throw new Error('runtime failure');})).rejects.toThrow('runtime failure');
   expect(s.active).toBe(null);
   manager.maxExportBytes=1; await expect(manager.export(s)).rejects.toThrow('EXPORT_LIMIT');
   const sessionDirectory=s.directory;
   s.lastUsed=Date.now()-ttlMs-1; await manager.reap();await expect(access(sessionDirectory)).rejects.toMatchObject({code:'ENOENT'});expect(manager.sessions.size).toBe(0);expect(s.host.world.ready).toBe(false);
   const next=await manager.create('a'); const live=manager.get('a',next.worldSessionId);
   const action=manager.run('a',next.worldSessionId,(s,signal)=>s.host.execute('navigateTo',{id:'agent_01',end:[4,0,4]},signal));
   await Promise.resolve();const closing=manager.close('a',next.worldSessionId);
   await expect(action).rejects.toThrow('ACTION_CANCELLED');await closing;expect(live.host.world.ready).toBe(false);
  } finally {await manager.dispose();await rm(root,{recursive:true,force:true});}
 },30000);
 it('requires strong independent credentials',()=>{expect(()=>createSecurity([{identity:'a',token:'short'}])).toThrow();});
});

it('admits 10000 settled requests and restores without exhausting either window',async()=>{
 const manager=new SessionManager({root:await mkdtemp(path.join(tmpdir(),'request-window-')),repository:{compiledStore:()=>null,loadWorld:async()=>{throw Error('missing save');}}});
 try {
  const {worldSessionId:id}=await manager.create('owner');
  for(let i=0;i<10000;i++){
   await manager.run('owner',id,()=>i,{requestId:String(i),fingerprint:'read'});
   try{await manager.restore('owner','missing',String(i)); throw Error('unexpected restore');}
   catch(error){if(error.message!=='missing save')throw error;}
  }
  expect(manager.get('owner',id).requests.size).toBe(256);
  expect(manager.restoreRequests.size).toBe(256);
 } finally {await manager.dispose();await rm(manager.root,{recursive:true,force:true});}
});

it('waits for an in-flight create when disposing and leaves no directories',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'mcp-create-dispose-'));
 const manager=new SessionManager({root});
 try {
  const pending=manager.create('owner');
  const rejected=expect(pending).rejects.toThrow('MANAGER_CLOSED');
  await manager.dispose();
  await rejected;
  expect(manager.pending).toBe(0);
  expect(manager.creating.size).toBe(0);
  expect(manager.sessions.size).toBe(0);
  const {readdir}=await import('node:fs/promises');
  expect(await readdir(root)).toEqual([]);
 }finally{await manager.dispose();await rm(root,{recursive:true,force:true});}
},30000);
it('shares one close operation with concurrent manager disposal',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'mcp-close-dispose-'));
 const manager=new SessionManager({root});
 try{
  const {worldSessionId:id}=await manager.create('owner');
  const first=manager.close('owner',id);
  expect(manager.close('owner',id)).toBe(first);
  await Promise.all([first,manager.dispose()]);
  expect(manager.sessions.size).toBe(0);
 }finally{await manager.dispose();await rm(root,{recursive:true,force:true});}
},30000);

it('retires a replacement whose loader ignores abort and admits another world',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'stuck-replace-'));
 const manager=new SessionManager({root,maxSessions:1,cleanupMs:20,hostOptions:{timeoutMs:30}});
 let release;
 try {
  const {worldSessionId:id}=await manager.create('owner');
  const host=manager.get('owner',id).host;
  host.world.assetModule.instantiate=()=>new Promise(resolve=>{release=resolve;});
  await expect(manager.run('owner',id,(s,signal)=>s.host.execute('replaceAsset',{id:'cup_01',assetId:'cup'},signal))).rejects.toThrow('ACTION_TIMEOUT');
  expect(release).toBeTypeOf('function');
  expect(host.world.faultCode).toBeTruthy();
  expect(host.disposed).not.toBe(true);
  const fresh=await manager.create('owner');
  expect(fresh.worldSessionId).not.toBe(id);
  const next=manager.get('owner',fresh.worldSessionId).host;
  const instantiate=next.world.assetModule.instantiate.bind(next.world.assetModule);
  let resume,started;
  const gate=new Promise(resolve=>{resume=resolve;});
  const entered=new Promise(resolve=>{started=resolve;});
  next.world.assetModule.instantiate=async(...args)=>{started();await gate;return instantiate(...args);};
  const late=manager.run('owner',fresh.worldSessionId,(s,signal)=>s.host.execute('replaceAsset',{id:'cup_01',assetId:'cup'},signal));
  const rejected=expect(late).rejects.toThrow('ACTION_CANCELLED');
  await entered;
  await manager.close('owner',fresh.worldSessionId);
  await rejected;
  expect(next.world.faultCode).toBe('SESSION_RETIRED');
  await expect(manager.create('owner')).rejects.toThrow('RETIRED_HOST_BUDGET');
  const spawned=[];
  next.world.events.on('object.spawned',event=>spawned.push(event.id));
  resume();
  await Promise.allSettled([...next.writers]);
  expect(next.disposed).toBe(true);
  expect((await manager.create('owner')).worldSessionId).toBeTruthy();
  expect(spawned).toEqual([]);
 }finally{await manager.dispose();await rm(root,{recursive:true,force:true});}
});

it('reaps all expired sessions even if one host cleanup fails',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'mcp-reap-fault-'));
 const manager=new SessionManager({root});
 try{
  const a=manager.get('owner',(await manager.create('owner')).worldSessionId);
  const b=manager.get('owner',(await manager.create('owner')).worldSessionId);
  a.host.executor.close=()=>{throw Error('executor cleanup fault');};
  a.lastUsed=b.lastUsed=0;
  await expect(manager.reap()).rejects.toThrow('SESSION_CLEANUP_FAILED');
  expect(manager.sessions.size).toBe(0);
  expect(a.host.world.physics.world).toBeNull();
  expect(b.host.world.physics.world).toBeNull();
 }finally{await manager.dispose();await rm(root,{recursive:true,force:true});}
});
