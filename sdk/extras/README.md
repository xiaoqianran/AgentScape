# agentscape3d-extras

独立 ESM 扩展。仓库根目录执行 npm ci 会生成离线模块和隔离版粒子着色器。若安装时禁用了脚本或修改过扩展源码，运行 npm run libraries:build。使用 npm pack ./sdk/extras 生成本地安装包。尚未发布到 npm。

宿主提供 three 0.187.x 或 0.188.x。按需安装 meshline 3.3.1（轨迹）、three-mesh-bvh 0.9.18（查询）。粒子运行时代码已随包提供，TypeScript 工程还需 three.quarks 0.18.0 的类型。所有模块均由宿主驱动，时间单位为秒。

~~~js
import { createScope } from 'agentscape3d-extras/scope'
import { createTrail } from 'agentscape3d-extras/trail'
import { createSpatialIndex } from 'agentscape3d-extras/spatial'

const scope = createScope()
const trail = scope.own(createTrail({target, capacity:128, lifetime:0.6}))
scene.add(trail.object)
const index = scope.own(createSpatialIndex(staticMeshes))
const hits = index.intersect(raycaster, {exclude:target})
// 在宿主完成本帧目标移动之后、绘制之前调用
const needsAnotherFrame = trail.update(deltaSeconds)
// 在卸载时调用
scope.dispose()
~~~

- scope 接收同步函数或有 dispose 的实例，逆序调用，失败继续并汇总。清理函数必须同步；Promise 返回会报告同步契约错误并避免未处理拒绝。不要重复登记同一资源。
- trail 返回值表示轨迹仍需后续帧。当前帧仍应绘制，才能清掉最后一段。零时间不采样，容量为 2 至 32768，不允许奇异变换或不可表示的局部 Float32 坐标；拒绝非有限采样时保留上一有效帧。轨迹是视觉对象，不参与拾取。
- spatial 只索引显式传入的静态 Mesh。共享 BufferGeometry 的 Mesh 共用一棵局部 BVH。顶点位置变化调用任一关联 Mesh 的 refit(mesh)，拓扑变化调用 rebuild(mesh)，对所有使用该 geometry 的 Mesh 生效；单个 Mesh 替换几何后对该 Mesh rebuild。查询按世界距离排序，调用者可传同步 filter；异步返回不合法。查询回调不要重入修改同一 BVH 索引。不会添加全局原型方法。
- particles 的 createParticleLayer() 每场景创建一个批次管理对象。将 layer.object 和 layer.add(options) 返回的系统的 emitter 挂入场景，随后在宿主循环调用 layer.update(dt)。该入口面向 WebGL，材质、纹理、输入几何体由调用者管理。释放时调用 layer.dispose()。即使一个清理回调出错也继续释放其他资源，最后汇总错误；trail 同样执行完整的资源清理。粒子参数可用同一入口导出的 ConstantValue、ConstantColor、Vector4。

完整示例位于仓库 examples/code-project/extension-orbit/main.js。普通工程可用 scope.own 代替示例中的 onDispose，保留自己的 renderer 和绘制循环。


## 可选根位置快照查询（大量重复查询）

原有 `createSpatialIndex(staticMeshes)` 是 MeshBVH 光线查询；`createPointSnapshot(objects)` 是不同问题：把明确选出的根 Object3D 世界原点采样一次，供多个 Agent 或批量查询复用。无需改写 Three.js 或 Engine 默认实时查询。

~~~js
import { createPointSnapshot } from 'agentscape3d-extras/spatial'
const query = createPointSnapshot(world.find({tag:'cargo'}))
const closest = query.nearest([0, 0, 0])
const nearby = query.within([0, 0, 0], 5)
// 本轮移动/重设父级之后，下一批查询前明确刷新
query.refresh(world.find({tag:'cargo'}))
// 不变更成员时可仅 query.refresh()
query.dispose()
~~~

- 返回原始 Object3D 引用；范围结果按传入顺序，最近等距离选择最后一个。支持显式 exclude/filter（过滤函数必须同步，由调用方管理）。
- 成员由调用方选定、去重；不会遍历场景，也不假设托管/借用/已脱离 scene 对象如何归属。需要过滤脱离对象或加入托管角色时，传入相应列表。传入对象自身作为查询原点时使用同一采样坐标、排除自身；未采样的对象需提供坐标或 Vector3。
- 只测根世界原点，不测网格表面、包围盒或 InstancedMesh 每个实例。非有限根坐标跳过（`skipped`），无效原点/半径拒绝，刷新前后的原生移动不会隐式更新快照。刷新期间禁止再次刷新；宿主采样函数销毁快照后本次刷新不会重新保留成员。不要用旧快照作物理/碰撞安全判定。
- 每次刷新采样 O(n) 并按最宽轴排序 O(n log n)；查询用轴向剪枝，分布退化或极大范围仍可能遍历全部。一次查询或需要逐次即时最新位置时使用已有 live 查询。无新增依赖（spatial 入口原有 three-mesh-bvh 仍需安装）。

