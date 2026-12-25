# AgentScape Scene MCP (local preview)

Use this Node package when an agent needs an authenticated, private **headless scene**, not Studio or source-code execution. It starts the same loopback HTTP server, session manager, woodland template and versioned world operations as the full Engine. It is not an MCP client or a proxy. The existing Engine and its full server are unchanged.

From a checkout with `npm ci`, run `npm pack ./sdk/mcp-server`. Install the resulting tarball into your Node 22.12+ project. The package is private and not on npm.

```js
import { startSceneServer } from 'agentscape3d-mcp-server';
const server = await startSceneServer({
  port: 0, root: './sessions', dataRoot: './assets',
  tokens: [{ identity: 'local', token: process.env.MY_SCENE_TOKEN }]
});
// Connect an MCP client to http://127.0.0.1:<server.port>/mcp using its token.
// When done:
await server.close();
```

The installed `agentscape-scene-server` CLI accepts `AGENTSCAPE_MCP_TOKENS` (a JSON array like the above; 32+ character tokens), optional `AGENTSCAPE_MCP_PORT`, `AGENTSCAPE_MCP_ROOT`, `AGENTSCAPE_MCP_DATA_ROOT`. Do not commit credentials. This profile fixes code execution to disabled and advertises scene rather than full authoring tools. Running trusted scripts or deploying Docker is **not** part of this package.

- Built-in scenes use Rapier and Recast, not the transform-only lightweight Runtime. Three is a peer.
- Use `scene.save` followed by `scene_import` for portable scene restore. The scene profile does not advertise `world.save`/save-ID restore. Stock assets need no compiler when the imported template matches this host exactly; other inline resources still need the asset compiler.
- To compile a recipe or import a model, also pack and install `sdk/asset-compiler`. Without it compilation returns `ASSET_COMPILER_REQUIRED` and leaves the scene unchanged.
- Textured GLBs additionally require a compatible `sharp` installation; the ordinary woodland cabinet is not textured. Advanced optional rendering features retain their own upstream requirements. This is not a browser renderer.
- Full offline authoring, publishing and external workers stay in `agentscape3d-engine/mcp`. A scene-only distribution does not ship code workers, the Studio website, full model gallery, or a second operation protocol.

Verification (from checkout): `npm --prefix sdk/mcp-server run verify` packs and installs all three Node products outside the repo, checks the *installed* dependency tree, starts the actual installed server executable, and exercises owner-scoped scene creation, missing/present compiler, GLB processing and TypeScript project compilation.
