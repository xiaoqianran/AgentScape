# AgentScape Runtime (unpublished preview)

Run a world without a renderer, server or compiler. This uses the same world mutation,
history, snapshot, simulation clock and resource lifecycle as Engine. It is not a second engine.

Build and pack in the source checkout: `npm pack ./sdk/runtime`. Install the resulting
tarball in your application with Three.js r187. **This package is private; it is not on npm.**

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
matching dependency and select its factory:

| Feature | Install alongside the tarball | Pass to createHeadlessWorld |
| --- | --- | --- |
| Rapier rigid bodies | `@dimforge/rapier3d-compat@^0.21.0` | `physicsFactory: createRapierPhysics` from `agentscape3d-runtime/rapier` |
| Jolt rigid bodies | `jolt-physics@1.1.1` | `physicsFactory: createJoltPhysics` from `agentscape3d-runtime/jolt` |
| Recast navigation | `@recast-navigation/core@^0.44.0 @recast-navigation/generators@^0.44.0` | `navigationBackendFactory: createRecastNavigation` from `agentscape3d-runtime/recast` |

Import only the adapters you install. Physics backends are alternatives, not additive.
A successful world mutation is not evidence of physical contact or task completion.

**Ownership.** Each world owns spawned instances, its environment and provider instances.
Pass factories that create fresh resources, not an existing world’s solver. An
injected `assetModule` is borrowed, never closed. Default runtime assets are
in-memory and limited to the procedural built-ins; GLB files/decoders are not bundled.
For a custom asset catalog, inject the existing Engine-compatible asset module.
This package does not provide durable import, authoring, compilation, CLI, MCP,
remote sessions, GS, framework integrations or Studio. Engine remains the existing full installation.

## Extension snapshot preview

A headless world uses the same versioned JSON codec validation as Engine. This
preview exposes detached `snapshot()` and validated `restore()`, not the
Engine SceneHandle extensionState or project/archive persistence API.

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
