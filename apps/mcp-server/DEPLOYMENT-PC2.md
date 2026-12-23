# PC2 AgentDock deployment

Validated on 2026-11-04 on PC2 (`RANRAN4060`). MCP is merged into
`feat/ui-design-system-unify` at merge commit `a607445`.

- Source: `D:\a_programming_list\A-Python-Project\wk08\AgentScape`
- Application: `apps/mcp-server/main.mjs`; Studio starts independently.
- AgentDock dynamic server: `agentscape-world`, Streamable HTTP,
  `http://127.0.0.1:39015/mcp`, 24 tools after the v0.3 programmatic asset upgrade.
- Authorization header references the server's isolated environment variable
  `AGENTSCAPE_WORLD_AUTHORIZATION`, configured through `mcp_manage`.
- Windows task `AgentScape-World-MCP` starts a hidden supervisor at the current
  user's logon. It is running now; Node restarts after exit with a five-second delay.
  This is a user logon task, not a system service before logon.
- Supervisor and private runtime files live in
  `C:\Users\yuminghui\.agentdock\agentscape-world`.
  `start.ps1` loads an independent Windows-user-protected credential from
  `credential.clixml`. Do not publish these private files or credential values.
- Exported scenes live in the source checkout's ignored `.mcp-sessions` directory.
  Worlds are in memory and do not survive process restart.

v0.3 additionally stores published assets, source versions and explicitly saved worlds
under `D:\AgentScapeData\mcp-assets`. `world_restore` resolves server save IDs after
restart. Programmatic builds require Docker Desktop Linux and a provisioned
`sandbox.json`; unavailable isolation fails closed. See `PROGRAMMATIC-ASSETS.md`.

The official SDK unified HTTP handler serves both 2026-07-28 request envelopes
and legacy clients. The original legacy-only transport failed AgentDock discovery.
`tests/mcp/modern-protocol.test.js` covers discovery and tool listing without
a legacy handshake; existing HTTP tests cover the complete physics workflow.

Real AgentDock acceptance created a private world, observed four objects, opened
the cabinet, picked up the cup and placed it on the table. All three actions
returned `verified`; final verification passed six checks and reported empty hands.
Export returned four objects (9140 bytes), and the session was closed.
Full call evidence is saved privately in the runtime directory's `acceptance.json`.

Use `mcp_manage inspect/refresh` for connection health and `mcp_tool_search`,
`mcp_tool_inspect`, `mcp_tool_call` to discover and invoke tools.
To stop maintenance, stop the Windows task and its Node child; stopping only Node
causes the supervisor to restart it. Future Node installations may require updating
the explicit executable path in `start.ps1`.

## 2026-12-23 PC2 recovery and verification

The registered endpoint and authorization reference were correct, but the logon task had stopped: its supervisor named the old nvm Node executable, which no longer existed. The task reported Ready / last result 1, port 39015 refused connections, and AgentDock reported `MCP_TRANSPORT_REJECTED`.

Recovery deliberately preserved the original project checkout and private data:

- Backed up the private supervisor and task settings before editing. The supervisor now resolves the installed Node 24 executable (tested v24.24.0), with an fnm v24 discovery fallback and PATH fallback if the pinned binary is removed.
- The service runs from a separate detached worktree `AgentScape-mcp-runtime` at merge 6717b417. Its existing dependency, asset and session directories are junctions to the original checkout, so the service does not replace user files or silently create a new asset store. Offline project libraries were prepared.
- The existing user-logon task was started and verified Running. Its settings' implicit 72-hour execution limit was changed to PT0S because the supervisor is intended to stay up; the existing listener PID did not change during the settings update.
- The service still binds only `127.0.0.1:39015`; unauthenticated MCP returned HTTP 401. The existing credential and AgentDock authorization reference were retained. No credentials are in this repo.
- AgentDock discovered 56 real tools, status ready. The Dot used its actual dynamic MCP tool calls through the authenticated service and Studio Live Bridge into a separate Chromium canal world. It walked to the initially chosen near platform; a separate browser harness then injected a physical maintenance change. The Dot observed that the route was now invalid, chose the far platform, crossed the second gap and sampled the 75 mm key. Seven terminal jobs were verified across 31 scene calls. See [actual MCP trace](../../docs/evidence/canal-dot-live-mcp-2026-12-23.json). Browser session was explicitly disconnected/closed; afterward Studio sessions list was empty. No user world was edited.

The detached runtime version is the deployed service source (not necessarily the current development head). Future service upgrades should first build/validate a new detached revision and check existing active sessions before restarting; the supervisor and scheduler backups provide rollback without changing the original checkout. Do not expose the loopback listener or copy the protected credentials into project files.
