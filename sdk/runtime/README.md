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
