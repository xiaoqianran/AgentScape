import {it,expect} from 'vitest';
import {createServer} from 'node:http';
import {mkdtemp,rm,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {startServer} from '../../apps/mcp-server/main.mjs';
it('fails safely on port conflicts, rate limits and never reloads stale data',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'mcp-restart-'));
 const tokens=[{identity:'test',token:randomBytes(32).toString('hex')}];
 await mkdir(path.join(root,'old-session'));await writeFile(path.join(root,'old-session','broken.json.tmp'),'{');
 const app=await startServer({root,tokens,port:0,security:{rate:1}});
 try {
  expect(app.manager.sessions.size).toBe(0);
  await expect(startServer({root,tokens,port:app.port})).rejects.toThrow();
  const url=`http://127.0.0.1:${app.port}/mcp`,headers={Authorization:`Bearer ${tokens[0].token}`};
  await fetch(url,{method:'POST',headers,body:'{}'});
  const limited=await fetch(url,{method:'POST',headers,body:'{}'});
  expect(limited.status).toBe(429);
  expect(Number(limited.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
  expect(Number(limited.headers.get('retry-after'))).toBeLessThanOrEqual(60);
 } finally {await app.close();await rm(root,{recursive:true,force:true});}
});


it('enforces a uniform 10 MiB envelope for both MCP endpoints',async()=>{
 const token=randomBytes(32).toString('hex');
 const root=await mkdtemp(path.join(tmpdir(),'mcp-message-limit-'));
 const app=await startServer({root,tokens:[{identity:'test',token}],port:0});
 const url='http://127.0.0.1:'+app.port;
 const headers={Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json, text/event-stream'};
 const body=JSON.stringify({jsonrpc:'2.0',id:1,method:'ping',params:{padding:'x'.repeat(8*1024*1024)}});
 const post=(route,body,extra={})=>fetch(url+route,{method:'POST',headers:{...headers,...extra},body});
 try {
  for(const route of ['/mcp','/agent-mcp']){
   expect((await post(route,body)).status).not.toBe(413);
   expect((await post(route,'x'.repeat(10*1024*1024+1))).status).toBe(413);
   expect((await post(route,body,{Authorization:'Bearer invalid'})).status).toBe(401);
  }
  expect(app.http.requestTimeout).toBe(120000);
 }finally{await app.close();await rm(root,{recursive:true,force:true});}
});

it('retains fixed quotas and idle expiry for remote deployments',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'mcp-public-budget-'));
 const tokens=[{identity:'test',token:randomBytes(32).toString('hex')}];
 const app=await startServer({root,dataRoot:path.join(root,'assets'),tokens,port:0,codeExecution:{mode:'disabled',remote:true}});
 try{
   const created=await app.manager.create('test');
   expect(created.actionBudget.mode).toBe('fixed');
   expect(created.expiresAt).toBeGreaterThan(Date.now());
   const s=app.manager.sessions.get(created.worldSessionId);
   s.lastUsed=Date.now()-901000;
   expect(app.manager.list('test').sessions).toHaveLength(1);
   await app.manager.reap();
   expect(app.manager.list('test').sessions).toHaveLength(0);
 }finally{await app.close();await rm(root,{recursive:true,force:true})}
});
