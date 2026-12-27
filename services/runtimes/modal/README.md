# Modal Runtime

Use `createModalRuntime({python,app,volume,targets})` from `index.mjs`.
CloudDesk reads MODAL_HOST_PYTHON, AGENTSCAPE_MODAL_APP, AGENTSCAPE_MODAL_VOLUME
and optional AGENTSCAPE_MODAL_TARGETS. The last setting is a host-owned JSON
allowlist. Replace these example values with trusted deployed services.

```json
{"math.sum":{"mode":"function","app":"example-math","fn":"sum_values"},"preview":{"mode":"app","url":"https://example--preview.modal.run/"}}
```

Only register services safe for the authorized author. Functions receive one
JSON value. Apps receive an HTTPS JSON POST without redirects or credentials.
Each target allows one outstanding call per runtime, 64 KiB input, 256 KiB
reply and a 150 s host deadline. Timeout does not prove cloud cancellation.
Set resource limits on deployed services. No implicit retry or deployment.
Screen and JEV adapters retain their authenticated and audio protocols.

CloudDesk author tool `home_compute` accepts these examples.

```json
{"target":"math.sum","input":{"values":[1,2]}}
{"target":"preview","mode":"app","input":{"id":42}}
{"target":"project","input":{"files":{"main.py":"print(1)"},"run":["main.py"]}}
{"target":"desktop","input":{"profile":"windows-desktop","op":{"action":"frame"}}}
```

Auto selects by target. Explicit mode mismatches fail. Without a catalog,
only project and desktop are available. Legacy computer tools remain valid.
Call home_computer_close before switching profiles. Browser and Studio
use disposable guests without the resident Volume.
The host passes trusted identity separately to `execute(owner,{target,input,mode})`,
`inspect(owner)` and `close(owner)`. Host project input uses {project,run,export}.
Inspect and close apply to private sessions.

## Private Sandbox

**Only for running an agent's own Node/Python programs.** Opening a room, displaying known HTML and clicking or typing into the existing desk do not provision a computer. Keep using the [screen provider](./index.mjs) for those operations. Do not run guest code in the [trusted browser Function](./app.py).

## Host API

No package changes to Core, Engine, Studio or the browser. In a **trusted Node server**, construct one provider, using an absolute path to a dedicated Python with `modal==1.7.1` and an existing operator-owned Modal App. Credentials stay with that Python host. No App/Volume/Secret is created by name. A valid call to `runProject` **allocates a paid CPU Sandbox**; merely importing or constructing the provider does not.

```js
import {modalComputerProvider} from './services/runtimes/modal/index.mjs';
const computer = modalComputerProvider({python: configuredPython, app: configuredModalApp});

// Verify world membership and computer permission server-side. Do not copy owner
// from the agent's JSON. Do not register this entrypoint as an open web endpoint.
const owner = {world: session.worldId, actor: session.actorId, session: session.id};
const result = await computer.runProject(owner, {
  project: {version: 1, files: {'main.mjs':
    "import {writeFileSync} from 'node:fs'; writeFileSync('answer.txt','42');"}},
  run: ['main.mjs'],
  export: ['answer.txt']
});
// {exitCodes:[0], project:{version:1,files:{'answer.txt':'42'}}}
```

Each call starts fresh and terminates before returning. Entry points execute in sequence **inside the same private guest**; stop on first nonzero exit, return its code and `project:null`. Stdout/stderr are discarded; write results or diagnostics to named text files. For interactive trusted Python hosts, `with SandboxProvider.modal(existing_app).open(Principal(world,actor,session)) as w:` offers `write_text`, `read_text`, `run`, `checkpoint`, and `restore` on one live guest. Never hand this object to an untrusted plugin or accept the cloud ID as authority.

## What persists?

Only the **explicitly exported UTF-8 files**. Save `result.project` to your existing authenticated world/actor project store, then supply it on another authorized call. Export source files as well if you want to rerun the entrypoint. This provider neither uploads the project nor changes public/private visibility. Project JSON contains no provider session IDs, machine handles, tokens or browser state. File contents remain untrusted: never auto-publish them, inject their HTML in the host origin, or treat their text as host instructions. The runtime can produce files, but frameworks, installed packages and background processes are not persisted. This is not an atomic filesystem or RAM/desktop snapshot. There is no interactive HTTP tunnel, video or browser access to the guest.

## Limits and trust boundary

