import { expect,it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../../apps/mcp-server/main.mjs';
import { connect } from '../../sdk/engine/client.mjs';

it('recovers a discarded create receipt and isolates concurrent retries by owner',async()=>{
 const root=await mkdtemp(join(tmpdir(),'as-create-retry-')),token=randomUUID(),other=randomUUID();
 const app=await startServer({root,dataRoot:join(root,'assets'),port:0,tokens:[{identity:'a',token},{identity:'b',token:other}],codeExecution:{mode:'disabled'}});
 let a,b;
 try{
  const url='http://127.0.0.1:'+app.port+'/mcp';
  a=await connect({url,token});b=await connect({url,token:other});
  const rid=randomUUID();
  // Server actually executes the request; deliberately discard its receipt.
  const response=await fetch(url,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'world_operation_execute',arguments:{version:1,operation:'world.create',params:{},requestId:rid}}})});
  expect(response.ok).toBe(true); await response.body.cancel();
  const receipts=await Promise.all([a.execute('world.create',{}, {requestId:rid}),a.execute('world.create',{}, {requestId:rid})]);
  expect(receipts[0]).toEqual(receipts[1]); const world=receipts[0].data.worldSessionId;
  expect((await a.execute('world.list')).data.sessions).toHaveLength(1);
  const pendingId=randomUUID();
  const pending=await Promise.all([a.execute('world.create',{}, {requestId:pendingId}),a.execute('world.create',{}, {requestId:pendingId})]);
  expect(pending[0]).toEqual(pending[1]);
  expect((await a.execute('world.list')).data.sessions).toHaveLength(2);
  await a.execute('world.close',{}, {world:pending[0].data.worldSessionId});
  const otherWorld=(await b.execute('world.create',{}, {requestId:rid})).data.worldSessionId;
  expect(otherWorld).not.toBe(world);
  await expect(b.snapshot(world)).rejects.toMatchObject({code:'SESSION_NOT_FOUND'});
  const plan=await a.prepareUpdate(world,'cup_01',{position:[3,2,7]});
  const first=await a.execute(plan.operation,plan.params,plan.options);
  expect(await a.execute(plan.operation,plan.params,plan.options)).toEqual(first);
  await expect(a.execute('object.create',{id:'foo',asset:'builtin://cup',unknownSecret:'do-not-echo'},{world})).rejects.toMatchObject({code:'INVALID_ARGUMENTS',details:{error:{issues:[{code:'unrecognized_keys',path:[]}]}}});
  const route=await a.previewNavigation(world,{actor:'agent_01',position:[4,0,2]});
  const job=await a.navigate(world,{actor:'agent_01',position:[4,0,2]},{expectedRevision:route.revision});
  const cancelledWait=new AbortController();cancelledWait.abort();
  await expect(a.waitTask(world,job.data.id,{signal:cancelledWait.signal})).rejects.toMatchObject({code:'CANCELLED'});
  const terminal=await a.waitTask(world,job.data.id,{timeoutMs:10000});
  expect(terminal.data.status).toBe('succeeded');
  expect(terminal.verification.status).toBe('verified');
  await a.execute('world.close',{}, {world});
  await expect(a.execute('world.create',{}, {requestId:rid})).rejects.toMatchObject({code:'SESSION_NOT_FOUND'});
  await b.execute('world.close',{}, {world:otherWorld});
 }finally{await a?.close();await b?.close();await app.close();await rm(root,{recursive:true,force:true});}
},30000);

it('local idle TTL is opt-in, closes idle worlds even with a passive revision watch',async()=>{
 const root=await mkdtemp(join(tmpdir(),'as-idle-lease-')),token=randomUUID();
 const previous=process.env.AGENTSCAPE_MCP_IDLE_TTL_MS;
 process.env.AGENTSCAPE_MCP_IDLE_TTL_MS='1000';let app,a,watch;
 try{
  app=await startServer({root,dataRoot:join(root,'assets'),port:0,tokens:[{identity:'a',token}],codeExecution:{mode:'disabled'}});
  a=await connect({url:'http://127.0.0.1:'+app.port+'/mcp',token});
  const created=await a.execute('world.create');expect(created.data.expiresAt).toBeGreaterThan(Date.now());
  const world=created.data.worldSessionId;watch=a.watchRevisions(world);
  expect((await watch.next()).value.status).toBe('snapshot-required');
  await expect(watch.next()).rejects.toMatchObject({code:'SESSION_CLOSED'});
  expect((await a.execute('world.list')).data.sessions).toHaveLength(0);
 }finally{await watch?.return();await a?.close();await app?.close();await rm(root,{recursive:true,force:true});if(previous===undefined)delete process.env.AGENTSCAPE_MCP_IDLE_TTL_MS;else process.env.AGENTSCAPE_MCP_IDLE_TTL_MS=previous;}
},15000);