可复现 CPU 对照：`node --expose-gc dev/benchmarks/point-snapshot.mjs`，100/1K/10K Group、每轮 100 次最近 + 100 次半径5查询；逐一比对原始对象身份和范围顺序。包含刷新成本、保留 heap 估计；不是 GPU 渲染/FPS 或物理仿真基准。

## 数字屏幕与工作台（可选）

`agentscape3d-extras/display` 提供宿主 mesh 的可卸载显示器、图片/canvas/video/浏览器帧源。`agentscape3d-extras/workspace` 是与具体服务无关的单会话接口，默认只读。显示器仅在自身材质、网格及祖先均可见时转发点击；宿主仍负责光线拾取和遮挡判断。参见 [数字工作台](../../examples/digital-workspace/README.md) 的离线 Chromium 验收、运行命令和支持边界。

### 可选独立供电显示设备

`createDisplayDevice(mesh,{sources,authorize,isCurrent,initial})` 绑定一个实际 Mesh，
由可信宿主提供有限的 `Map<string,ScreenSource>` 与逐源布尔授权。调用
`switchSource(id)` 切换已批准内容；`read()` 返回实际材质可见状态与已连接纹理
及内容 ID，而非物理验证或远程输入凭据。`setPower(false)` 立即断开纹理、取消
尚未返回的源并释放其租约。再次供电不自动恢复旧源。明确撤销使用
`revoke(id)` 或 `clear()`，前者使该注册中的旧源 ID 不可重入。仅被授权像素
可以显示；工作区点击、键盘和私人会话不会随显示源传播。

若宿主使用 Core 语义层，可选安装一次 `poweredDisplayPlugin`，传入设备数组
与宿主管理的 control Map。卸载或注销对应实体会撤销旧控件；即使重新注册
同名同一个 Mesh 也不能复用旧控件。该插件需要提供 `registration.isCurrent()` 和 `onUnregister` 精确生命周期的新 Core；不支持的旧 Core 直接拒绝安装。参见 [独立双设备验收](../../examples/powered-displays/README.md)。
没有新渲染器、后台定时器、云端模型或默认工作区。保存仍只支持
`displayStateCodec` 的可见性配置，不保存源授权、像素或会话。

## 可选共享电力负载（无电路求解器）

`agentscape3d-extras/power` 的 `createPowerBus` 提供有限供电容量、独立设备
请求与实际交付 W、过载断路器/显式复位，以及固定时步累计 J。它不自动创建
设备或连接真实硬件。可信宿主绑定精确消费设备实例及同步读写回调，配合
`createDisplayDevice` 和 Engine 的 `mountSceneHeater` 可让显示器与热学节点
共享一个供电规则。电表用整数毫瓦×时步计数；只接受配置中的固定时步。
无法确认关断的设备返回未知交付并触发断路，不计入能量。

保存前 `quiesce()` 关闭并解除所有实际供电，保留请求偏好；`snapshot()` 仅保存
严格 JSON 和电表，不保存授权、回调、句柄、不确定输出或激活状态。
新宿主必须重新授权、绑定并明确请求功率，旧显示源不会恢复。
详见 [独立供电示例](../../examples/powered-loads/README.md)。
没有额外强制依赖或默认运行时安装。

## Audio decisions (optional, no capture)

Import `createAudioDecisionClient` from `agentscape3d-extras/audio-decision`. Construct **one client in the host**, then pass it to NPCs or media consumers. It makes no network connection or microphone request by itself. Do not embed cloud credentials in a browser.

```js
const audio = createAudioDecisionClient({provider})
const [turn, source] = await Promise.all([
  audio.verify({question: 'Has this speaker finished their turn?', audio: [speechWav]}),
  audio.classify({question: 'Which sound dominates?', criteria: ['speech', 'rain', 'other'], audio: [sceneWav]}),
])
// turn.answers.q1.noul is a probability, not a command to interrupt.
// source.answers.q1.choice is a label, not a sound position.
audio.close()
```

Every call accepts 1–2 mono 16 kHz PCM16 WAV byte arrays (60 seconds total); no paths, URLs or streaming. `score` takes ordered level names and optionally a strictly increasing `scoreValues` scale. Its raw score is the expected zero-based level index; use `mapped_score` only if an explicit scale was supplied.

Implement `provider.decide(items, {signal})` to return `{results: [{model, answers}, ...]}` in submission order. Each item has `request` (task, question_id, question and optional criteria/audio_roles/score_values) and `audio` (base64 WAV strings). The host is responsible for choosing the provider, obtaining consent for the specific audio, and releasing its transport. Queued clips are held in memory, not logged or saved by this client.

Defaults: 16 total queued/in-flight requests, 8 ms batch window, 30 s per caller including queue time. Batches contain 1–2 requests; only one batch runs at a time. A full queue fails immediately (`AUDIO_QUEUE_FULL`). Cancelling one caller does not cancel another. Once dispatched, cancellation and timeout detach callers; the client drains that provider call before sending another batch, even if all its callers left. A hung call therefore blocks further dispatch. Only permanently closing this client aborts its transport. Nothing is retried. Client reuse permits warm service reuse but does not reserve a GPU or prove inference latency.