- Fresh Linux guest, 1 CPU hard limit, 512 MiB hard limit, 120 s lifetime, 45 s idle, no GPU, ports, host mounts, explicit secrets or OIDC token. Do not substitute the screen Function image.
- Node entrypoint always blocks network. Python host may explicitly configure up to eight exact TLS domains via `SandboxProvider.modal(app, domains=("docs.example.org",))`; no wildcard or model-selected routes. Giving a domain network access enables data transfer to that domain.
- Up to 8 runs at 10 s each, 32 operations per Python workspace, 8 imported/exported flat filenames, 64 KiB per UTF-8 file, 4 MiB JSON message cap. This is not a disk quota for files created inside the guest. A background process may change files between exports.
- Two live requests per **singleton provider process**, at most one per world/actor/session. Not an account-wide rate limit: authenticate before admission and apply per-user spend/rate limits at a shared gateway before enabling multiple replicas.
- No automatic retries. Unknown creation/termination keeps the local slot unavailable. Check the Modal dashboard and terminate only the affected Sandbox, then reinitialize the provider. Store authorized project artifacts outside the guest, never a raw Sandbox ID in the client. A hard TTL limits an orphan but is not proof of deletion.

## Why not just Modal Functions?

Use a normal Function for your **trusted fixed service**. For **one stateless untrusted computation**, [Restricted Functions](https://modal.com/docs/guide/restricted-access) may be simpler: restrict Modal control-plane access, disable pickle, use single-use containers, block egress and cap runtime. For multiple commands sharing files/processes over a session, use [Sandbox lifecycle](https://modal.com/docs/guide/sandbox-lifecycle) and [filesystem](https://modal.com/docs/guide/sandbox-files). Modal offers [native snapshots](https://modal.com/docs/guide/sandbox-snapshots), [network/tunnels](https://modal.com/docs/guide/sandbox-networking) and [host reconnect via from_id](https://modal.com/docs/sdk/py/latest/Sandbox); these are **not** exposed here.

## Verification

Offline (run in this directory):

```sh
uv run --offline --no-project --with modal==1.7.1 python -B -m unittest -v
TEST_PYTHON="$(uv python find)" node --test index.test.mjs
```

Offline checks include an injected fake cloud, the real Python SDK configuration/signatures, actual local fixed CPU fixtures, and a real Node→Python bridge rejection before Modal import. They do **not** demonstrate live Modal isolation, cloud filesystem latency or billing.

**Only after separate cloud approval:** set `MODAL_HOST_PYTHON` and `AGENTSCAPE_MODAL_APP` for an existing dedicated App; independently note its baseline active sandboxes. Run `node smoke-live.mjs --live`. This creates **two sequential CPU-only Sandboxes**, checks Node→Python→file export and restoration into a fresh guest, waits for both terminations, and never deploys the App. Runtime ceiling: 240 CPU-seconds and 120 GiB-seconds of sandbox memory plus any first image build/control-plane overhead (not a dollar quote). Confirm both resources ended independently in Modal, not just that the client exited.

## On-demand interactive lease (trusted host, opt-in)

Use `modalSessionProvider` from `session.mjs` for a sequence of small commands. Each singleton host starts at most two active guests, and permits only one writer per world/actor (a new session cannot take over a still-open lease). Use the authenticated owner from your existing session, never a user-provided owner or a sandbox ID.

```js
import {modalSessionProvider} from './services/runtimes/modal/index.mjs';
const computer=modalSessionProvider({python:configuredPython,app:configuredModalApp});
const result=await computer.runProject(owner,{project,run:['main.mjs'],export:['main.mjs','answer.txt']});
// Save result.project in the trusted private project store before the next call.
await computer.close(owner); // immediately releases the guest; no need to wait for idle
```

Subsequent calls from the same owner reuse the guest and see its previous files. After five minutes without a pending request, the host closes the pipe and waits for the guest to terminate. A 60-second economy mode can be configured by setting `idleMs:60000` at the trusted host. Never keep an idle instance alive just to display an old frame. Cloud backstops are 360 seconds of idle and a 900-second hard lifetime; the request/operation/file limits above still apply. Requests reserve only 0.125 CPU and 128 MiB, with burst hard caps of 1 CPU and 512 MiB. An ambiguous exit retains the slot until operator reconciliation. This is a single-host limit, not an account-wide quota. Without a configured Volume, project persistence is explicit selected-file checkpoint and restore. The host must durably store that checkpoint. The dedicated Volume mode is described below. Dependency installation, file trees, arbitrary terminal commands and live preview tunnels are not part of this first lease slice.

Use a normal Function for existing trusted screens/model services. Restricted Functions can handle single isolated stateless executions; Modal's Sandbox rate is the non-preemptible Function rate (3× the ordinary Function list price), with active-resource billing, so compare total work rather than assuming a 3× bill. [Official pricing comparison](https://modal.com/products/sandboxes). No separate fee assumption is made for an App descriptor.

Offline: also run `node --test session.test.mjs`. Live bounded CPU smoke (only when explicitly approved): `python smoke-session-live.py --live` in the existing authenticated Modal SDK environment. It makes one ephemeral App, two sequential guests, checks same-guest reuse and fresh-guest project restoration, then terminates them. Independently check the printed App/Sandbox IDs and active resources afterward.

PC2 live smoke (2026-12-25): Modal SDK 1.7.1, first creation call 27.609 s, subsequent creation call 0.375 s (not end-to-end readiness). Node created a file; Python changed it in the same guest; a fresh guest restored the exported value. Both Sandbox statuses were independently re-read as TERMINATED, the ephemeral App was stopped, and scoped/account container lists were empty. No GPU, Volume or persistent deployment. Actual metered charges were not retrieved. Offline 12 Python and 8 Node checks passed; one Linux-only test skipped on the Windows host.

## Production storage route: ordinary Sandbox + dedicated Volume v2

Provision a dedicated, operator-owned **v2** Volume once (`modal volume create --version=2 <dedicated-volume>`) and a dedicated Modal App. Never point this at model weights, shared application secrets or a mixed-use volume. The formal private-computer configuration is:

```js
import {modalSessionProvider} from './services/runtimes/modal/index.mjs';
const provider=modalSessionProvider({python:configuredPython,app:configuredModalApp,volume:configuredPrivateVolume});
```

The trusted host supplies canonical world/account, actor and ephemeral session identity. A stable SHA-256 of world+actor selects a directory under `/residents/`; session is deliberately excluded from the storage key. Modal creates the mounted subdirectory when first used. The guest sees only its own mount at `/workspace`, not the Volume root. A deterministic Sandbox name prevents two simultaneously running writers for the same resident within the dedicated App. Reopening after confirmed termination mounts the existing directory. Programs may create nested or binary files; the bounded text import/export API remains unchanged, and a previously saved entrypoint can be run with an empty imports map. The bridge calls `sync /workspace` before returning each command result on Volume v2. The same guest can continue to work; stopping it releases compute without deleting files.

A failed command can still mutate the private filesystem; this is not transaction rollback or an automatic snapshot of RAM, installed system packages, or background processes. An unsuccessful sync never produces a successful receipt. Uncertain creation/termination must be reconciled before reuse. Keep one trusted App/provider configuration and one canonical owner namespace; this is not a workspace-wide distributed quota. A guest's Volume is not a capped disk: production admission needs a spend/storage policy; the initial bounded pilot has no hard per-directory byte quota. No Internet, secrets, public port or unrestricted host shell is exposed.

For MCP integration (explicit per-role opt-in), compose the existing actor extension hook with `createHomeComputerTools` from `apps/agent-host/HomeComputerTools.mjs`. It adds `home_computer_run`, `home_computer_close` and, for a desktop-capable provider, `home_computer_desktop` for approved live roles; the host's authenticated account is included in the world namespace, and the session UUID is bound to the exact grant. Neither Modal App nor Volume, nor owner/actor identifiers, are tool inputs. Revocation prevents new commands and private result delivery; an already-running command cannot be rolled back. The existing static HTML and public display paths never expose the private Modal session.

```js
let registerComputer;
const host=await startServer({/* existing trusted options */,
  registerActorExtensions:(server,role)=>registerComputer?.(server,role)});
registerComputer=createHomeComputerTools({provider,roles:host.actorBindings,
  allow:role=>approvedRoleHandles.has(role)});
```

PC2 live acceptance on 2026-12-25 (SDK 1.7.1): `smoke-volume-live.py --live` ran the actual Node session bridge against a unique temporary App and Volume v2. Alice retained nested HTML, binary bytes and stored Python after closing, reopened without source upload, and incremented a persistent counter 1→2→3→4. Bob used the same filenames in a separate live guest, counter=10, and could not access Alice's files via the mount or parent path. Trusted host independently read six payloads with matching hashes and enumerated only expected fixture directories. First call 9.472 s, same guest 2.613 s, new guest restore 10.506 s (PC2 end-to-end, not isolated startup timing). Retained guest calls 1.734–2.201 s include persistence/readback. App stopped, scoped and account container lists empty, temporary test Volume deleted and verified absent; model-store untouched. Local 15 Python + 9 Node checks passed, one Linux-specific test skipped, and 14 actor/MCP/collaboration checks passed. No GPU or deployed production service.

That earlier test did not exercise any desktop. See the Studio integration below.

## Private computer in the residential Studio workbench

Use the existing trusted `apps/agent-host/home-studio.mjs` launcher (same two loopback origins, actor and account owner as your actor host). Set these host-only environment variables before launching: `MODAL_HOST_PYTHON` (absolute path to the SDK interpreter), `AGENTSCAPE_MODAL_APP` (existing dedicated App), `AGENTSCAPE_MODAL_VOLUME` (existing dedicated v2 Volume), and `AGENTSCAPE_HOME_ACCOUNT` (same stable authenticated local account namespace; **not a token**). If the App is unset, the private-computer controls are hidden and no cloud call is made. Provision separately; see above.

1. **Studio → Agent → 打开居民工作台 → 居民私人电脑**. Select a profile and press 连接. Linux without a desktop is the default: enter Python in the private form, run, and see the exit code and bounded stdout. It presents no terminal or shell to the user; Node/Python project execution remains available to authorized MCP actors.
2. **Linux 桌面**: Xvfb/XFCE + Mousepad. **Windows 桌面 (Beta)**: native Windows Server 2025 + Notepad, date-pinned image. Both open the resident's `desk.txt` in a real application. Click the image to send a guest pixel click, enter text, save, or refresh. The private display is a 960×540 on-demand PNG. Native Windows coordinates are scaled from 1920×1080. This is not a live video stream, a general RDP client, or a public VNC port. The 3D room TV remains a published-content viewer, **not** a private-desktop mirror.
3. Save in the guest application, then **断开并释放**. Linux desktop documents live at `/workspace`, Windows documents at `C:\\workspace`, each in its own resident subdirectory. Do not rely on unsaved windows, RAM, OS installs, or shutdown to save a document. No snapshot/Windows machine identity is shared. Do not return an input-delivery receipt as proof that work persisted. Idle session expiry is five minutes, with additional remote limits. A stale click never allocates a new guest; reconnect explicitly. Closing a busy guest or switching profiles never forcibly steals another active writer. Cross-process live human takeover is not implemented.
4. The optional actor tool takes the same desktop profiles and a frame/click/key/text operation. The authenticated scope is checked before dispatch and again before delivery. Only a private top-level workbench has its browser binding. Visitors and public TVs have neither input nor capture access. No second world renderer, guest credentials, public listeners, GPU, or paid model are required.

Reference: [official Linux desktop](https://modal.com/docs/examples/computer_use_linux_desktop), [Windows Sandbox limitations](https://modal.com/docs/guide/sandbox-windows). Linux reserves 512 MiB for desktop with bounded bursting; Windows reserves 2048 MiB, CPU only, with no memory burst. The first Linux GUI launch may build its image. For an explicit, isolated live acceptance case, `smoke-studio-desktop.mjs --live <profile>` requires an operator-provided temporary App and same-named v2 Volume, Chrome, and built Studio/home roots. Synthetic files and resources must be verified and released by the operator. No public deployment is implied.

**PC2 acceptance, 2026-12-25, Modal SDK 1.7.1.** Built Studio launcher → real private workbench → Linux Python returned `2`; Mousepad and Windows Notepad each received a click, distinct marker and save through that same UI. SHA-256 of saved files: Linux desktop `687ab691f9b692031271d518b9b9a0d365530a9d2fed2299aaff12bf2d084e5f`, Windows desktop `a0af008f028cdaccc039ee517d9cbff5ab80f7dc395ef08c27b488a1dbaca3c1`. Trusted host sampled the original Volume bytes after termination; a fresh guest per profile independently read back the matching bytes. Each desktop produced different before/after 960×540 PNGs; no screenshot alone was used as a persistence assertion. The real visitor room and Studio shell both lacked the private binding. Separately, real in-memory MCP protocol tests checked scope and revoked desktop result delivery (not an LLM driving a cloud guest). Profile changes close the prior lease rather than promising seamless live takeover. This is a local branch integration, not an always-on deployment.
