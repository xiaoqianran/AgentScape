# Developer API and runnable examples

AgentScape extends a host-owned Three.js scene; it doesn't require replacing Three.js. Choose the narrowest layer that solves your task.

| Goal | Use | Entry |
|---|---|---|
| Semantics and custom object actions | Core | `agentscape3d` — `attach(scene)` |
| Physical/native object bindings, spatial queries and embodied actions | Engine | `agentscape3d-engine` — `await attach(scene, options)` |
| Managed scene and full runtime | Engine | `AgentScape.open(options)` |
| Visual authoring | Studio | `agentscape3d-studio` |
| Remote authorized control | Node client, CLI or Python client | `agentscape3d-engine/client`, `agentscape`, Python `WorldClient` |
| Agent tool discovery | MCP | `agentscape3d-engine/mcp` |

## First verified interaction (no clone or AI key)

Use Node 22.12+ and a WebGL2 browser:

```sh
npx agentscape3d-engine starter my-world
cd my-world
npm install
npm run dev
```

Open the printed URL, click **Pick up cup** and wait for **Verified**. A submitted job alone does not mean the cup moved. Use the installed CLI version that includes this walkthrough; older starters may only display the objects.

For an existing browser project, run `npx agentscape3d-engine assets public` to install the two bundled GLBs (no network fetch on startup). Use your bundler's static directory. For a non-root deployment, pass the public base directory, with a trailing slash: `AgentScape.open({ canvas, assetBaseUrl:'/my-world/' })`. The starter already passes Vite's configured base. Existing assets with different contents are never overwritten.

## Local APIs

