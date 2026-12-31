# AgentScape Engine (optional)

### Running without Three.js

Use `agentscape3d-engine/headless` to start the same world kernel without importing the browser, WebGL, DOM, or Three.js. The legacy root (`AgentScape.open/attach`) still exposes visual/native APIs. This subpath changes module loading, **not** the install size of the full engine package.

```js
import {createHeadlessWorld} from 'agentscape3d-engine/headless';
import {createRapierPhysics} from 'agentscape3d-engine/headless/rapier';
import {createRecastNavigation} from 'agentscape3d-engine/headless/recast';
const world=createHeadlessWorld({physicsFactory:createRapierPhysics,navigationBackendFactory:createRecastNavigation});
try {
  await world.init();
  await world.commands.spawn('cup',{id:'cup',position:[0,2,0]});
  for(let n=0;n<120;n++) world.simulation.step();
} finally {world.dispose();}
```

Physics and navigation are opt-in; without a solver the runtime tracks transforms only. Visual-only meshes, GPU picking, sounds, and image effects require a rendering or audio host. The standalone `agentscape3d-runtime` tarball is the lightweight development distribution.

Install with npm install agentscape3d-engine three.

**agentscape3d-engine** contains the existing full WorldRuntime, physics engine, asset processing, Node integration, and explicit MCP server entry. None of these components is required by agentscape3d Core.

~~~js
import { AgentScape } from 'agentscape3d-engine';
const world = await AgentScape.open();
await world.addModel({ id: 'cup', asset: 'builtin://cup' });
world.close();
~~~

