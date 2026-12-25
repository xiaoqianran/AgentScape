# AgentScape Connect (private install pilot)

Use this when a Node process only controls an **existing** AgentScape MCP endpoint. It installs the MCP client but no local engine, Three.js, physics, asset compiler or MCP server. It uses the same engine client, types, remote command implementation and WorldOperationProtocol v1 as `agentscape3d-engine/client`. Authorization, revision checks, persistence and task verification stay on the server. A successful submission is not proof of a verified result.

From a source checkout with Node >=22.12:

```sh
npm pack ./sdk/connect
# In another project, install that tarball (not the monorepo, not an npm registry release).
npm install /path/to/agentscape3d-connect-0.0.0-local.tgz
```

With `AGENTSCAPE_MCP_URL` and `AGENTSCAPE_MCP_TOKEN` set in your environment:

```sh
npx --no-install agentscape-connect world list
npx --no-install agentscape-connect --help
```

```js
import { connect } from 'agentscape3d-connect';
const client = await connect({ url: process.env.AGENTSCAPE_MCP_URL, token: process.env.AGENTSCAPE_MCP_TOKEN });
try { console.log(await client.execute('world.list')); }
finally { await client.close(); }
```

For values starting with a minus sign, use the equals form (for example, `object move cup_01 --to=-2,1,3`).
The move/update shortcuts first read the current revision; re-running a shortcut is **not** an exact retry.
For reliable replay, persist the SDK `prepareUpdate` envelope and submit it via `execute`,
or provide the exact JSON parameters, request ID, and original expected revision to
`agentscape-connect op object.patchTransform --stdin --world <uuid> --request-id <uuid> --expected-revision <n>`.
Do not recompute the envelope after an ambiguous failure.

For local `mcp`, `starter`, asset compilation, simulation hosting or Studio, keep the existing engine install. This package is Node-only and deliberately private; no public package or change to the existing engine's install is implied.
