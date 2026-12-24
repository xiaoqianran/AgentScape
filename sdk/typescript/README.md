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
plugins last-installed-first, continues on cleanup errors, and never disposes
the host's meshes or materials. Core cannot undo arbitrary external effects:
supply a cleanup for each one you own. Install trusted local packages only;
this is not plugin discovery, process isolation, or a marketplace.

Optional npm packages:
- **agentscape3d-engine**: legacy full WorldRuntime, physics, assets and the explicit MCP integration
- **agentscape3d-studio**: standalone Studio and static website

See the [installation guide](https://github.com/xiaoqianran/AgentScape/blob/main/docs/sdk-packages.md) and [Core guide](https://github.com/xiaoqianran/AgentScape/blob/main/docs/semantic-core.md).

Beta 2 changes the default package entry: the former all-in-one runtime moves to agentscape3d-engine. Install with npm install agentscape3d three. Code executes with the permissions of the host JavaScript environment; Core does not impose or claim a security boundary.
