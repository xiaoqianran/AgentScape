# AgentScape Runtime (unpublished preview)

Run a world without a renderer, server or compiler. This uses the same world mutation,
history, snapshot, simulation clock and resource lifecycle as Engine. It is not a second engine.

Build and pack in the source checkout: `npm pack ./sdk/runtime`. Install the resulting
tarball in your application. Neither Three.js nor a DOM is required. **This package is private; it is not on npm.**

```js
import { createHeadlessWorld } from 'agentscape3d-runtime';

const world = createHeadlessWorld();
try {
  await world.init(); // Blank floor + built-in objects, no network, DOM or GPU.
  await world.mutate('add cup', () => world.commands.spawn('cup', {
    id: 'cup-1', position: [0, 2, 0]
  }));
  world.simulation.step(); // Host advances time; no implicit loop.
  console.log(world.snapshot().objects, world.physics.profile());
} finally {
  world.dispose();
}
```

The default transform backend tracks poses. It does **not** solve gravity, contacts
or collisions. Navigation is disabled and valid route requests return
`NAVIGATION_PROVIDER_REQUIRED`. To enable either feature, explicitly install the
corresponding **local provider tarball**, then select its factory. Pack each
required provider in the same checkout, for example:
`npm pack ./sdk/providers/rapier`. Install the Runtime and provider tarballs
together with npm. These are unpublished previews: both ends currently pin the
exact compatible preview version. No broad compatibility range is implied.

| Feature | Provider package | Pass to createHeadlessWorld |
| --- | --- | --- |
| Rapier rigid bodies | `agentscape3d-physics-rapier` | `physicsFactory: createRapierPhysics` |
| Jolt rigid bodies | `agentscape3d-physics-jolt` | `physicsFactory: createJoltPhysics` |
| Recast navigation | `agentscape3d-navigation-recast` | `navigationBackendFactory: createRecastNavigation` |

Import the factory from its provider package. Each adapter declares its own native
libraries as direct dependencies. The default installation gets none of them. The scene host reads physical asset manifests and stores data poses. Studio and native mesh views retain their Three.js host.
The old private preview subpaths `agentscape3d-runtime/rapier`, `/jolt`, and
`/recast` forward to the *same* installed factories: applications upgrading from
the vendor-only preview must add the matching provider tarball. The public full
Engine package and its default Rapier/Recast behavior are unchanged.

Rapier accepts triangle mesh colliders; Jolt's current adapter supports boxes,
cylinders, capsules and convex hulls, not trimeshes. A backend profile reports
actual capabilities and execution modes, not interchangeable physical outcomes.
The Recast package owns its tile worker; the default Runtime neither installs
nor starts it. Use `world.navigation.findPath()` to obtain an actual reachability
result. A declared navigation capability is not proof that a path exists.

The objects exposed by `world.physics.profile()` and `world.navigation.profile()` are
diagnostics, not installable providers. Pass a factory returning a fresh Runtime
adapter, not a profile-only mock. JavaScript callers receive
`RUNTIME_PROVIDER_INVALID` with missing method names when a factory returns an
incomplete adapter: at world creation for physics, at environment setup for
navigation. A callable `dispose()` on a rejected adapter is invoked once. This
checks the required entry points, not the behavior of advertised capabilities.

Import only the adapters you install. Physics backends are alternatives, not additive.
A successful world mutation is not evidence of physical contact or task completion.

**Scheduling.** Await each `world.mutate()` before reading the next committed
world state or advancing the simulation from the host. A rejected mutation can
restore its scene without rolling back simulation ticks already advanced during
the callback. Concurrent mutations are rejected; reads during an awaited
callback can observe its uncommitted pose. Queue mutations, observations and
clock steps with `getWorldScheduler(world)` if all participants need committed observations:

```js
import { getWorldScheduler } from 'agentscape3d-runtime';
const lane = getWorldScheduler(world); // one lane per initialized world
const { revision } = await lane.observe();
await lane.mutate('place cup', () => world.commands.spawn('cup', {id:'cup'}),
  {expectedRevision:revision});
await lane.step();
const current = await lane.observe(); // { revision, tick, snapshot }
```

