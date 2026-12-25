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

This is a separate Engine-created world. The packaged Life UI opens the bundled district; it **does not** read this sample's bundle or dynamically discover externally authored Life content. Building a custom player and publishing custom Life districts is not covered here. The lightweight `agentscape3d@1.2.0` Core is separately installable for semantic actions on host-owned Three.js scenes; neither example needs to install it or a preview SDK.

## Optional, local residents

A separately started local MCP server is an explicit opt-in: use `startServer` from `agentscape3d-engine/mcp` with `studioOrigins: ["http://127.0.0.1:4173"]` and a securely configured owner token. Keep owner authentication server-side. The ordinary local Life UI accepts the short-lived pairing code from owner-only `studio_pair_create`. The owner issues a separate grant for each eligible resident using `studio_actor_grant`; the resident receives only its token for `/actor-mcp`, not the owner token. Its tools are `scene_perception`, `scene_interact` (navigate or navigate_route only), `scene_job` and `scene_cancel` for its own jobs. Pairing does not admit player impersonation, cross-role job access, carry, workshop publication, or arbitrary code. Disconnect/reopen requires fresh pairing and grants; credentials do not go in the browser's save. See the [Life app guide](../../apps/life/README.md) and [MCP authorization guide](../../docs/architecture/actor-scoped-mcp.md) for the operator contract.

Serving Life does not start an MCP server, resident processes, the private workshop host, or an authoritative persistent multiplayer service. Do not publish an owner-enabled host to the internet as a player endpoint.
