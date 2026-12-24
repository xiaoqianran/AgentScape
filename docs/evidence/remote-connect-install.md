# Node remote client: install boundary

At base `a0efcae3`, remote callers need neither a local world nor rendering. The legacy `agentscape3d-engine/client` entry is Node-only but npm still installs the full engine. `sdk/connect` is an opt-in, private tarball for this one use case. No registry release, new protocol, local server, credentials store or browser SDK.

| Windows x64 / Node 24.24 | Full engine tarball | Remote-only tarball |
| --- | ---: | ---: |
| Direct dependencies (excluding peers) | 25 | 1 |
| Actually installed packages including the SDK | 89 | 14 |
| Installed node_modules, logical file bytes | 276,012,264 | ≈15,459,000 |
| Compressed tarball | 18,935,218 bytes | ≈15,000 bytes |

Measured with two separate empty consumers outside the checkout, cached registry data, `npm install <tarball> --offline --ignore-scripts --no-audit --no-fund`; no repository node_modules junctions for consumers. Totals follow the installed tree (including peers, platform-selected packages, shims and hidden lock); not registry download totals, cold install latency or runtime memory. The comparison used the existing built v1.0.1 engine artifact from the pre-merge worktree (engine source matches the base), not a projection of its manifest.

## What stays where

- Node remote SDK and remote CLI: the actual client, declaration and operation/CLI dispatch files are staged byte-for-byte from the engine. Only `@modelcontextprotocol/client` (plus its normal transitive dependencies) is a production dependency. The installed CLI has its own name, so it can coexist with the full CLI.
- Local engine/CLI/MCP: no change. `apps/mcp-server/main.mjs` and `HeadlessWorldHost.js` still construct a real headless glTF loader; it uses `sharp` to decode images. `CodeExecutor.js` imports `SandboxBundle.js`; it and `apps/shared/node/WorldCompiler.js` use `rolldown`. Removing those packages from the existing full engine without providing equivalent server adapters is not safe. They are absent from the standalone remote caller, not removed from the server.
- Browser/Studio: this pilot exports a **Node** implementation, with no browser fallback; it is not a new rendering/runtime import. Hosted identity, permissions, persistence, revisions and verification still run on the existing MCP server.

## Repeat

Install the checkout's normal dev dependencies, then run `npm --prefix sdk/connect run verify`. To use only the local npm cache, set `npm_config_offline=true` first. The verifier installs a fresh tarball outside the checkout; compares the installed client/types/command implementation to their canonical source; then uses the **installed** SDK to create a real world and the installed CLI to inspect an actor. A second authenticated owner cannot inspect the first owner's world, and a navigation mutation without a required revision fails. The verifier removes its temporary consumer and world data on exit.
