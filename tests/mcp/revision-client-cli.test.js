import { expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFile as execFileCallback } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../apps/mcp-server/main.mjs';
import { connect } from '../../sdk/engine/client.mjs';

const execFile = promisify(execFileCallback);
const cliPath = fileURLToPath(new URL('../../sdk/engine/cli.mjs', import.meta.url));

it('uses the canonical revision cursor and snapshot through authenticated Node and CLI clients', async () => {
  const root = await mkdtemp(join(tmpdir(), 'asc-revision-client-'));
  const token = randomBytes(32).toString('hex'), otherToken = randomBytes(32).toString('hex');
  let app, client, other;
  try {
    app = await startServer({ port: 0, root, dataRoot: join(root, 'assets'), toolProfile: 'scene',
      tokens: [{identity:'owner',token}, {identity:'other',token:otherToken}] });
    const url = 'http://127.0.0.1:' + app.port + '/mcp';
    client = await connect({ url, token });
    other = await connect({ url, token: otherToken });
    expect((await client.operations()).find(item => item.name === 'world.revisions'))
      .toMatchObject({worldSessionId:'required',requestId:'unsupported',supportsExpectedRevision:false});
    const world = (await client.execute('world.create')).data.worldSessionId;
    const cli = async (...args) => {
      const {stdout,stderr} = await execFile(process.execPath,[cliPath,...args],{
        env:{...process.env,AGENTSCAPE_MCP_URL:url,AGENTSCAPE_MCP_TOKEN:token,AGENTSCAPE_WORLD:world},
        timeout:15000,windowsHide:true
      });
      expect(stderr).toBe('');
      return JSON.parse(stdout);
    };
    const initial = (await cli('world','revisions')).data;
    expect(initial).toMatchObject({status:'snapshot-required',cursor:{worldSessionId:world},revisions:[],hasMore:false});
    const snapshot = (await cli('world','snapshot','--page-size','1')).data;
    expect(snapshot.revision).toBe(initial.cursor.revision);
    expect(snapshot.objects.length).toBe(snapshot.total);
    const transforms = [{id:'cup_01',transform:{position:[3,2,7]}},{id:'table_01',transform:{position:[5,2,7]}}];
    const txArgs = ['scene','transaction','--stdin','--expected-revision',String(snapshot.revision),'--request-id',randomUUID()];
    const runTx = () => new Promise((resolve,reject)=>{
      const child = execFileCallback(process.execPath,[cliPath,...txArgs],{
        env:{...process.env,AGENTSCAPE_MCP_URL:url,AGENTSCAPE_MCP_TOKEN:token,AGENTSCAPE_WORLD:world},
        timeout:15000,windowsHide:true
      },(error,stdout,stderr)=>{
        if(error)return reject(error);
        try { expect(stderr).toBe(''); resolve(JSON.parse(stdout)); } catch (e) { reject(e); }
      });
      child.stdin.on('error',()=>{});
      child.stdin.end(JSON.stringify({transforms}));
    });
    const tx = await runTx();
    expect(tx).toMatchObject({ok:true,operation:'scene.transformTransaction',revision:snapshot.revision+1,
      data:{appliedCount:2},mutation:'committed'});
    expect(await runTx()).toEqual(tx);
    const id = 'cup_01';
    const update = (await client.revisions(world,{after:initial.cursor,limit:1})).data;
    expect(update).toMatchObject({status:'ok',revisions:[initial.cursor.revision+1],hasMore:false});
    const replay = (await cli('world','revisions','--after-revision',String(initial.cursor.revision),'--limit','1')).data;
    expect(replay).toEqual(update);
    const fresh = await client.snapshot(world);
    expect(fresh.revision).toBe(update.cursor.revision);
    expect(fresh.objects.find(object => object.id === id).transform.position).toEqual([3,2,7]);
    await expect(client.transformTransaction(world,[{id,transform:{position:[4,2,7]}},{id:'absent',transform:{position:[0,0,0]}}],
      {expectedRevision:fresh.revision})).rejects.toMatchObject({code:'OBJECT_NOT_FOUND',details:{mutation:'none',data:{value:{rolledBack:true}}}});
    expect((await client.revisions(world,{after:update.cursor})).data).toMatchObject({status:'ok',revisions:[],hasMore:false});
    await expect(other.revisions(world,{after:update.cursor})).rejects.toMatchObject({code:'SESSION_NOT_FOUND'});
    await expect(client.revisions(world,{limit:129})).rejects.toMatchObject({code:'INVALID_ARGUMENTS'});
    await client.execute('world.close',{},{world});
    await expect(client.revisions(world,{after:update.cursor})).rejects.toMatchObject({code:'SESSION_NOT_FOUND'});
  } finally {
    await Promise.allSettled([client?.close(),other?.close()]);
    await app?.close();
    await rm(root,{recursive:true,force:true});
  }
},45000);
