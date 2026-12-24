// The full engine remains the canonical source of the client, types and remote CLI.
import { copyFile, mkdir, readFile } from 'node:fs/promises';

const here = new URL('./', import.meta.url);
const engine = new URL('../engine/', here);
const manifest = async base => JSON.parse(await readFile(new URL('package.json', base), 'utf8'));
const [full, slim] = await Promise.all([manifest(engine), manifest(here)]);
if (full.dependencies['@modelcontextprotocol/client'] !== slim.dependencies['@modelcontextprotocol/client'])
  throw new Error('Engine and connect must package the same MCP client version.');
await mkdir(new URL('dist/', here), { recursive: true });
for (const file of ['client.mjs', 'client.d.mts', 'remote.mjs'])
  await copyFile(new URL(file, engine), new URL('dist/' + file, here));
await copyFile(new URL('LICENSE', engine), new URL('LICENSE', here));
