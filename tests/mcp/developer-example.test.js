import { expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../apps/mcp-server/main.mjs';
import { connect } from '../../sdk/engine/client.mjs';

const run = promisify(execFile);
const rootDir = fileURLToPath(new URL('../../', import.meta.url));

it('ships an up-to-date operation index generated from the actual protocol schema', async () => {
  await run(process.execPath, ['dev/generate-world-operation-reference.mjs', '--check'], { cwd: rootDir });
});

it('runs the documented remote example through an authenticated server and closes its own world', async () => {
  const root = await mkdtemp(join(tmpdir(), 'developer-example-'));
  const token = randomBytes(32).toString('hex');
  let server, client;
  try {
    server = await startServer({root, dataRoot:join(root,'data'), port:0, tokens:[{identity:'example-owner', token}]});
    const url = 'http://127.0.0.1:' + server.port + '/mcp';
    const { stdout } = await run(process.execPath, ['examples/remote-world/basic.mjs'], {
      cwd:rootDir, timeout:30000, env:{...process.env, AGENTSCAPE_MCP_TOKEN:token, AGENTSCAPE_MCP_URL:url}
    });
    const receipt = JSON.parse(stdout);
    expect(receipt).toMatchObject({world:expect.any(String),revision:expect.any(Number),transaction:'committed',notified:[receipt.revision]});
    client = await connect({url, token});
    expect((await client.execute('world.list')).data.sessions).toEqual([]);
  } finally {
    await client?.close();
    await server?.close();
    await rm(root,{recursive:true,force:true});
  }
}, 45000);