- [Core declarations](../sdk/typescript/src/core.d.ts): register, unregister, inspect, list, actions, subscriptions, plugin lifecycle, dispose. [Runnable Core example](../examples/semantic-core/basic.mjs).
- [Engine declarations](../sdk/engine/src/index.d.ts): native scene handles, bindings, physics, spatial/navigation helpers, managed scene functions and lifecycle. [Native integration guide](native-threejs-integration.md) and [native browser example](../examples/native-scene/index.html).
- [Managed piano keys](capabilities/scene-piano-keys.md): mount a native grand piano, discover through Scene or paired owner MCP, and verify key travel headlessly.
- [Resident capability scopes](architecture/operation-capability-contract.md#trusted-native-semantic-devices): mount a native desk lamp with `mountSceneLampSwitch` or motion-only piano with `mountScenePianoKeys`, and optionally grant the assigned resident bounded device actions.
- [Physics](modules/physics.md), [Navigation](modules/navigation.md) and [Spatial](modules/spatial.md) describe the actual engine contracts, rather than a separate remote world.
- Host-created Three.js resources remain host-owned; disposing a semantic binding is not the same as disposing geometry, materials or the renderer.

Both Core and the native Engine handle expose `getObject(idOrObject)` for identity-preserving lookup. The Engine keeps its existing `get(id)` alias and returns `null` for missing/expired identities. `unregister` on the Engine detaches only borrowed bindings and returns `false` if already absent; managed actors still use their own remove action. Core registration returns an unregister function; native Engine registration returns a handle with `.remove()`. A single-argument Engine `attach(scene)` returns synchronous Core; pass the second options argument to activate the async native Engine. Both expose `.dispose()`; legacy `AgentScape.attach(options)` returns a session with `.close()`.

Local frame-by-frame updates stay in-process. Not all native objects or custom callbacks are remotely managed. Do not use the wire protocol for every animation frame.

### Reliability and larger worlds

- Native bindings reconcile physical roots at operation/frame boundaries. A removed mesh cannot remain a live ghost collider; supported fixed pose edits synchronize, while unsupported scale/complex changes detach with a diagnostic and require explicit rebind. Use `onDiagnostic` to observe host mutation or collision callback errors. During an active action, unsafe host mutation fails closed rather than falsely verifying the action.
- Native spatial queries default to explicit native bindings. Use `{scope:'managed'}` or `{scope:'all'}` when intentionally querying managed or combined root objects. Non-finite coordinates are omitted. InstancedMesh roots are still one semantic object; per-instance physics/identity is not automatic.
- For many queries against the same sampled state, the optional [Extras point snapshot](../sdk/extras/README.md) captures host-provided root positions and returns their original Object3D references. Refresh explicitly after movement or membership changes. The Extras package is separate from the three published npm packages; the source checkout and compiled Code Project library can use it. See [measured results](evidence/point-snapshot-2026-12-24.md).
- Ordinary `save()` is portable authoring, not a deterministic simulation checkpoint. Inspect `saveBudget()` first and choose a chunked world archive for a larger asset set. For supported simple managed bodies, [`saveCheckpoint()` and `AgentScape.open({checkpoint})`](capabilities/managed-checkpoint.md) add solver motion and the fixed simulation clock without changing existing save semantics.
- `level` is a minimum capability requirement, not a physics switch. Use `addModel(input,{renderOnly:true})` for supported visual-only asset variants; unsupported inputs fail rather than silently attaching physics.

## Remote APIs

- [Generated operation index](modules/world-operation-reference.md) lists every canonical operation, required envelope fields and top-level parameters. `node dev/generate-world-operation-reference.mjs --json` yields the exact source schemas.
- [Physics and navigation control](capabilities/remote-physics-navigation.md): typed physics observations, real route preview/diagnosis and revision-checked navigation jobs for authorized worlds.
- [Protocol semantics](architecture/world-operation-protocol.md) explains authorization, request IDs, errors, transactions and verification.
- [Python SDK](../sdk/python/README.md#control-a-world-from-python): the same discovered v1 operation catalog, typed receipts, snapshot, transaction and `watch_revisions()` streaming helpers. Its existing generation CLI is distinct from the Node world-control CLI.
- [Node client types](../sdk/engine/client.d.mts), [CLI guide](../sdk/engine/README.md#remote-cli-and-node-client) and [recovery contract](architecture/world-reconnection.md).
- [Real-time revision streams](architecture/world-revision-streams.md): the Node client `watchRevisions()` and CLI `world watch` receive live revision invalidations. This is a bounded resume stream for headless managed edits, not a physics/rendering feed.
- The live server catalog (`client.operations()` / `agentscape connect`) is authoritative for the currently authenticated identity. A generic operation may be absent from a restricted profile.

For new world creation, retain an explicit request ID when you may lose the response. The live catalog advertises optional request-ID support, preserving older clients. To retry a transform safely, persist the exact result of `client.prepareUpdate()` and submit that envelope; do not rebuild a write from newer state. `client.waitTask()` (and the CLI/Python equivalents) waits within a bounded deadline; local cancellation stops waiting, not the remote action. Local services may opt into an idle TTL. Use `agentscape-python` for Python's generation CLI when both command-line tools are installed.

### Try the source checkout

1. Install locked dependencies (`npm ci`). Build the engine with `node dev/build-sdk.mjs --engine`.
2. Configure a local owner token as specified in the Engine CLI guide. Start `npm run mcp:serve` in one terminal.
3. Set `AGENTSCAPE_MCP_TOKEN` in a second terminal, then run `node examples/remote-world/basic.mjs`. It creates a fresh private headless world, adds two managed objects, commits one pose transaction, checks exact replay and the revision notification, reads both updated positions, then closes the new world.
4. `node sdk/engine/cli.mjs --help` shows available shorthand commands; use `op <operation> --stdin` with a JSON object for the remaining advertised operations.

The example uses the source checkout client. In an installed package import `connect` from `agentscape3d-engine/client`. New main-branch capabilities may not exist in the last published npm version; don't infer published status from the source version.

For performance planning, see [10,000 mixed roots and real RTX 4060 rendering evidence](evidence/mixed-world-2026-12-24.md). The current benchmark differentiates independent GLB decode, body simulation, visible rendering, combined work, and a pixel-identical static instancing control (not an automatic runtime optimization).

For general development, use [documentation navigation](README.md), [package boundaries](sdk-packages.md), and [all runnable examples](../examples/README.md).
