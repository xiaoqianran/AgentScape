# AgentScape 3D Core

**agentscape3d** is a small, unrestricted semantic and action extension for host-owned Three.js scenes. It does not require Studio, a renderer, WorldRuntime, MCP, an AI provider, an approval workflow, a sandbox or a physics engine.

~~~js
import * as THREE from 'three';
import { attach } from 'agentscape3d';

const scene = new THREE.Scene();
const door = new THREE.Group();
scene.add(door);
const world = attach(scene);
world.register(door, {
  id: 'door', type: 'custom-door',
  read: () => ({ angle: door.rotation.y }),
  actions: { open: () => { door.rotation.y = -Math.PI / 2; } }
});
await world.invoke('door', 'open');
world.dispose(); // Does not dispose the scene or door
~~~

The same API works on objects imported through GLTFLoader or created in JavaScript. Use world.use(plugin) for optional extensions; there are no automatically installed plugins.

### Host object lifecycle

Core registration is explicit and independent of Three.js parenting:

| Host change | What to do |
|---|---|
| Add or remove an object | Register it once. Temporary removal sets `attached: false`; `list({attachedOnly:true})` omits it. Release the registration when the object is permanently gone. |
| Move, reparent or animate it | Keep using Three.js. A semantic `read` can sample the current object or its world position; Core does not run the mixer, render, or step physics. |
| Replace a visual mesh | Register a stable `Group` and swap its visual children. Keep actions on the group; resolve the current child when invoked rather than closing over the old mesh. |
| Replace the semantic root itself | Release the old registration, then register the new root with the same application ID and the appropriate callbacks. A stale release handle cannot unregister its successor. |
| Clone a model | Three.js clones visuals, not Core registrations. Register the clone separately; its UUID is the default ID. |
| Dispose Core | The host retains its scene, resources and animation loop. Core does not dispose geometries or materials. |

Physical bindings in Engine have a different lifetime. Removing a physical root,
changing collider geometry or changing scale can expire that binding; it is not
a transparent mesh replacement. See the [native integration guide](https://github.com/xiaoqianran/AgentScape/blob/main/docs/native-threejs-integration.md).

### Callback and lifecycle boundaries

- `inspect()` and `list()` run synchronous readers and availability callbacks. A malformed parent cycle is reported as detached with a diagnostic instead of hanging. A failing reader returns `state: null` with diagnostic `SEMANTIC_READ_FAILED`. A failing availability callback marks only that action unavailable with diagnostic `SEMANTIC_AVAILABILITY_FAILED`; other entities remain discoverable. Discovery omits entries invalidated during callbacks. Invocation still calls availability and rejects if it fails. Promise-valued snapshot callbacks are invalid.
- Invocation checks the current object and action registration before execution and after completion. Removing/replacing an entity or action, or disposing the world, invalidates the invocation and aborts its cooperative context signal. A late successful callback rejects with `SEMANTIC_ACTION_STALE` rather than emitting a successful action for a new object. An externally aborted signal likewise prevents success when the callback eventually completes. Completed invocations release their cancellation lease; concurrent actions are not serialized. Arbitrary host side effects cannot be rolled back; callbacks must obey the signal, including after awaits.
- `register()` returns a callable release lease with `isCurrent()` for that exact registration. For owned resources, a synchronous `onUnregister` callback on the definition runs once after removal and before public observers (even if a listener re-registers the same ID and mesh). Callback failures are isolated; the old lease cannot release or invoke its successor.
- Subscriptions deduplicate the same listener but each subscription has its own release handle. Reentrant registry notifications stop when the referenced registration is superseded; notifications are not a durable event log. Observer exceptions and rejected observer promises are isolated from the host; observers should handle/report their own errors.
- A plugin installer is synchronous; recognizable async functions are rejected before execution. A normal function returning a thenable can only be rejected after it has started; queued work or external effects cannot be generally revoked. Its cleanup scope closes when installation returns or fails, so late cleanup registration is rejected. Asynchronous services should expose their own `ready` promise from a synchronous installer. Pass `scope.signal` to async APIs and check it after each await before applying a result; Core aborts it before rollback or uninstall cleanup.


### Writing an optional plugin

An installer runs synchronously. It can be a function or an object with an
`install(world, options, scope)` method. Functions accepting only the original
two arguments still work. Give `scope.defer` each resource's release function
**as soon as you acquire it**, e.g. after subscribing or registering an action:

~~~js
const uninstall = world.use((runtime, id, scope) => {
  scope.defer(runtime.subscribe(({ type }) => console.log(type)));
  scope.defer(runtime.registerAction(id, 'close', () => { door.rotation.y = 0; }));
}, 'door');
uninstall(); // releases this plugin; other plugins and host objects remain
~~~

If installation throws, scoped handles are released in reverse order. On a
successful install the optional returned cleanup function (or `{ dispose() }`)
runs first on uninstall, followed by the scoped handles. Uninstall runs once,
attempts every cleanup, and surfaces errors to the caller. World disposal runs
plugins last-installed-first, continues on cleanup errors (available in the
`disposed` event's optional `errors` array, or via `world.dispose({report:true})` on its first call), and never disposes
the host's meshes or materials. Core cannot undo arbitrary external effects:
supply a cleanup for each one you own. Install trusted local packages only;
this is not plugin discovery, process isolation, or a marketplace.

### Declaring and discovering capabilities (contract v1)

A plugin may add a manifest alongside its existing synchronous install method:

~~~js
const display = {
  manifest: { id: 'example.display', version: '1.2.0', apiVersion: 1,
    requires: { core: '^1.0.0' }, provides: ['display.surface'] },
  install(world, options, scope) { /* register owned handles with scope.defer */ }
};
const off = world.use(display);
world.hasCapability('display.surface'); // true after install, not an async readiness guarantee
world.listCapabilities(); // [{ name: 'display.surface', pluginId: 'example.display' }]
off();
~~~

IDs and capability names are unique **per world**. Required capabilities go in
`requires.capabilities`; install their providers first and uninstall their
consumers first. Errors expose a stable string `code`, e.g. `PLUGIN_CAPABILITY_MISSING`.
For optional features query `hasCapability` and choose your
fallback. API versions, missing requirements and conflicts are diagnosed before
the installer runs. Contract v1 accepts only exact or caret stable x.y.z Core
requirements (not npm's full range syntax); `version` identifies the plugin's
own release. Manifests are optional for existing plugins. The registry declares
capabilities; it does not load code, return service instances, or replace a
plugin's own typed API or readiness checks.

From the source repository, run `npm --prefix sdk/typescript run verify:plugin`
to exercise a separately packed third-party fixture in an empty offline consumer.

Optional npm packages:
- **agentscape3d-engine**: legacy full WorldRuntime, physics, assets and the explicit MCP integration
- **agentscape3d-studio**: standalone Studio and static website

See the [installation guide](https://github.com/xiaoqianran/AgentScape/blob/main/docs/sdk-packages.md) and [Core guide](https://github.com/xiaoqianran/AgentScape/blob/main/docs/semantic-core.md).

Beta 2 changes the default package entry: the former all-in-one runtime moves to agentscape3d-engine. Install with npm install agentscape3d three. Code executes with the permissions of the host JavaScript environment; Core does not impose or claim a security boundary.

Local SDK builds retain hidden source maps. The npm archive excludes them; main/release CI keeps a separate `npm-source-maps-<SHA>` diagnostic artifact.