Browser hosts: `npx agentscape3d-engine assets public` installs the built-in robot and cabinet visuals in your static directory. For a subpath such as `/demo/`, pass `assetBaseUrl:'/demo/'` to `AgentScape.open`. The [starter walkthrough](https://github.com/xiaoqianran/AgentScape/blob/main/docs/developer-api.md) handles both automatically.

### World save formats and physics continuation

Studio exports portable projects as ZIP `.scape` by default. The SDK can call
`const bytes = (await scene.saveArchive()).value` and
`AgentScape.open({bundle:bytes})` to reopen it. The ZIP contains `world.json`
and raw `assets/<sha256>.glb` files, deduplicated by digest; imported assets
retain their identities and definitions. Existing `scene.save()` keeps its
version-1 JSON return value for transports and callers that require it, and
`convertScenePackageToArchive(json)` converts a verified legacy bundle offline.
For bounded-memory output use `await scene.saveArchiveTo(writer, {signal})`
with an asynchronous `write(Uint8Array)`; the caller closes or aborts the
writer. Studio uses an OPFS-backed download when available.
The streaming world archive remains separate for larger worlds. Pass
`{baseRoot}` to `scene.exportWorld(storage, writer, options)` to transmit
only blocks not reachable from an already installed base world. A receiver
requires the verified base blocks. `storage.resourceRange(ref, {start,
endExclusive})` yields just the requested bytes from verified blocks.
Exact embedded image bytes across unrelated GLBs share CAS chunks even if
their offsets differ. For optional geometry-only compression use
`compressAssetGLB({bytes})`; it returns an equivalent Meshopt derivative
only when it is smaller, without quantization or texture transcode.

The normal portable project save is not a complete physics checkpoint. Use scene.saveBudget() for count-only export preflight, scene.saveCheckpoint() and AgentScape.open({checkpoint}) for supported simple managed dynamics, or scene.addModel(input, {renderOnly:true}) for explicitly visual-only assets. See [managed asset and world persistence boundaries](https://github.com/xiaoqianran/AgentScape/blob/main/docs/capabilities/managed-checkpoint.md).

### React Three Fiber with Vite

Add the plugin to your existing Vite plugin list. It intercepts client imports of Canvas from `@react-three/fiber` in the selected source folders. The host supplies React, Fiber and Three.js.

~~~js
import {agentScapeFiber} from 'agentscape3d-engine/fiber-vite';
export default {plugins:[agentScapeFiber({projectRoots:['src']})]};
~~~

The plugin adds source hints for direct mesh, group and instancedMesh roots returned by named top-level JSX or TSX components. It skips roots with a user-defined onUpdate or spread attributes. Use `sourceHints:false` to disable the transform. A component name supplies a classification hint only.

After the first frame, use `listNativeScenes()` or subscribe to new roots with `subscribeNativeScenes(listener)`. Each Fiber candidate has a session-local ID and an `isActive()` check. Call `createSceneObserver(candidate).semantics()` to inspect current objects. Canvas unmount invalidates that observer. Explicit runtime sessions still require the host to call `close()` before unmounting.

Supported entrypoints: agentscape3d-engine (browser and Node), agentscape3d-engine/node (Node helpers), agentscape3d-engine/mcp (MCP server, opt in).

CLI: `npx agentscape3d-engine starter my-world`, then `cd my-world`, `npm install` and `npm run dev`. Open the printed URL and click **Pick up cup**; the status changes to **Verified** only when the runtime confirms the pickup. For MCP, use `npx agentscape3d-engine mcp`. The web CLI forwards to the optional agentscape3d-studio package if installed.

For versioned, optional application state, pass host-owned `extensionCodecs` and use
`scene.extensionState.get/set`. See the [save/reopen walkthrough](https://github.com/xiaoqianran/AgentScape/tree/main/examples/extension-state)
for migration, unavailable codecs, and the existing bundle lock.

The old AgentScape.attach({scene,camera,renderer}) and AgentScape.openProject() APIs remain in this package, including legacy execution policies for explicitly selected applications. The Core attach(scene) API is separate and imposes none of those policies.

The full engine bundle is deliberately larger. It reuses implementation sources from the monorepo without duplicating a second WorldRuntime. See docs/sdk-packages.md.

### Explicit portal links and embodied perception

Trusted native host or Code Project definitions can declare directed links:

```

Relative `projectRoots` are resolved against Vite's configured application root; absolute paths are preserved.js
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
const { value: report, revision } = await handle.prefab({
  operation: 'preflight', prefab, instanceId: 'expedition',
  transform: { position: [4, 0, 0], quaternion: [0, 0, 0, 1], scale: 1 }
});
if (!report.canInstantiate) throw new Error(JSON.stringify(report.diagnostics));
const instance = await handle.prefab({
  operation: 'instantiate', prefab, instanceId: 'expedition',
  expectedRevision: revision,
  transform: { position: [4, 0, 0], quaternion: [0, 0, 0, 1], scale: 1 }
});
```
Capture is read-only. Instantiate validates the complete plan and uses one
Runtime history transaction; failures roll back all members. Templates store
portable asset references and local transforms. Capture emits v1 when there are
no purposes and v2 when a member declares a purpose (`need`, `recipe`, exact
`version`); both versions remain readable. The template does not carry live
physics state, recipe implementations or permissions. Save the JSON separately,
make its assets available in the destination scene, and let that host supply any
recipes and grants. Instances are independent copies, not linked templates.

An authored managed model may declare up to eight local `interactionPoints`
(`id`, `position`, normalized `forward`). A v3 prefab preserves these points;
scene project/snapshot v2 records them at their local coordinates. Inspection
resolves each world point from the live solver transform. For articulation,
these authored stances replace guessed poses, but path, range/visibility,
action sweep and verification are still checked. Points do not grant authority.

Preflight uses the same admission/ID/transform plan as instantiate, with no
resource attachment, simulation, history or revision writes. It reports one
bounded row per member and exact missing dependencies. Missing purpose recipes
are advisory: a physical asset can be placed without enabling resident use.
Trusted local hosts may supply `AgentScape.open({ hasPurposeRecipe })` using their
actual reviewed recipe catalog, with the signature
`({ recipe, version }) => boolean`. Without that lookup, recipe status is
`unchecked`. This is never a permission grant or proof of a reachable pose,
an executable action, collision clearance or verified completion. Prepare any
missing assets using the existing import/attachment path; instantiate always
revalidates the plan against the current scene.

### Optional trusted heater binding

`mountSceneHeater(scene,{id,watts,nodeId?})` is a local host adapter to the
existing thermal node, not an actor grant or a new solver. It preserves that
node's base heat and controls only its additional switched load. A stale
same-ID replacement rejects old bindings. Compose it with the optional
`agentscape3d-extras/power` bus and existing passive display; the host drives
fixed-step accounting and explicitly quiesces the bus before saving the scene.
Reopen creates fresh grants/bindings. Pass the heater's `isRetired()` to the
bus to release the exact old lease after node removal or verified disposal;
inactive/dormant nodes are not retired. Dispose bus loads before the heater/scene.
See the [independent powered-loads author example](../../examples/powered-loads/README.md).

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

## 使用已有 Three.js 对象

从 Engine 调用单参数 attach(scene) 仍同步返回轻量语义 Core。
传第二个参数时异步创建完整 Engine，默认由宿主驱动帧循环。
原有 attachNativeScene(options) 仍返回 session，使用 session.scene.frame(time)。

```js
import { attach } from 'agentscape3d-engine';

const world = await attach(scene, { camera, renderer, walkableMesh: floor });
world.physics.add(parcel, { id: 'parcel', body: 'dynamic', mass: 1,
  carryable: true, manipulable: true });
world.register(desk, { id: 'desk', physics: { body: 'fixed' },
  surfaces: [{ id: 'top', localPosition: [0, .4, 0], size: [1.1, 1.1] }] });
renderer.setAnimationLoop(time => {
  world.update(time);
  renderer.render(scene, camera);
});
await world.addModel({ id: 'worker', asset: 'builtin://agent', position: [0,0,0] });
const worker = world.actor('worker');
const pickup = await worker.pickup(parcel);
if (pickup.result?.verification?.status === 'verified') {
  console.log(await worker.place(desk, 'top'));
}
```

floor、parcel、desk 应预先加入场景。示例桌面尺寸和支撑面位置需按模型调整。
两个绑定方法择一使用，默认以 mesh-bounds 推导碰撞体，解除绑定调用返回值的 remove()。
角色须已存在，navigateTo 接受 THREE.Vector3 或三元素坐标。动作等待期间保持帧循环运行。
宿主退出时停止自己的循环并调用 world.dispose()。不要同时开启 autoStart 和手动更新。

### Optional physics bridge

```js
import { attach } from 'agentscape3d';
import { physics } from 'agentscape3d-engine/physics';
const world = attach(scene);
const plugin = physics({ camera, renderer, walkableMesh: floor });
const uninstall = world.use(plugin);
const engine = await plugin.ready;
// Drive engine.update(time) from the host loop.
// Stop updating and finish pending mutations before uninstall().
```
The bridge loads the full native engine lazily, not a standalone solver.
Engine bindings reuse existing core IDs and publish missing semantic entries.
Remove bindings via their handles. Pre-existing core entries survive removal.
Each plugin instance is single-use. Dispose the core or uninstall the plugin
when the engine is idle; the host retains its original scene and renderer.

### 原生角色和可交互世界

将下面代码放在已有 Three.js 应用的异步初始化函数内。宿主已添加地面、包裹和桌子，
角色出生点在地面上，包裹在角色附近。loader 为宿主的 GLTFLoader。
桌面示例采用中心为原点、高 0.8、宽深 1.1 的桌子。按真实模型调整尺寸。
角色模型使用脚底原点和 Y 轴向上。需要纠正朝向或缩放时，先包一层 Group。

```js
import { attach } from 'agentscape3d-engine';

const engine = await attach(scene, {
  camera, renderer, walkableMesh: floor,
  hostProjectId: 'workshop', hostRevision: 'v1'
});
renderer.setAnimationLoop(time => {
  engine.update(time);
  renderer.render(scene, camera);
});

engine.physics.add(parcel, {
  id: 'parcel', type: 'dynamic', mass: 1,
  tags: ['cargo'], carryable: true, manipulable: true
});
engine.register(desk, {
  id: 'desk', physics: { body: 'fixed' },
  surfaces: [{ id: 'top', localPosition: [0,.4,0], size: [1.1,1.1] }]
});
const gltf = await engine.assetIO.load(loader, '/worker.glb');
const worker = await engine.agents.add(gltf.scene, {
  id: 'worker', animations: gltf.animations, position: [0,0,0]
});
if (gltf.animations.some(clip => clip.name === 'Idle')) worker.play('Idle');
console.log(worker.observe(), worker.tools());
const cargo = engine.nearest(worker.object, { tag: 'cargo' });
if (!cargo) throw Error('NO_CARGO');
for (const action of [() => worker.pickup(cargo), () => worker.place(desk, 'top')]) {
  const job = await action();
  if (job.status !== 'succeeded' || job.result?.verification?.status !== 'verified') {
    throw Object.assign(Error('UNVERIFIED_ACTION'), { job });
  }
}
// Later, after all work has settled:
// renderer.setAnimationLoop(null);
// engine.dispose();
```

- 每帧只选一种驱动方式。update(time) 接收绝对毫秒，advance(dt) 接收秒增量。
  autoStart 默认关闭。动作等待期间保持循环运行。cancel() 请求取消当前 SDK 任务。
- place 的目标是支撑对象，物品来自当前持有关系。navigateTo(object,{distance})
  使用对象原点与角色之间的水平偏移点，实际寻路由引擎负责，不保证自动找到可达交互点。
  raycast(from,to) 的两个参数均为世界坐标端点。
- 角色沿用内置控制器尺寸。动画根位移会被物理姿态覆盖。已挂载模型保留父级及最后姿态，
  自动挂载的角色在移除时脱离场景。宿主负责释放模型资源。避免非均匀缩放父级。
- 通过 engine.register 或 physics.add 绑定一次。使用返回的 remove() 解绑定。
  physics.remove 同样解除整个绑定，不删除宿主网格。动态物体的 teleport 在下次同步反映到网格。
  onCollision 在帧末报告新接触对，短于一帧的接触可能丢失。环境接触的 other 可以为 null。
  A failing collision listener does not stop other listeners or simulation; use the optional
  `onDiagnostic` attachment callback to collect errors (otherwise console.warn).
- Native physics roots must remain rigid, with unit world scale. Moving an ordinary fixed root
  while idle updates its collider and invalidates navigation only when its pose changes.
  Rotating a fixed support surface or moving a fixed articulated root is not automatically
  supported. Remove its binding, adjust the mesh, and explicitly bind again.
  For continuous host motion use a kinematic binding; walkableMesh/staticMeshes are frozen
  environment inputs and must remain static until the scene is reattached.
  Removing a physics root from the host tree or changing it to unsupported scale expires the
  binding at the next query/frame boundary; the host still owns its mesh and must rebind it.
  Invalid changes during active mutations quarantine the session rather than continue with stale evidence.
- Automatic mesh-bounds freezes the admitted subtree geometry, including child topology,
  local transforms and position attributes. Changing it expires the collider on the next
  operation/frame. Before that boundary, call `world.physics.rebuild(object)` while idle
  and not holding the object to re-admit its current geometry; the old handle/listeners
  expire and motion resets. Failed re-admission leaves the mesh host-owned and unbound.
  Raw buffer edits must set `needsUpdate=true` or explicitly rebuild; no vertex arrays
  are rescanned per frame. Declared colliders are authored separately and need explicit rebind.
  Move borrowed objects only within the host-owned scene (not into `world.native.root`).
  If ownership changes the collider expires; the host must move its object back itself.
- Snapshot, overlay and verification calls synchronize pending native binding changes first.
  `world-valid` checks the managed world, not a comprehensive proof of all host geometry.
  Never call step/update/advance recursively from collision listeners: schedule host
  work after the outer frame instead.
- `find`, `within` and `nearest` default to borrowed native roots (`register` or
  `native.bindComponent`), not every mesh or instance. `scope:'managed'` selects
  runtime roots (including actor visuals); `scope:'all'` additionally includes
  engine-mounted native components (`native.addComponent`), not just managed assets.
  Mount parents must already belong to the attached host scene. Native registrations
  use the same runtime ID and optional `tags`. Detached, non-finite and borrowed roots
  moved into the engine-owned subtree are excluded from queries. Non-physical borrowed
  roots can be reattached without re-registering; physical bindings follow the above
  expiration/rebuild contract. Queries measure origin distances, not collider intersection.
- Custom actor visuals outside the attached host or inside its engine-owned subtree
  are excluded from lookup and pause pose/animation writeback; the runtime proxy remains
  available to simulate and is shown with its original visibility. Move the visual back
  to the host to resume. `play` rejects while detached. The host owns the borrowed
  visual and must move it out of the engine-owned subtree before disposal.
- tools() 返回本地命令名称。execute(name,args) 仅分派已定义命令。远程调用方需要自行鉴权及限制参数。
  actions.define 仅影响当前角色句柄。assetIO.generate(provider,prompt,{loader,signal})
  接受返回 GLTF、Object3D 或 URL 的宿主函数。生成结果不会自动加入场景。
- 保存使用 await engine.saveOverlay(storage)，恢复使用 await engine.restoreOverlay(storage, root)。
  storage 为已有 WorldStorage 实例。保留相同项目标识和版本，先重建宿主资源和绑定。
  原始 GLB、回调、动画进度和自定义外观不随 Overlay 保存。恢复替换角色实体时需重新获取句柄。
  snapshot() 仍用于原有运行时快照。

### 后续验收

在仓库根目录准备好锁文件对应依赖和项目库后，执行
`node dev/verify-native-sdk.mjs`。脚本会运行相关 Vitest 套件、TypeScript 检查、
引擎构建和 dist 导入，重新生成 sdk/engine/dist。附加 `--scale` 可测一万个无渲染 Group
的注册和查询耗时。另需浏览器实测真实 GLB、动画、带碰撞的移动、卸载重装、存档恢复及 GPU 帧耗时。

## Remote CLI and Node client

Start the existing MCP service with an authorized owner token (JSON array:
`[{"identity":"owner","token":"<private token of 32+ characters>"}]`) in
`AGENTSCAPE_MCP_TOKENS` (`npm run mcp:serve` in a checkout, or `agentscape mcp`
with a built engine). The service listens on loopback. In a second shell set
`AGENTSCAPE_MCP_TOKEN` from your own credential store. The client defaults to
`http://127.0.0.1:39015/mcp`, supports `--url` or `AGENTSCAPE_MCP_URL`, and
requires HTTPS outside loopback. It does not write credentials or connection state.

Use `agentscape3d-engine mcp --help` without credentials to inspect startup options.
For an isolated local instance, run:

```powershell
agentscape3d-engine mcp --port 0 --root ./sessions --data-root ./assets
```

Set `AGENTSCAPE_MCP_URL` in your client shell to the printed bound URL. Port 0
selects a free port; omit it for the existing default 39015. The session and
persistent data directories default to `.mcp-sessions` and `.mcp-assets`.
`--data-root` overrides `AGENTSCAPE_MCP_DATA_ROOT` when both are set.
Use the unambiguous `agentscape3d-engine` executable if the Python CLI is also installed.

```powershell
agentscape doctor
$env:AGENTSCAPE_WORLD = (agentscape world create | ConvertFrom-Json).data.worldSessionId
agentscape object create cup --name demo --position 4,1,4 --json
agentscape object update demo --position 5,1,4
agentscape query --limit 20
agentscape simulate step --steps 4
agentscape inspect demo
agentscape scene save
$saved = (agentscape world save | ConvertFrom-Json).data.saveId
$restored = (agentscape world restore $saved | ConvertFrom-Json).data.worldSessionId
agentscape inspect demo --world $restored
agentscape world close --world $restored
agentscape object delete demo
agentscape world close
```

In a checkout, use `node sdk/engine/cli.mjs` in place of `agentscape`.
`world open` is an alias for `world create` (a fresh private headless world).
`--world UUID` overrides `AGENTSCAPE_WORLD`; `world list` and `world restore`
always operate without an existing world ID. Restoring opens a **new** world;
it does not change the environment variable. `world attach` reports the
existing live Studio connection using the legacy tool; it does not start Studio.
`world save` requires persistent dependencies to be built-ins or published
assets. An unpublished recipe such as `object create box` is not silently
published. Use `scene save` for an export or resolve the dependency explicitly.

- `connect` and `tools` read the actual endpoint's capabilities. `doctor`
  checks runtime, authentication, protocol and optionally an owned world.
  `call <tool> --stdin` accepts a JSON object according to the displayed tool
  schema, and still works with legacy MCP servers. `op <operation> --stdin`
  accepts parameters for any discovered V1 operation. The typed commands use
  V1 when advertised; they do not invent a fallback for missing permissions.
- `scene interact --stdin` accepts a Scene interaction object such as
  `{"action":"open","actor":"agent_01","target":"cabinet_01"}`.
  Use `task status <job-id>` to inspect completion and verification separately.
  `task cancel` requests cancellation. A job ID alone is not evidence of success.
  `task wait <job-id>` exits 0 when a terminal receipt is read, even if the task
  failed. For automation requiring verified execution, make that requirement explicit:
  `agentscape task wait <job-id> --require-verified`. It exits 0 only for
  `status=succeeded` with `verification.status=verified`; other terminal states
  exit 1 with `TASK_NOT_VERIFIED` and the receipt in error details. Timeouts exit 124
  and do not cancel the task.
- Remote success writes one JSON record to stdout (with or without `--json`).
  Errors write JSON only to stderr. Codes: `0` success; `1` remote/domain failure;
  `2` usage or unavailable command; `124` timeout; `130` cancellation.
  `--timeout` bounds the command after option parsing, in milliseconds (default 30000).
- `--expected-revision` is supported for resolved asset creation, deletion
  and transform edits, not `object create box` (a legacy recipe). Shorthand
  transform updates use the atomic headless `object.patchTransform` operation with
  a revision read from `physics.inspect`. The server merges omitted fields from the
  current pose. Do not repeat a shorthand after an ambiguous response: use the exact
  `object.patchTransform` envelope with the original expected revision and request ID.
  Only explicit `--legacy-full-transform` uses the older paginated full-replacement path.
- `simulate step --steps N` advances 1–600 fixed ticks in an explicitly selected
  world through the existing shared Runtime. It can advance active NPC and
  environment simulation; read `data.value.advanced` for the number actually
  advanced. It doesn't pause Studio playback, set arbitrary physics state, or
  verify a scene task. It accepts `--request-id` and `--expected-revision`.
- Scene edits, supported action submissions, simulation step and restore accept `--request-id`.
  Reuse it only through the **same entrypoint with the exact same payload**,
  including world, explicit object ID and revision when applicable. Do not
  assume replay is interchangeable between legacy tools and V1 operations.
  Shorthand updates read current state again,
  so use the full operation for an exact retry. A timeout is not a rollback.
  Inspect state before repeating writes; there is no automatic reconnect or retry.

```js
import { connect } from 'agentscape3d-engine/client';

const client = await connect({
  token: process.env.AGENTSCAPE_MCP_TOKEN,
  url: process.env.AGENTSCAPE_MCP_URL
});
try {
  const world = process.env.AGENTSCAPE_WORLD;
  const page = await client.execute('query.objects', { limit: 20 }, { world });
  console.log(page.revision, page.data.objects);
} finally {
  await client.close();
}
```

The owner `/mcp` endpoint exposes `world_operation_list` and
`world_operation_execute` alongside the existing MCP tools. The catalog follows
the server's tool profile. Project/agent and actor routes keep their own
allowlists; the V1 dispatcher is not an alternate authorization path.
Native SDK and browser rendering do not go through this HTTP adapter.

For a disconnected headless session, reconnect with the same credentials and
call `client.snapshot(worldSessionId)` to recover a revision-checked object
projection; see [snapshot recovery](https://github.com/xiaoqianran/AgentScape/blob/main/docs/architecture/world-reconnection.md).
No ambiguous edit is retransmitted, and live Studio snapshots are not supported.

For live managed-edit notifications use `agentscape world watch --world <uuid>`
or the Node client's `watchRevisions()`. Both receive the same revision pages
over a single authenticated HTTP response, not a polling loop. See
[live revision streams](https://github.com/xiaoqianran/AgentScape/blob/main/docs/architecture/world-revision-streams.md)
for reconnect, limits and examples.

For the dedicated physics and navigation commands and their SDK equivalents, see [Physics and navigation control](https://github.com/xiaoqianran/AgentScape/blob/main/docs/capabilities/remote-physics-navigation.md).

Use `agentscape world revisions` to obtain a revision cursor, `agentscape world snapshot` to read the object projection, and `agentscape world revisions --after-revision N` to detect managed edits since the last snapshot. Recover expired cursors by refreshing; notifications are bounded and do not contain object deltas or physics frames.

For an authorized headless world, edit 2–16 distinct managed object poses in one transaction:

```powershell
'{"transforms":[{"id":"cup_01","transform":{"position":[3,2,7]}},{"id":"table_01","transform":{"position":[5,2,7]}}]}' | agentscape scene transaction --stdin --expected-revision 4
```

Use the actual revision (do not assume 4). This transaction rejects scale, asset changes, native objects and live physics actions; old `scene.batch` remains partial. Supply `--request-id` for exact replay. An ambiguous transport failure requires a state read, not automatic retry.

For headless worlds, `client.prepareUpdate` now emits `object.patchTransform` with only explicitly changed fields. The server preserves the current solver pose for all unspecified fields. Persist the returned envelope and submit it unchanged for exact retry. For Studio or older servers, `allowLegacyFullTransform:true` (CLI `--legacy-full-transform`) explicitly opts back into the earlier full pose overwrite; it does not guard against physics ticks.

### Installed environment providers

The full Engine can open an environment created by an explicitly installed,
trusted host plugin without editing the engine's builtin map list. Pin the
provider implementation/package in the host's dependency installation and
record its SHA-256 there (do not obtain trust from a scene document).

```js
import { AgentScape, builtinEnvironmentPlugins } from 'agentscape3d-engine';
import { createGarden, installedGardenSha256 } from './trusted-local-garden.js';

const plugins = builtinEnvironmentPlugins();
plugins.register('garden-provider', {
  version: 2, sha256: installedGardenSha256, create: createGarden
});
const project = {
  schema: 'agentscape.scene-project', schemaVersion: 3, name: 'Garden',
  environment: { type: 'provider', id: 'garden-provider', version: 2, sha256: installedGardenSha256 },
  objects: []
};
const world = await AgentScape.open({ project, plugins });
const bundle = (await world.save()).value;
const reopened = await AgentScape.open({ bundle, plugins });
```

A factory must return a fresh ordinary Engine environment with the declared
`id`, its own `root` and `colliders` (and optional navigation/presentation
data). It also receives host options such as `loadAssets` or an abort signal;
it must support preparation without an active renderer or live world. If
stateful, provide all three local `snapshot`, `validateSnapshot`, and
`restore` functions. State must be portable JSON; validation must be safe
during isolated preparation. An archive cannot silently omit the state of a
stateful provider.

Different installed versions may coexist, but a receiving host must match the
exact ID, integer version, and digest. The same registry is used for project
packages and streamed world restore, neither of which loads code from JSON or
automatically fetches a provider. Missing versions or digest mismatches fail
before installation; importing a project into a different environment version
is rejected. World archives can replace the world with an explicitly installed
version through existing staging. Legacy builtin projects and locks are
unchanged. The lightweight Runtime remains builtin-only by default.

### Trusted host skill recipes

`compileSkillRecipe(recipe, trustedCriteria)`, `inspectSkillRecipeCriteria`
and `runSkillRecipe` are public, typed Engine functions. Recipes are bounded
JSON data (asset/native-physics operations and logical entity slots); trusted
acceptance criteria are separate. Compilation and prefab preflight grant
nothing. A local host binds current IDs and authorizes each target and
concrete request:

~~~js
import { compileSkillRecipe, inspectSkillRecipeCriteria, runSkillRecipe } from 'agentscape3d-engine';
const compiled = compileSkillRecipe(recipe, trustedCriteria);
const bindings = { device: 'my-installed-device' };
const baseline = inspectSkillRecipeCriteria(scene, compiled, bindings);
const result = await runSkillRecipe(scene, compiled, {
  actor: 'resident', bindings, authorize: hostGrant, waitJob: pumpExistingScene,
  requirePhysics: true
});
~~~

Use a bounded fixed-step waiter for manually stepped Node worlds; browser
hosts can join the existing job directly. The waiter is never trusted as
evidence. The result includes real Scene job IDs, checks, and honest partial
failure; the host owns serialization, policy and persistence. These are
trusted local owner-side functions, not a remote role endpoint. No
credentials, executable callbacks, or grants are loaded from a recipe or save.
See the [independent two-world author example](https://github.com/xiaoqianran/AgentScape/tree/main/examples/world-author).

### Reproducible world delivery (`agentscape.lock`)

Storage is injected, not global. Use the same `WorldStorage` over
`WorldDiskStorage` (Node), `WorldDirectory` (OPFS/File System Access), or
`MemoryWorldBlocks` (volatile, 64 MiB unique payload default). Custom durable
stores implement the existing `WorldBlockBackend.read/write` contract.

For a pinned delivery, keep the **actual** npm v2/v3 `package-lock.json`, archive,
and sidecar together. Publish the sidecar after the archive writer closes:

```js
import { WorldStorage, WorldDiskStorage, createWorldLock } from 'agentscape3d-engine/node';
import { open, readFile, writeFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';

const storage = new WorldStorage(await new WorldDiskStorage('./blocks').initialize());
const packageLock = await readFile('package-lock.json');
const file = await open('world.asworld', 'wx');
let root;
try {
  root = (await scene.exportWorld(storage, { write: bytes => file.writeFile(bytes) })).value;
} finally { await file.close(); }
await writeFile('agentscape.lock', JSON.stringify(createWorldLock(root, packageLock), null, 2), { flag: 'wx' });

// In the receiving project, after npm ci:
const delivery = { lock: JSON.parse(await readFile('agentscape.lock', 'utf8')),
  packageLock: await readFile('package-lock.json') };
await destination.importWorld(storage, createReadStream('world.asworld'), { delivery });
```

The sidecar binds the existing world root (including asset block references)
and the **exact bytes** of npm's lock; it does not copy registry URLs, choose
versions, download assets, verify signatures, or reinstall dependencies.
The direct package list is a readable summary; the digest covers transitives
too. Track workspace/file-linked source separately: npm's lock cannot pin
a mutable local directory. Different whitespace changes the digest. Keep a
trusted copy of the sidecar: a matching hash is not publisher authentication.
Legacy archives still open without `delivery`. For a deliberate upgrade,
retain the old delivery, open a separate copy with trusted updated codecs,
validate the world, then save a new archive and lock. Verification does
not weaken the normal resource checks or codec migration rules.

An archive stores portable compiled asset definitions and content-addressed
GLBs, not trusted compiler or physics certificates. The full Engine re-verifies
compiled physical mechanisms in its isolated preparation stage before restoring
their saved joint state. Missing or failed local verification prevents commit;
injected certificates and non-embedded GLBs are rejected. The lightweight
Runtime still rejects external asset providers instead of loading the full
Engine implicitly. The destination world remains unchanged if preparation fails.

## Optional surface weather and contact hearing

For a local owner, the optional `mountSceneProvenance(scene, { limit: 512 })` records selected world evidence and exposes a detached `explain({ subject: 'receiver' })` result. It is not a resident permission, complete replay, or causal proof. See [World provenance](../../docs/modules/world-provenance.md).

`mountSceneSurfaceAcoustics(scene, config)` composes canonical timeline weather,
surface moisture, existing thermal state and real contact/hearing queries on
explicitly bound physical objects. Local upward shelter probes are bounded
one-point raycasts, not full weather volumes. The optional
`surfaceAcousticsStateCodec` saves configuration and wetness, never live contact
cues or callback state; restore requires an explicit fresh host mount.
The [independent authored examples](https://github.com/xiaoqianran/AgentScape/tree/main/examples/surface-acoustics)
show thermal drying, cover detection, wet versus dry impacts, actor occlusion
and exact source retirement. No Core dependency, renderer or audio waveform
is introduced.

## Optional planter water and growth

`mountScenePlanters(scene, config)` is a bounded host composition for physical
beds, canonical weather, existing thermal temperature, one-point shelter
queries and a finite optional irrigation tank driven by actual valve joints.
`planterStateCodec` preserves declarative config, litres ledger, age, health
and growth; reopen never re-arms irrigation. The
[independent planter author](https://github.com/xiaoqianran/AgentScape/tree/main/examples/planter-ecology)
uses two layouts and verified existing actor jobs for the gate. This is
gameplay state, not a fluid or botanical solver; no new actor grants or
mandatory services.

## Diagnostic source maps

The local SDK build writes hidden source maps beside the bundles. Published npm tarballs omit the maps; the release CI stores them separately in the same-commit `npm-source-maps-<SHA>` Actions artifact (retained under the workflow policy). Build locally to debug any older revision. No runtime module or public export is removed.


### Optional native straight carrier

The trusted local `mountNativeCarrier` uses existing native kinematic sync,
solver contact evidence and movement leases for a bounded level-deck 3D
translation. The host supplies pre-boarding, physical route and authorization,
and may optionally compose a straight level egress. Save only at actual
docks; restore the native source at that dock and overlay its dynamics,
then explicitly create a fresh mount. No old movement grant or pending job
is reconstructed. See [the two authored carrier worlds](../../examples/native-carrier/README.md).
