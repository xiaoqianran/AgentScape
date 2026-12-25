# Life SDK quickstart

Use Node.js 22.12 or newer. Players only open a browser; the developer/admin runs the server. No AgentScape source checkout, AI service, Studio editor, or paid Sandbox is required for the paths below.

## Play the packaged district

In a new directory:

```sh
npm init -y
npm install --save-exact agentscape3d-studio@1.2.0
npx agentscape3d-studio web --port 4173
```

Open [Life](http://127.0.0.1:4173/apps/life/) directly. Walk to the café, make and deliver the coffee, claim the wage, then buy and place the lamp. Use **保存并下次继续** and reload to check the same order and wallet. The table/lamp actions use the game engine; no editor/Studio visit is involved. The CLI serves the packaged website (including Life), not a persistent game backend. Saves live in browser storage for the same origin and profile. Don't rely on it for shared or cross-device saves. The host defaults to loopback.

## Author a separate district from the Engine SDK

In the same directory, add the Engine and Three.js peer, then save [district.mjs](https://raw.githubusercontent.com/xiaoqianran/AgentScape/main/examples/life-sdk/district.mjs) next to `package.json`:

```sh
npm install --save-exact agentscape3d-engine@1.2.0 three@0.187.0
node district.mjs create
node district.mjs reopen
```

Edit the object list to author a district on the built-in `life-district` environment. The sample uses public Engine exports only: it places a resident and a real desk, steps a bounded physical navigation job, checks its verified outcome and writes a portable bundle. A second Node process checks the restored position and physical desk. Choose a new path if the bundle already exists: `node district.mjs create alternate.bundle.json`. The sample will not overwrite an old bundle.

This is still separate from the bundled Life game. To serve your custom authored district in a browser, copy [index.html](./index.html) and [player.js](./player.js) alongside your district.mjs, then (from your separate npm project):

```sh
npm install --save-dev --save-exact vite@8.3.8
npx agentscape3d-engine assets public
node district.mjs create public/life-district.bundle.json
npx vite build
npx vite preview --host 127.0.0.1
```

If you already created the bundle, copy it to public/life-district.bundle.json instead of creating it again. Open the preview URL printed by Vite. This small sample loads that real author-created bundle into one Engine scene, uses verified physical navigation and saves the portable scene bundle in browser storage. Click Walk home, Save district, then reload: the resident and desk are restored. The save key is scoped by browser origin, deployment path, and the authored bundle's content digest. A different authored bundle starts a new save; invalid stored data fails visibly instead of silently replacing it. Serve the resulting dist directory as static files for players (HTTPS or loopback); players need neither npm nor a source checkout.

This sample is a separate custom player for the supplied resident and desk IDs and destination coordinates. It is not a general custom Life content importer, doesn't install wages, shop or resident MCP, and doesn't share saves between devices. The packaged Life game continues to open its own built-in district. The lightweight `agentscape3d@1.2.0` Core is separately installable for semantic actions on host-owned Three.js scenes; neither example needs to install it or a preview SDK.
## Optional, local residents

A separately started local MCP server is an explicit opt-in: use `startServer` from `agentscape3d-engine/mcp` with `studioOrigins: ["http://127.0.0.1:4173"]` and a securely configured owner token. Keep owner authentication server-side. The ordinary local Life UI accepts the short-lived pairing code from owner-only `studio_pair_create`. The owner issues a separate grant for each eligible resident using `studio_actor_grant`; the resident receives only its token for `/actor-mcp`, not the owner token. Its tools are `scene_perception`, `scene_interact` (navigate or navigate_route only), `scene_job` and `scene_cancel` for its own jobs. Pairing does not admit player impersonation, cross-role job access, carry, workshop publication, or arbitrary code. Disconnect/reopen requires fresh pairing and grants; credentials do not go in the browser's save. See the [Life app guide](../../apps/life/README.md) and [MCP authorization guide](../../docs/architecture/actor-scoped-mcp.md) for the operator contract.

Serving Life does not start an MCP server, resident processes, the private workshop host, or an authoritative persistent multiplayer service. Do not publish an owner-enabled host to the internet as a player endpoint.
