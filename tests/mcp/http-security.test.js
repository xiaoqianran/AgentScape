import {it,expect} from 'vitest';
import {request} from 'node:http';
import {connect} from 'node:net';
import {mkdtemp,rm,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {startServer} from '../../apps/mcp-server/main.mjs';
it('drains active requests, gracefully ends revision streams and bounds incomplete socket shutdown',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'mcp-shutdown-'));
 const token=randomBytes(32).toString('hex');
 const app=await startServer({root,dataRoot:path.join(root,'assets'),tokens:[{identity:'test',token}],port:0});
 const sockets=[];
 const openSocket=()=>new Promise((resolve,reject)=>{
  const socket=connect(app.port,'127.0.0.1',()=>resolve(socket));
  sockets.push(socket);
  socket.once('error',reject);
 });
 let closeTimeout,requestToFinish;
 try {
  const idle=await openSocket();
  const partial=await openSocket();
  const socketClosures=Promise.all([idle,partial].map(socket=>new Promise(resolve=>socket.once('close',resolve))));
  partial.write('GET / HTTP/1.1\r\nHost: localhost\r\n');
  const body=JSON.stringify({jsonrpc:'2.0',id:1,method:'ping'});
  const requestStarted=new Promise(resolve=>app.http.on('request',req=>{if(req.url==='/agent-mcp')resolve();}));
  const responsePromise=new Promise((resolve,reject)=>{
   requestToFinish=request({host:'127.0.0.1',port:app.port,path:'/agent-mcp',method:'POST',
    headers:{Authorization:'Bearer '+token,'content-type':'application/json','content-length':Buffer.byteLength(body)}},res=>{
     let result='';res.setEncoding('utf8');res.on('data',data=>result+=data);res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(result)}));
   });
   requestToFinish.once('error',reject);
   requestToFinish.write(body.slice(0,1));
  });
  await requestStarted;
  const world=(await app.manager.create('test')).worldSessionId;
  const stream=await fetch(`http://127.0.0.1:${app.port}/world-events`,{method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify({worldSessionId:world})});
  expect(stream.status).toBe(200);
  const streamBody=stream.text();
  const began=Date.now();
  const shutdown=app.close();
  expect(app.close()).toBe(shutdown);
  requestToFinish.end(body.slice(1));
  expect(await responsePromise).toEqual({status:200,body:{jsonrpc:'2.0',id:1,result:{}}});
  expect(await streamBody).toContain('SESSION_CLOSED');
  await Promise.race([
   Promise.all([shutdown,socketClosures]),
   new Promise((_,reject)=>{closeTimeout=setTimeout(()=>reject(new Error('MCP shutdown exceeded 10s')),10000);}),
  ]);
  expect(Date.now()-began).toBeLessThan(10000);
  expect(idle.destroyed).toBe(true);
  expect(partial.destroyed).toBe(true);
  expect(app.http.listening).toBe(false);
 } finally {
  clearTimeout(closeTimeout);
  requestToFinish?.destroy();
  for(const socket of sockets)socket.destroy();
  await app.close();
  await rm(root,{recursive:true,force:true});
 }
},16000);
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
