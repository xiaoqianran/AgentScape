# AgentScape Engine (optional)

Install with npm install agentscape3d-engine@beta three.

**agentscape3d-engine** contains the existing full WorldRuntime, physics engine, asset processing, Node integration, and explicit MCP server entry. None of these components is required by agentscape3d Core.

~~~js
import { AgentScape } from 'agentscape3d-engine';
const world = await AgentScape.open();
await world.addModel({ id: 'cup', asset: 'builtin://cup' });
world.close();
~~~

### React Three Fiber with Vite

Add the plugin to your existing Vite plugin list. It intercepts client imports of Canvas from `@react-three/fiber` in the selected source folders. The host supplies React, Fiber and Three.js.

~~~js
import {agentScapeFiber} from 'agentscape3d-engine/fiber-vite';
export default {plugins:[agentScapeFiber({projectRoots:['src']})]};
~~~

The plugin adds source hints for direct mesh, group and instancedMesh roots returned by named top-level JSX or TSX components. It skips roots with a user-defined onUpdate or spread attributes. Use `sourceHints:false` to disable the transform. A component name supplies a classification hint only.

After the first frame, use `listNativeScenes()` or subscribe to new roots with `subscribeNativeScenes(listener)`. Each Fiber candidate has a session-local ID and an `isActive()` check. Call `createSceneObserver(candidate).semantics()` to inspect current objects. Canvas unmount invalidates that observer. Explicit runtime sessions still require the host to call `close()` before unmounting.

Supported entrypoints: agentscape3d-engine (browser and Node), agentscape3d-engine/node (Node helpers), agentscape3d-engine/mcp (MCP server, opt in).

CLI: npx agentscape3d-engine starter my-world; npx agentscape3d-engine mcp. The web CLI forwards to the optional agentscape3d-studio package if installed.

The old AgentScape.attach({scene,camera,renderer}) and AgentScape.openProject() APIs remain in this package, including legacy execution policies for explicitly selected applications. The Core attach(scene) API is separate and imposes none of those policies.

The full engine bundle is deliberately larger. It reuses implementation sources from the monorepo without duplicating a second WorldRuntime. See docs/sdk-packages.md.

### Explicit portal links and embodied perception

Trusted native host or Code Project definitions can declare directed links:

```js
const portals = [
  { id: 'east', entry: [-4, 0, 0], exit: [4, 0, 0], entryRadius: 1.2 },
  { id: 'west', entry: [4, 0, 0], exit: [-4, 0, 0] }
];
// Pass portals to AgentScape.attach({ scene, camera, renderer, colliders, portals })
// or return portals from the trusted createProject() factory.
const links = handle.listPortals();
const perception = handle.observeAgents({ actorIds: ['agent_01'], maxResults: 16 });
const job = handle.interact({ action: 'portal', actor: 'agent_01', portalId: 'east' });
const completed = await handle.waitJob(job.id);
```

Portal actions require an idle empty-handed actor near the declared entry, clear
line of sight, a current navigable and physically clear destination, and support.
They are recorded in the same history as other Scene operations; they are not
walking. The Scene loop must continue to run for ordinary navigation jobs.

### Managed scene prefabs

```js
const { value: prefab } = await handle.prefab({
  operation: 'capture', name: 'Observation station', ids: ['observer', 'platform']
});
const instance = await handle.prefab({
  operation: 'instantiate', prefab, instanceId: 'expedition',
  expectedRevision: handle.getRevision(),
  transform: { position: [4, 0, 0], quaternion: [0, 0, 0, 1], scale: 1 }
});
```
Capture is read-only. Instantiate validates the complete plan and uses one
Runtime history transaction; failures roll back all members. Templates store
only portable asset references and local transforms, not live physics state.
Save the JSON independently and ensure the referenced assets are available in
the destination scene. Instances are independent copies, not linked templates.

### Fixed-tick keyframes

```js
await handle.keyframes({operation:'replace',tracks:[
  {id:'dusk',kind:'environment',interpolation:'smooth',keyframes:[
    {tick:0,value:{weather:'clear',daylight:1}},
    {tick:600,value:{weather:'fog',daylight:0.4}}
  ]}
]},{expectedRevision:handle.getRevision()});
await handle.keyframes({operation:'play'});
// Browser playback uses the existing scene simulation loop.
// For headless scenes explicitly advance simulation:
await handle.keyframes({operation:'step',steps:60});
const {value}=await handle.keyframes({operation:'status'});
```

Tracks use a fixed 60 Hz playhead and bounded keyframes. Environment and
nonphysical managed visual transforms are supported. Seek samples those
channels without rewinding physics. Physical actors, rigid bodies and
native/GLB animation-owned objects cannot be animated by transform tracks.
The timeline is part of the existing scene snapshot and history.

### Autonomous NPC policies

Configure a managed navigable actor (spawn it first), then let the existing
simulation clock drive its behavior. No model API or second animation loop is
required.

```js
await handle.npc({operation:'set',actorId:'agent_01',config:{
  goal:{kind:'patrol',waypoints:[[0,0,0],[3,0,0],[3,0,3]],dwellTicks:60},
  intervalTicks:30,speed:1.6
}});
const {value}=await handle.npc({operation:'status'});
// Headless only when explicit simulation advancement is desired:
await handle.npc({operation:'step',steps:120});
await handle.npc({operation:'remove',actorId:'agent_01'});
```

Goals: `patrol` (1–32 waypoints), `watch` (targetId), `follow`
(targetId, horizontal stand-off distance 1–10 m). Watch and follow use physical
line-of-sight queries with a bounded radius; only observed positions enter
short-term memory. A follow leg is planned from the last observed position;
memory expiry prevents new legs without fresh observations, not completion
of an already admitted route. The scheduler admits at most four decisions
per tick and eight concurrent autonomous navigation actions. Manual routes
take priority and cannot be cancelled by a stale NPC action. NPC policy edits
are undoable; saved actor records retain policy, cursor, cooldown, memory and
last outcome, but not active route promises or reservation handles. On restore,
the current leg is planned again. `step` advances the entire simulation,
including other actors and keyframes. It does not create an undo entry.

## Optional Runtime Host

With the separately installed Studio package, `agentscape start --worlds ./worlds` enables a single local host for dynamic worlds. Use `agentscape list`, `agentscape open <slug>`, or `agentscape run <entry> --worlds ./worlds` to register and open an explicit local source entry. The Node-only `agentscape3d-engine/runtime-host` export provides the shared Rolldown compiler and world catalogue routes. See [Runtime Host](https://github.com/xiaoqianran/AgentScape/blob/main/docs/architecture/runtime-host.md).
