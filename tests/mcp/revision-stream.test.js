import { expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once, EventEmitter } from 'node:events';
import { createInterface } from 'node:readline';
import { setImmediate as immediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../apps/mcp-server/main.mjs';
import { handleRevisionStream } from '../../apps/mcp-server/RevisionStreamHttp.js';
import { advanceWorldRevision } from '../../modules/world/runtime/WorldRevisions.js';
import { EventBus } from '../../foundation/EventBus.js';
import { connect } from '../../sdk/engine/client.mjs';

it('pushes to Node and CLI over persistent owner HTTP streams; supports resume, close, TTL and quarantine', async () => {
  const root = await mkdtemp(join(tmpdir(), 'asc-watch-'));
  const tokens = ['alice','bob'].map(identity => ({identity,token:randomBytes(32).toString('hex')}));
  const app = await startServer({port:0,root,dataRoot:join(root,'assets'),tokens,managerOptions:{ttlMs:60000}});
  const url = 'http://127.0.0.1:'+app.port+'/mcp';
  const [a,b] = await Promise.all(tokens.map(({token}) => connect({url,token})));
  let child;
  try {
    let streams = 0;
    app.http.on('request',req => { if(req.url === '/world-events') streams++; });
    const world = (await a.execute('world.create')).data.worldSessionId;
    const watch = a.watchRevisions(world);
    const first = (await watch.next()).value;
    expect(first).toMatchObject({status:'snapshot-required',cursor:{worldSessionId:world}});
    await expect(b.watchRevisions(world).next()).rejects.toMatchObject({code:'SESSION_OR_STREAM_NOT_FOUND'});
    const request = await fetch(new URL('world-events',url),{method:'POST',headers:{authorization:'Bearer '+tokens[0].token,'x-agentscape-project':'anything'},body:JSON.stringify({worldSessionId:world})});
    expect(request.status).toBe(403);
    child = spawn(process.execPath,[fileURLToPath(new URL('../../sdk/engine/cli.mjs',import.meta.url)),
      'world','watch','--after-revision',String(first.cursor.revision),'--count','2','--timeout','15000'],
      {env:{...process.env,AGENTSCAPE_MCP_URL:url,AGENTSCAPE_MCP_TOKEN:tokens[0].token,AGENTSCAPE_WORLD:world},windowsHide:true});
    const childExit = once(child,'exit');
    const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
    expect(JSON.parse((await lines.next()).value)).toEqual({status:'ok',cursor:first.cursor,revisions:[],hasMore:false});
    const count = streams;
    const next = watch.next();
    await a.update(world,'cup_01',{position:[1,2,3]});
    const revision = (await next).value;
    expect(revision.revisions).toEqual([first.cursor.revision+1]);
    expect(JSON.parse((await lines.next()).value)).toEqual(revision);
    expect((await childExit)[0]).toBe(0);
    expect(streams).toBe(count); // same two sockets, no per-revision reconnect
    await watch.return();
    await a.update(world,'cup_01',{position:[2,3,4]});
    const cancel = new AbortController();
    const resumed = a.watchRevisions(world,{after:revision.cursor,signal:cancel.signal});
    const replay = (await resumed.next()).value;
    expect(replay.revisions).toEqual([revision.cursor.revision+1]);
    const waiting = resumed.next();
    cancel.abort();
    await expect(waiting).rejects.toMatchObject({code:'CANCELLED'});
    const restored = (await a.execute('world.restore',{saveId:(await a.execute('world.save',{},{world})).data.saveId})).data.worldSessionId;
    const isolated = a.watchRevisions(restored,{after:replay.cursor});
    expect((await isolated.next()).value).toMatchObject({status:'snapshot-required',cursor:{worldSessionId:restored}});
    app.manager.sessions.get(restored).host.world.quarantine('test');
    await expect(isolated.next()).rejects.toMatchObject({code:'PROJECT_RUNTIME_QUARANTINED'});
    await expect(a.watchRevisions(restored).next()).rejects.toMatchObject({code:'PROJECT_RUNTIME_QUARANTINED'});
    const ttl = a.watchRevisions(world,{after:replay.cursor});
    expect((await ttl.next()).value.revisions).toEqual([]);
    app.manager.sessions.get(world).lastUsed -= 60001;
    await app.manager.reap();
    await expect(ttl.next()).rejects.toMatchObject({code:'SESSION_CLOSED'});
    const own = (await b.execute('world.create')).data.worldSessionId;
    const ended = b.watchRevisions(own);
    await ended.next();
    const stopped = ended.next();
    const check = expect(stopped).rejects.toMatchObject({code:'CANCELLED'});
    await b.close(); await check;
    const ownerWorld = (await a.execute('world.create')).data.worldSessionId;
    const closed = a.watchRevisions(ownerWorld);
    await closed.next(); await a.execute('world.close',{},{world:ownerWorld});
    await expect(closed.next()).rejects.toMatchObject({code:'SESSION_CLOSED'});
  } finally {
    child?.kill();
    await Promise.allSettled([a.close(),b.close()]);
    await app.close();
    await rm(root,{recursive:true,force:true});
  }
},30000);

it('bounds slow readers to the shared journal and one scheduled drain; releases capped leases',async()=>{
  const id='00000000-0000-4000-a000-000000000001';
  const world={revision:0,events:new EventBus()}, shutdown=new AbortController();
  const manager={get:()=>({host:{world,shutdown}})}, auth=async()=>({owner:'alice',body:{worldSessionId:id}});
  class Sink extends EventEmitter {
    frames=[]; writable=false;
    writeHead(status){this.status=status;return this;}
    write(line){this.frames.push(JSON.parse(line));return this.writable;}
    end(line){if(line)this.frames.push(JSON.parse(line));this.emit('close');}
  }
  const attach=async()=>{const sink=new Sink();await handleRevisionStream({method:'POST',url:'/world-events',headers:{}},sink,auth,manager);return sink;};
  const clients=[];
  try{
    for(let i=0;i<8;i++)clients.push(await attach());
    expect((await attach()).status).toBe(429);
    for(let i=0;i<129;i++)advanceWorldRevision(world);
    await immediate();
    expect(clients.every(c=>c.frames.length===1)).toBe(true);
    const c=clients[0];c.writable=true;c.emit('drain');await immediate();
    expect(c.frames[1]).toMatchObject({status:'snapshot-required',cursor:{revision:129}});
    c.end();
    clients[0]=await attach();expect(clients[0].status).toBe(200);
  }finally{for(const c of clients)c.end();}
  expect(world.events.listeners.size).toBe(0);
});