Only callers using the same lane share its ordering. The host must control
the clock; raw native changes and external effects are outside the guarantee.
Never await another turn on this lane inside a callback. An optional `signal`
cancels waiting turns immediately; running edits cooperate and settle before
the next turn. Network loss is not proof of rollback. See the
[owner scheduling contract](https://github.com/xiaoqianran/AgentScape/blob/main/docs/architecture/headless-owner-scheduling.md).


**Ownership.** Each world owns spawned instances, its environment and provider instances.
Pass factories that create fresh resources, not an existing world’s solver. An
injected `assetModule` is borrowed, never closed. Default runtime assets are
in-memory and limited to the procedural built-ins; GLB files/decoders are not bundled.
For a custom asset catalog, inject the existing Engine-compatible asset module.
The root entry does not provide authoring, compilation, CLI, MCP,
remote sessions, GS, framework integrations or Studio. Engine remains the existing full installation.

## Optional streamed world storage

`agentscape3d-runtime/storage` uses Engine's same content-addressed `.asworld`
format, storage backend and transaction path, without installing Engine.
It accepts the default `blank-world` environment and procedural builtin assets;
other environments or external GLB assets require Engine and fail explicitly.
A custom durable store implements the existing `WorldBlockBackend.read/write`
contract; `WorldDirectory` supports browser OPFS and `MemoryWorldBlocks` is
bounded volatile storage. No database, Node imports or external providers
are installed by this entry.

- Archive readers accept non-empty byte chunks of at most 1 MiB. Await writes
  (or wait for stream drain) before handing the writer to the next block.
- Restore defaults to `active: 'saved'` with a 256-active-entity budget.
  An archive can contain more. Restore it with
  `{ active: 'bounded', maxActiveEntities: 64 }` to load up to 64 active
  entities and keep the rest dormant, or deliberately raise the budget.
- The world header (including extension JSON) is one content block, at most
  1 MiB before framing. Store larger application data separately; extension
  state should reference it rather than embed it.
- `{ linked: true }` writes only a reference to an existing CAS root. It
  is not a portable copy unless the receiving store already has every block.

```js
import { WorldStorage, MemoryWorldBlocks, exportWorld, importWorld, createWorldLock } from 'agentscape3d-runtime/storage';

const storage = new WorldStorage(new MemoryWorldBlocks());
const root = await exportWorld(world, storage, writer); // backpressured binary writer
const lock = createWorldLock(root, packageLockBytes);   // actual npm lock contents
// Fresh initialized world and reopened durable backend:
await importWorld(freshWorld, reopenedStorage, archiveChunks, {
  delivery: { lock, packageLock: packageLockBytes }
});
```

The optional lock binds exact npm lockfile bytes and the world CAS root, not
a digital signature or proof of what code is executing. Keep the actual pinned
npm lockfile and any mutable local package sources separately. As before,
trusted codecs and compatible physics must be provided by the host. A world
archive is not an exact native physics checkpoint; default `snapshot()` and
`restore()` are detached JSON snapshots, not archive export/import.

## Extension snapshot preview

A headless world uses the same versioned JSON codec validation as Engine. This
root entry exposes detached `snapshot()` and validated `restore()`, not
the Engine SceneHandle `extensionState` API. For portable archive persistence,
use the optional `agentscape3d-runtime/storage` entry above.

```js
const world = createHeadlessWorld({
  extensionCodecs: [{
    id:'demo.caption', version:1,
    parse(value) {
      if (typeof value?.text !== 'string') throw new Error('Caption text is required');
      return { text:value.text };
    }
  }]
});
try {
  await world.init();
  const draft = world.snapshot();
  draft.extensions = {
    ...draft.extensions,
    'demo.caption': { version:1, required:false, state:{ text:'North' } }
  };
  await world.restore(draft);
  console.log(world.snapshot().extensions['demo.caption'].state);
} finally { world.dispose(); }
```

Only locally installed, trusted codecs are executable. A codec may declare migrations
from older versions. A host without a matching codec retains optional extension JSON
as opaque data, not active functionality; unsupported required extensions reject
restore before changing world state. The host controls whether a snapshot is imported.
This is a canonical scene snapshot, not an exact live solver checkpoint.

## Optional spatial candidate index

For repeated center-distance queries in one captured snapshot, pass
`centerIndexFactory(centers)` when creating the world. It receives frozen,
detached XYZ tuples and returns a synchronous `(origin, paddedRadius) => indices`
function, or `null` to use the built-in index. Returned indices refer to that
snapshot only; include **every** possible match. Extra candidates or duplicates
are fine: Runtime performs exact radius, rounding and exclusion tests. Return
`null` from a query to scan the snapshot. Invalid indices fail explicitly.
Use a pure in-memory adapter, not a network service or a resource needing disposal.

`world.spatial.captureCenterQuery()` after initialization captures a fresh pose.
A previous snapshot remains unchanged even if the host directly moves a Three.js
object. Bounds returned from a capture are detached records, so local edits do not
change subsequent queries. `indexed:false` always runs the reference scan. This hook does not alter
physics collision, raycasts, AABB overlap, or world mutation semantics.