it('preserves active creation id across another owner failed-request pressure',async()=>{
 const root=await mkdtemp(join(tmpdir(),'as-create-pressure-')),token=randomUUID(),other=randomUUID();
 const app=await startServer({root,dataRoot:join(root,'assets'),port:0,managerOptions:{maxSessions:2},tokens:[{identity:'a',token},{identity:'b',token:other}],codeExecution:{mode:'disabled'}});
 let a,b;
 try{
  const url='http://127.0.0.1:'+app.port+'/mcp';a=await connect({url,token});b=await connect({url,token:other});
  const rid=randomUUID(),created=await a.execute('world.create',{}, {requestId:rid});
  const filler=await b.execute('world.create');
  for(let i=0;i<256;i++)await expect(b.execute('world.create',{}, {requestId:randomUUID()})).rejects.toMatchObject({code:'SESSION_LIMIT'});
  await b.execute('world.close',{}, {world:filler.data.worldSessionId});
  expect(await a.execute('world.create',{}, {requestId:rid})).toEqual(created);
  expect((await a.execute('world.list')).data.sessions).toHaveLength(1);
  await a.execute('world.close',{}, {world:created.data.worldSessionId});
  await expect(a.execute('world.create',{}, {requestId:rid})).rejects.toMatchObject({code:'SESSION_NOT_FOUND'});
 }finally{await a?.close();await b?.close();await app.close();await rm(root,{recursive:true,force:true});}
},30000);

it('partial rotation preserves current solver position after fixed ticks with unchanged revision',async()=>{
 const root=await mkdtemp(join(tmpdir(),'as-patch-pose-')),token=randomUUID(),other=randomUUID();
 const app=await startServer({root,dataRoot:join(root,'assets'),port:0,tokens:[{identity:'a',token},{identity:'b',token:other}],codeExecution:{mode:'disabled'}});
 let a,b;
 try{
  const url='http://127.0.0.1:'+app.port+'/mcp';a=await connect({url,token});b=await connect({url,token:other});
  const world=(await a.execute('world.create')).data.worldSessionId;
  await a.execute('object.create',{id:'falling',asset:'builtin://cup',level:'physical',position:[4,6,4]},{world});
  const plan=await a.prepareUpdate(world,'falling',{quaternion:[0,0.70710678,0,0.70710678]});
  expect(plan.operation).toBe('object.patchTransform');expect(plan.params.changes).not.toHaveProperty('position');
  await a.execute('simulation.step',{steps:60},{world});
  const falling=await a.inspectPhysics(world,'falling');
  expect(falling.data.position[1]).toBeLessThan(3);
  expect(falling.revision).toBe(plan.options.expectedRevision);
  const receipt=await a.execute(plan.operation,plan.params,plan.options);
  expect((await a.inspectPhysics(world,'falling')).data.position).toEqual(falling.data.position);
  expect(await a.execute(plan.operation,plan.params,plan.options)).toEqual(receipt);
  // Alias and v1 share the same application handler and receipt namespace.
  expect((await a.call('scene_patch_transform',{...plan.params,expectedRevision:plan.options.expectedRevision,requestId:plan.options.requestId},{world})).data).toEqual(receipt.data);
  await expect(b.execute(plan.operation,plan.params,plan.options)).rejects.toMatchObject({code:'SESSION_NOT_FOUND'});
  await expect(a.execute('world.create',{}, {requestId:'invalid'})).rejects.toMatchObject({code:'INVALID_ARGUMENTS',usage:true});
  await expect(a.inspectPhysics('invalid','falling')).rejects.toMatchObject({code:'INVALID_ARGUMENTS',usage:true});
  await a.execute('world.close',{}, {world});
 }finally{await a?.close();await b?.close();await app.close();await rm(root,{recursive:true,force:true});}
},30000);
