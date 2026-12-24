import {expect,it} from 'vitest';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';
import {startServer} from '../../apps/mcp-server/main.mjs';
import {advanceWorldRevision,readWorldRevisions} from '../../modules/world/runtime/WorldRevisions.js';

it('expires the oldest revision at the retention boundary',()=>{
 const w={revision:7}, read=after=>readWorldRevisions(w,'a',after);
 const old=read().cursor;
 for(let i=0;i<128;i++) advanceWorldRevision(w);
 expect(read(old).revisions[0]).toBe(8);
 advanceWorldRevision(w);
 expect(read(old).status).toBe('snapshot-required');
 expect(read({...old,revision:8}).revisions[0]).toBe(9);
 const checkpoint=read().cursor;
 w.revision++; // Future writers that bypass the journal must not cause an infinite empty page.
 expect(read(checkpoint).status).toBe('snapshot-required');
 advanceWorldRevision(w);
 expect(read(checkpoint).status).toBe('snapshot-required');
});
it('resumes headless revisions after HTTP reconnect without replaying writes',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'world-revisions-'));
 const tokens=['alice','bob'].map(identity=>({identity,token:randomBytes(32).toString('hex')}));
 const app=await startServer({tokens,port:0,root,managerOptions:{ttlMs:60000},dataRoot:path.join(root,'assets')});
 const clients=[];
 const connect=async({token})=>{
  const c=new Client({name:'resume-test',version:'1'});clients.push(c);
  await c.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:'+app.port+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+token}}}));
  return async(name,args={},error=false)=>{
   const res=await c.callTool({name,arguments:args}); const value=JSON.parse(res.content[0].text);
   expect(!!res.isError,JSON.stringify(value)).toBe(error);return value;
  };
 };
 try{
  const a=await connect(tokens[0]), b=await connect(tokens[1]);
  const session={worldSessionId:(await a('session_create')).worldSessionId};
  const {cursor}=await a('scene_revision_read',session);
  const initial=await a('scene_observe',session);
  await clients[0].close();
  const back=await connect(tokens[0]);
  for(const {id} of initial.objects.slice(0,2))
   await back('scene_apply',{...session,requestId:randomUUID(),operations:[{type:'remove',id}]});
  const page=await back('scene_revision_read',{...session,after:cursor,limit:1});
  expect(page).toMatchObject({status:'ok',revisions:[cursor.revision+1],hasMore:true});
  const last=await back('scene_revision_read',{...session,after:page.cursor});
  expect(last.revisions.at(-1)).toBe((await back('scene_observe',session)).revision);
  expect((await back('scene_revision_read',{...session,after:last.cursor})).revisions).toEqual([]);
  expect(JSON.stringify(await b('scene_revision_read',session,true))).toContain('SESSION_NOT_FOUND');
  const {saveId}=await back('world_save',session);
  const restored=await back('world_restore',{saveId,requestId:randomUUID()});
  expect((await back('scene_revision_read',{worldSessionId:restored.worldSessionId,after:last.cursor})).status).toBe('snapshot-required');
  // Exercise real eviction via many commits; no clock sleeps or requests that replay edits.
  for(let i=0;i<129;i++) {
   const op=i%2===0?'undo':'redo';
   await back('scene_history',{...session,operation:op,requestId:randomUUID()});
  }
  expect((await back('scene_revision_read',{...session,after:last.cursor})).status).toBe('snapshot-required');
  app.manager.get('alice',restored.worldSessionId).lastUsed-=60001;
  await app.manager.reap();
  expect(JSON.stringify(await back('scene_revision_read',{worldSessionId:restored.worldSessionId},true))).toContain('SESSION_NOT_FOUND');
  await back('session_close',session);
  expect(JSON.stringify(await back('scene_revision_read',session,true))).toContain('SESSION_NOT_FOUND');
  const isolated={worldSessionId:(await back('session_create')).worldSessionId};
  const isolatedCursor=(await back('scene_revision_read',isolated)).cursor;
  const world=app.manager.sessions.get(isolated.worldSessionId).host.world;
  world.quarantine('WORLD_MUTATION_ROLLBACK_FAILED');
  expect(world.revision).toBe(isolatedCursor.revision);
  expect(await back('scene_revision_read',{...isolated,after:isolatedCursor},true)).toMatchObject({code:'PROJECT_RUNTIME_QUARANTINED'});
 }finally{await Promise.allSettled(clients.map(c=>c.close()));await app.close();await rm(root,{recursive:true,force:true});}
},30000);
