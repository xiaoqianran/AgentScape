import { expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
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
    const id = snapshot.objects.find(object => object.id !== 'agent_01').id;
    await client.execute('object.remove',{id},{world});
    const update = (await client.revisions(world,{after:initial.cursor,limit:1})).data;
    expect(update).toMatchObject({status:'ok',revisions:[initial.cursor.revision+1],hasMore:false});
    const replay = (await cli('world','revisions','--after-revision',String(initial.cursor.revision),'--limit','1')).data;
    expect(replay).toEqual(update);
    const fresh = await client.snapshot(world);
    expect(fresh.revision).toBe(update.cursor.revision);
    expect(fresh.objects.some(object => object.id === id)).toBe(false);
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
