# AgentScape Remote MCP v0.3

## 选择工具目录

| 连接 | 工具范围 |
| --- | --- |
| `/mcp`，默认 `full` | 完整目录，包括历史接口、资产发布和 Studio 配对。已有客户端沿用此配置。 |
| `/mcp`，`scene` | 全部已注册的 `scene_*` 工具，以及管理离线世界的 `session_create`、`session_status`、`session_close`。 |
| `/agent-mcp` | Studio Agent 专用白名单。绑定项目的请求会进一步缩小可用范围。 |

启动前设置 `AGENTSCAPE_MCP_TOOL_PROFILE=scene`，或在 JS 中调用 `startServer({tokens, toolProfile:'scene'})`。配置作用于该进程的 `/mcp`。离线场景的最短调用链是创建会话，将返回的 `worldSessionId` 传给 `scene_observe` 等操作，最后调用 `session_close`。项目包导出使用 `scene_save`，恢复使用 `scene_import`。

自由代码项目可通过同一 Scene 工具发现并调用 `action:'custom'`、任意项目动作名和 JSON 参数；无验证器也允许执行，证据单列为未验证。现已新增统一 `action:'invoke'`：先 `scene_observe({target})` 读取 `capabilities`，再用 `scene_interact({interaction:{action:'invoke',target,name,actor?,partName?,args?}})` 调用已声明的资产关节、环境或代码项目动作。物理动作仍要求真实 Agent 和关节完成验证；保存重开不继承历史验证结果。代码、Shader、持续逻辑和作品迁移见 [Code Project](../../docs/modules/code-project.md)，示例入口 `/examples/code-project/`。源码由本地项目入口显式运行，MCP 不自动执行远端源码。`scene_capture(operation=capture, expectedRevision=...)` 可以只读获取正在运行项目的真实 JPEG 帧，并返回项目/Scene 修订号；只有当前源码修订正在运行且 Canvas 可读取时才允许，截图本身不做审美评价。Canvas 正在初始化时会短暂等待（最多约 2 秒）；若仍不可用则返回 `VISUAL_CANVAS_NOT_READY`，请针对同一运行修订重试。拒绝短边小于 32 像素的无效视觉证据。`studio_project(read)` 读取本地项目列表和已有共享列表缓存，不依赖共享仓库实时访问。`studio_files` 的 `preview_batch` 可对最多 32 项文件/资源操作预览差异但不发布；`apply_batch` 使用 `previewId` 和 `expectedRevision` 原子持久化，`discard_batch` 放弃预览，`undo_batch` 在无后续编辑时撤销最近一批；预览仅在当前 Studio 会话内有效。

新增容器隔离的程序化资产构建/发布、不可变版本与文件存储、可信世界保存恢复。原有 33 个工具继续兼容；新增 4 个 Studio Live Bridge 配对/会话工具，使用同一个 `agentscape-world` 连接。契约、示例、隔离设施和保存边界见 [PROGRAMMATIC-ASSETS.md](./PROGRAMMATIC-ASSETS.md)。

新增 scene_object_definition：将 AI 声明与真实 Three.js 节点结构分析结合，并通过 inspect/preview/apply/fork 对单实例进行版本化定点修正。详见 docs/modules/object-forge-refinement.md。可用工具以当前连接的 `tools/list` 返回值为准。

Scene 工具为 `scene_thermal`（Asset Forge 材料实验查询、热功率和真实时步）、`scene_observe`、`scene_apply`、`scene_add_model`、`scene_interact`、`scene_job`、`scene_cancel`、`scene_verify`、`scene_save`、`scene_import`、`scene_object_definition`、`scene_set_style`。它们使用与 SDK/Studio 相同的 Scene 应用服务和 Runtime。`scene_interact` 立即返回 JobRef，由宿主推进模拟，调用方轮询任务并分别检查执行状态与验证证据。Recipe 可以直接作为 scene_add_model 的 model.asset 输入，无需生成 JavaScript。

**视觉布局验收（不等于物理验收）**：`scene_verify` 支持独立的 `visual-layout` criterion。用于静态展示、科学示意图和机械外观装配中有意相交或悬浮的 visual-only 资产。原始 WorldValidator 诊断完整保留，物理验收 `world-valid` 不变。

```js
scene_verify({
  worldSessionId: "...",
  criteria: [{
    id: "cart-layout",
    kind: "visual-layout",
    expectedOverlaps: [
      { object: "wheel", other: "axle", reason: "Wheel hub mounted on axle" }
    ],
    expectedFloating: []
  }]
})
```

每类声明最多 64 项，须包含对象 ID 和明确理由；重复、未知、未命中、非 visual 资产或已存在物理记录的声明均不允许通过。未声明的硬问题及警告仍使该 criterion 失败。返回的 `scope: "visual-layout-only"`、`validation`、`acknowledged` 与 `unexpectedHard/Advisory` 分开记录。这里仅承认有意的包围盒诊断，不能证明真实接触、关节连接或力学可行性。声明是当次验收参数，不修改世界结构、物理碰撞或保存格式；回导后需要重新传入并核验。该 criterion 已通过私有离线 Scene 的真实 MCP 往返测试；并非 WorldIR 的新物理编译约束，未承诺所有代码项目桥接模式都支持。


外部 GLB 可通过 `scene_add_model` 的 `mode: "prepare"` 生成能力候选（包含 `kinematics.hypotheses`）；若希望在不注册资产的情况下做隔离 Rapier 机械测试，可再次调用相同工具并设置 `mode: "screen"`、`model: {asset: 相同的 GLB source, proposalId: 上轮提案 ID, hypothesisIds?: 候选 ID[]}`。筛选逐方向返回 `trials` 和碰撞、稳定性报告，**即便机械测试通过也不会授权语义动作**。最后才使用默认 `mode: "add"`，附明确审核参数进行正式编译、物理验证和注册；配套 URDF 仍复用既有 Compiler Provider。接口、证据边界、Studio 审核入口和传输配额见 [资产交互化流程](../../docs/asset-interaction-pipeline.md)。

`scene_observe({ worldSessionId, target, actor? })` 等价于 SDK 的 `scene.inspect(target, { actor })`，返回资产或环境契约的统一能力说明。省略 target 时，场景观察的 `affordances` 包含这些对象的能力列表（最多 100 项，total 为总数）。能力在每次查询时读取当前状态，不额外保存对象状态。

每项动作包含 `parameters`、`execution`、`available` 和不可用时的 `reason`。未提供 actor 时，具身动作的 available 为 null，表示未检查可达性；提供后复用当前距离、遮挡及持有能力检查。available 只描述当前检查结果，不能替代执行后的碰撞、放置空间或关节完成验证。

`execution: interaction` 的动作统一调用 `scene_interact`；`world-action` 的环境契约现也可通过同一个 `scene_interact` 调用（open/close、turn_on/turn_off、pull_out/return、write），交由 Runtime 的 `WorldCommands.executeAffordance` 执行并核对后置状态。`editor` 使用 `scene_apply`，不代表 Agent 施力。环境契约的 `evidenceKind` 和 `physicsVerified=false` 不得冒充真实物理力学验证。Studio 的同一交互入口与验收边界参见 [统一交互](../../docs/studio-unified-interactions.md)。

通用物理操作不要求 Manifest 声明专用动作：动态刚体可发现 push/drag/rotate，真实滑动/旋转关节可发现 slide/rotateJoint。固定、持有、忙碌或缺少物理解算能力的对象会返回具体阻塞原因。物理元数据的 body 为资产声明，currentBody 为查询时的实际刚体类型。

| action | args | 执行和验证 |
| --- | --- | --- |
| push / drag | direction: 非零水平向量；distance: (0, 5] 米；maxForce?: (0, 1000] 牛，默认 100 | 从实际包围盒计算接触代理位置，通过 applyForce 驱动；验证位移、偏移和静止状态 |
| rotate | axis: 非零世界轴；angle: [-π, π] 弧度且非零；maxTorque?: (0, 1000] 牛米，默认 100 | applyTorque 驱动；验证真实姿态、轴向偏移与角速度 |
| slide / rotateJoint | part: 部件名；target: 绝对关节坐标，或 distance / angle: 相对变化量（二选一） | 仅驱动真实物理关节，检查限位并复用现有关节稳定、停滞与超时验证 |

例如 `scene_interact({ worldSessionId, requestId, interaction: { actor: "agent_01", target: "new_box", action: "push", args: { direction: [1, 0, 0], distance: 1 } } })` 返回 JobRef，随后使用 scene_job 查询结果。成功必须同时有终态 succeeded 和 verification.status=verified。实际证据区分 rigid-body-force、rigid-body-torque 和 joint-motor。

这些操作使用现有 1.5 米交互半径内的接触代理，推/拖会选择相应方向的可达站位；执行中持续复核距离、遮挡、持有状态和碰撞。它不是手指抓取，graspVerified 不会被标为 true。遇阻、偏移、超时或取消时保留真实的部分运动，报告未验证；不修改物体坐标来完成目标。箱子推动一米、不同质量、墙体阻挡、椅子拖动、轮子扭矩、滑动/旋转关节及取消均有 Runtime 验收，推动一米还覆盖真实 HTTP MCP 客户端。

保存和历史快照从 PhysicsSystem 读取部件的实际姿态及电机目标；恢复时按快照恢复，不另建关节状态缓存。实时物理操作与快照恢复路径分开。

注意：Headless MCP 没有渲染画布。调用 `scene_set_style` 成功后，返回的 `status=deferred`、`rendered=false`、`applied=null` 表示 StylePack 已记录到场景配置，**不表示实际画面已经切换或视觉渲染通过验收**。请在 Studio 或带图形渲染器的 SDK 客户端另行验证视觉效果；不要把无渲染器时的 deferred 状态误报为已应用。

`scene_import` 接受此前 `scene_save` 导出的完整 `bundle`，在当前私有世界或已连接 Studio 中导入，复用 Scene 的隔离校验、资源哈希和失败回滚；内联场景包受 8 MiB 配额约束，完整 MCP 消息受 10 MiB 上限约束。仅导入世界资产与状态，不恢复历史动作已验证证据。`world_save/world_restore` 仍只接受内置资产与同身份已发布的不可变资产；临时 `scene_add_model` 编译资产须使用 `scene_save/scene_import` 完成跨会话恢复。

`scene_save` 返回有资源字节和锁定哈希的完整项目包，仍受服务端导出配额限制。旧 world_export 的 JSON-only 语义保留。新版资产引用 `asset://sha256/<版本摘要>` 可以引用同一身份已发布的 pa_ 资产；未发布或其他身份的资产不能借此接入世界。

v0.2 的七个草稿接口和参数化 `world_verify` 保留；远程源码执行现已要求同一受限容器，不再仅依赖 Worker/WASM。原草稿工作流见 [AUTHORING.md](./AUTHORING.md)。

独立 Node.js 进程，为外部 Agent 提供可观察、可执行、可验证的私有 3D 世界。无需内部 LLM，不调用在线生成。SDK 固定为官方 MCP v2 2.4.0。

```mermaid
flowchart TD
 Client[ChatGPT / Claude / Codex / OpenCode] --> HTTP[MCP Streamable HTTP + Bearer 鉴权]
 HTTP --> Sessions[SessionManager: 身份、TTL、互斥、幂等]
 Sessions --> Host[HeadlessWorldHost: 正式 createSession、固定时步]
 Host --> Tools[AgentTools / SkillRegistry / Policy]
 Tools --> Commands[WorldCommands / Runtime mutation 与 History]
 Commands --> Runtime[WorldRuntime / Physics / Navigation / Interaction]
 Host --> Queries[WorldQueries / WorldObservation / Acceptance]
```

## 多 Studio 世界的安全选择

通过 MCP 调用 `studio_sessions_list({})`，读取当前身份能够访问的在线世界
`{worlds:[{worldSessionId,worldId,mode,status,connected}]}`。返回值不包含浏览器令牌，
也不会自动认领尚未绑定身份的 Studio 标签页。请使用返回的
`worldSessionId` 调用 `session_attach`、`scene_observe`、`scene_apply`
等工具；在同一浏览器开多个世界时，未指定 ID 的自动寻址会拒绝
`STUDIO_MULTIPLE_WORLDS`，而不是猜测目标。只有一个自动世界时保持原有自动连接。
已失联的会话在枚举时剔除；旧 ID 不可复用，重新连接需要重新列举。

## Windows 启动

在独立检出目录执行。Node.js 20+，本次使用本机 Node.js；安装依赖不会加载 Studio 私有配置。

```powershell
cd D:\a_programming_list\A-Python-Project\wk08\AgentScape
npm ci
$credential = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
$env:AGENTSCAPE_MCP_TOKENS = ConvertTo-Json -Compress -AsArray @{ identity = 'my-agent'; token = $credential }
npm run mcp:serve
```

客户端请求头配置 `Authorization: Bearer <credential>`，URL 为 `http://127.0.0.1:39015/mcp`。凭据需通过私有配置安全交给客户端。服务不打印凭据。环境变量包含 JSON 数组，可为不同客户端配置不同 identity/token。相同 identity 代表同一访问主体，能够共享该主体创建的世界。不要复用 Studio 或模型 API 密钥。

只监听 127.0.0.1，端口冲突直接失败。Ctrl+C 关闭全部世界。默认快照写入当前检出的 `.mcp-sessions/<worldSessionId>/`，不会加载 Studio 存档。工作目录必须是独立检出。

## 工具接口

| 工具 | 参数 | 结果 |
|---|---|---|
| session_create | template: woodland-workshop（默认，当前唯一支持值） | worldSessionId、tick、状态；预置 agent_01 / cabinet_01 / cup_01 / table_01，杯子位于柜内 |
| session_status | worldSessionId | 世界与执行状态、闲置到期时间 |
| session_close | worldSessionId | 取消执行并释放 Runtime |
| agent_hear | worldSessionId | 当前角色 agent_01 的活跃声音、方向、距离、遮挡及可听度 |
| world_observe | worldSessionId、offset=0、limit=25（最多50） | 有界对象、Agent、空间关系和分页游标；不执行无关项目的 read 回调。完整项目读回请用 scene_observe |
| object_inspect | worldSessionId、id | 对象与关节、空间证据 |
| skills_list | worldSessionId | 六个审核动作及各自 JSON Schema |
| action_execute | worldSessionId、skill、args、requestId（UUID） | state、真实 Runtime result、steps、tick |
| world_verify | worldSessionId | verified/unverified、逐项验收证据、持物状态 |
| world_export | worldSessionId | fileName、bytes、snapshot、scope=scene-json-only |

### Studio 实时世界的轻量观察与批量编辑

Studio 已自动连接时，`scene_observe` 可不传 `worldSessionId`（仅允许一个自动连接的本地世界）。默认返回完整对象、交互能力及空间关系；传入 `target` 则检查单个对象；传入 `limit`（1–1000）和可选 `offset` 则返回轻量 `agentscape.scene-object-page`，包含 `total`、`objects` 和 `nextOffset`，不会展开全局空间关系。`offset` 必须配合 `limit`，且分页参数不能与 `target` 同时使用。

批量编辑使用 `scene_apply`，一个 UUID `requestId` 对应最多 32 个 `operations`。Runtime 仍逐条执行，失败时保留已执行操作并返回 `applied`、`failed`、`notRun`；这**不是原子回滚事务**。SceneGraph 在一次批量调用结束后合并关系更新，避免无意义的重复全量重建。大量相同资产推荐先注册资产，再使用 `scene_apply` 按引用批量实例化。

场景关系 CPU 基准：`node dev/scripts/benchmark-scene-graph.mjs`。它只测试稀疏对象的 SceneGraph，不能作为 MCP 往返、GPU、物理或导航性能指标。

MCP Transport 使用无状态 HTTP；没有 MCP 协议会话 ID，worldSessionId 专属于世界生命周期。每个工具调用仍要求 Bearer 鉴权。SDK 处理协议消息及参数验证；工具执行错误返回 isError 和脱敏错误码。

动作白名单：spawnAsset、moveObject、navigateTo、approachAndInteract、approachAndPickup、approachAndPlace。参数完全遵循 skills_list 返回的 Schema；拒绝未知字段。初始资产为本地 agent / cabinet / cup / table，也允许实例化当前会话已编译注册的创作资产。动作接口不能指定 URL 或磁盘目录；Three.js 代码只能通过 authoring_execute 在受限引擎内执行。profile、actor 的授权身份均由服务端固定，actorId 只是世界内对象 ID。

按顺序调用（每次动作生成独立 requestId；重试相同动作使用原 ID）：

```json
{"skill":"approachAndInteract","args":{"actorId":"agent_01","targetId":"cabinet_01","action":"open"}}
{"skill":"approachAndPickup","args":{"actorId":"agent_01","targetId":"cup_01"}}
{"skill":"approachAndPlace","args":{"actorId":"agent_01","supportId":"table_01","surfaceId":"top"}}
```

以上动作参数还需添加 worldSessionId 和 requestId。之后执行 world_verify、world_export、session_close。调用成功不代表动作成功：读取 state（verified / unverified / blocked / failed / requested）和 result 中的最终证据。请求型返回不提升为 verified。

单世界只允许一个操作，包括读取、验收和导出；并发返回 SESSION_BUSY。Runtime 负责事务、回滚和 History。requestId 绑定动作和参数，冲突拒绝；每个会话最多保留 256 条请求记录，完成记录默认保留 5 分钟，容量紧张时可提前淘汰。窗口内使用相同 ID 和参数可重放结果，运行中的记录受保护。恢复请求使用独立的有界窗口，重放已关闭会话的恢复请求返回 SESSION_NOT_FOUND。

Studio 命令绑定具体 Runtime 实例。切换世界会撤销排队命令；超过 8 MiB 的 Studio JSON 回执通过同一身份的 GET /files/:id/content 下载。已派发的操作超时会返回 STUDIO_RESULT_UNKNOWN。请使用原请求 ID 和相同参数重试以取得回执。自动连接在同一浏览器客户端和世界内重连时仍可重放。刷新页面或超过回执窗口后，应先检查世界状态。

## 安全与资源

默认最多4个世界，本地不因空闲自动回收，公网默认空闲15分钟回收；每世界64个对象，动作预算见下文；单动作最多12000个 1/60 秒模拟步和30秒墙钟时间。每12步让出事件循环。取消/超时重复终止 Runtime interaction/locomotion，并给予最多240步清理；无法收敛则关闭该 Host，禁止继续动作。

两个 MCP 端点完整 HTTP 请求及响应默认最多 10 MiB，本地默认不限请求次数，公网默认每身份每分钟 600 次请求；Host 白名单默认 localhost/127.0.0.1，Origin 默认全部拒绝（无 Origin 的非浏览器客户端可用）。headers 10 秒、request 120 秒接收超时（不是工具执行时限）。快照最多 8 MiB，临时文件 JSON 复核后原子 rename；客户端不能指定路径。快照是 SceneSerializer JSON，不包含完整 GLB/纹理作品包。

对象和动作预算限制会话增长；当前 Node.js 同进程承载多个 Runtime，不提供每会话操作系统级硬内存隔离。需要硬内存限制时应采用受限进程/容器部署，不应将本版宣传为任意用户公网沙箱。

进程崩溃后内存世界丢失，启动时不会恢复任何旧世界、鉴权所有权或临时快照；旧的快照和未发布 .tmp 文件可能留在私有目录，须由服务拥有者离线清理。v0.1 不支持快照导入，错误导入不构成开放接口。

## 远程连接

通过可信 TLS 反向代理或隧道转发到 127.0.0.1:39015，保留 Authorization。代理应将上游 Host 设为 localhost；浏览器客户端需由部署代码向 startServer 的 security.origins 传入明确完整 Origin，禁止通配。默认 CLI 不开放跨域浏览器访问。不要暴露本地端口。

如需使用 `world watch`，代理同时转发同端口的 `POST /world-events`，保留相同 Authorization 和 Host 校验，禁用响应缓冲，读取空闲超时须大于 20 秒心跳间隔。该流采用 NDJSON，仅限授权 owner 的离线世界修订失效通知；不要将其改为公开接口。详见 [实时订阅契约](../../docs/architecture/world-revision-streams.md)。

这是私有 Bearer 部署，不包含 OAuth 授权发现；要求 OAuth 的托管客户端需要额外授权层。已通过 PC2 AgentDock 的真实工具调用验证完整工作流，部署详情见 DEPLOYMENT-PC2.md；其他客户端各自的直连配置尚未验证。

## 文件职责与验证

- main.mjs：独立 HTTP 启动及关闭、官方 SDK Transport。
- registerTools.js：按配置注册工具、校验动作参数并调用宿主。
- security.js：私有身份鉴权、Host/Origin、请求体和频率预算。
- SessionManager.js：所有权、互斥、幂等、TTL、原子导出。
- HeadlessWorldHost.js：复用 createSession/WorldBuilder/AgentTools，独立模拟驱动、动作证据和释放。
- tasks.jsonl：阶段任务；acceptance-evidence.json：真实 MCP 验收记录。
- tests/mcp/：官方 HTTP Client 物理任务、隔离、安全和生命周期自动断言。
- 根 package.json/lock：固定 MCP 依赖和启动/测试脚本；.gitignore：排除私有会话目录。

```powershell
npm run test:mcp
npm run check
```

测试覆盖未鉴权、Origin、请求体限制、频率限制、端口冲突、跨身份隔离、未知 Session、非法参数、白名单、幂等冲突、互斥、取消、超时、异常解锁、TTL、关闭释放、导出预算、原子发布和残留文件不恢复。真实任务使用 Rapier、Recast、柜体 GLB；没有在线模型调用。

已知语义限制：资产/布局准入仍可能 provisional；这与真实动作及最终支撑关系 verified 是不同证据。pickup 为 kinematic attachment，不证明夹持力。未提供截图、在线生成、Studio 同步、多用户公网账号、完整作品包迁移。

机械资产 v1：scene_add_model 的 model.asset 可提交 agentscape.mechanical-draft JSON（几何节点、旋转铰链、滑轨），先经过 GLB 编译与隔离物理验证。详见 [机械资产创建工作台](../../docs/capabilities/mechanical-asset-workbench.md)。

Studio Live Bridge：调用 studio_pair_create 取得一次性配对码，然后在本机 Studio 的「MCP 连接」中明确授权；通过返回的 worldSessionId 使用既有 Scene 工具操作浏览器当前世界。切换世界自动撤销连接。完整说明见 [Studio Live Bridge](../../docs/mcp-studio-live-bridge.md)。

本机 Studio MCP 自动连接默认开启：打开 Studio 后由浏览器自动注册当前世界，认证 MCP 客户端可省略 Scene 工具的 worldSessionId；手动配对仍可在高级设置中使用。见 [自动连接说明](../../docs/mcp-studio-auto-connect.md)。

项目与全局资产：scene_save/scene_import 保存 Object Forge 可编辑声明和 revision；asset_publish_project 发布当前用户全局不可变版本；scene_object_definition 的 fork 从全局资产复制当前项目可编辑定义。详见 docs/modules/project-global-assets.md。

## MCP 工具契约（分类版）

普通 /mcp 与受限 /agent-mcp 使用同一组分类工具，通过原有 Studio Bridge project 方法转发；不新增世界实例或重复底层能力。

| 工具 | 操作 |
| --- | --- |
| studio_project | read、create、create_world、open、run、save、close |
| studio_files | write、patch、file_read、file、resource、preview_batch、apply_batch、discard_batch、undo_batch |
| scene_query | search、inspect、inspect_batch、physics_candidate、[semantics、annotate、parts 和 probe_joint](../../docs/modules/native-semantics.md) |
| scene_capture | capture、capture_views、suggest_views |
| scene_timeline | command=status/pause/resume/step（无需 operation） |

迁移：此前 studio_project(operation=write,create=true) 改为 studio_project(operation=create)，保留 name/source/project；修改现有源码使用 studio_files(operation=write)，观察和截图改用对应分类工具。旧混合 operation 不再注册，不提供重复别名。运行后使用返回的 revision/runtimeId，观察结果提供 sceneRevision/objectUuid，后续请求绑定这些标识。所有实际运行场景的查询、截图和时间控制必须传 expectedRevision。

受限项目模式只允许 studio_project read/run/save，studio_files 不接受 create；五类工具均由服务端绑定预定 worldSessionId 和 expectedProjectId。修改权限以实际 Zod 校验为准，不仅隐藏 Schema 字段。注册语义实体和动作仍使用 scene_observe / scene_interact，客观条件验收使用 scene_verify。截图不是验收结论。Code Project 的 scene_verify 可选 snapshot=inspect 或 visual：在同一次同步采样中返回后置条件、原生根节点观察及可选 JPEG，并附 projectId/projectRevision/runtimeId/sceneRevision/frame/tick；非代码世界不支持此选项。Canvas 暂未就绪时重试整组采样，不混合不同帧。普通 scene_verify 契约不变。

### Scene navigation diagnosis

`scene_navigation({actor,position})` is a read-only live route query with provisional, actor-eligible registered articulation recovery candidates. Native numerical joints use hypothetical collider poses at declared limits and bounded external sweep checks; managed open diagnosis retains its obstacle-suppression assumption. No solver state or history is changed. Use the returned `recommendation.interaction` only for an authorized goal with `scene_interact`, await `scene_job`, then query `scene_navigation` again. A predicted path is not evidence of real passage. Native/mixed ON and SUPPORTS criteria are verified from current geometry, actual supporting contacts and motion rather than a past placement receipt.

Serial native barriers can now return a provisional `recommendation.progress` of kind `partial-route-progress` even while `counterfactual.reachable` is false. This is measured advancement of the same partial route, not destination reachability. Native candidates also require a real current-world joint approach preflight. Execute one verified interaction, then re-query; do not batch hypothetical recoveries or assume eventual completion. Complete-route unlocks have priority. The progress heuristic is bounded and does not search arbitrary joint combinations.


## 大型资源传输（OpenAI 风格）

独立 HTTP 接口使用相同 Bearer 身份、Host/Origin 检查及速率限制。不把二进制编码成 MCP JSON。以下接口为 AgentScape 自有协议，并非 OpenAI Uploads API 的线缆兼容实现。

| HTTP | 输入 / 输出 |
| --- | --- |
| POST /uploads | JSON {bytes, sha256?} → upload ID |
| GET /uploads/:id | 当前接收字节数、分片及过期时间 |
| POST /uploads/:id/parts | 原始二进制请求体 → part ID、字节数、SHA-256 |
| POST /uploads/:id/complete | JSON {partIds: [...]}（按目标文件顺序）→ file ID |
| POST /uploads/:id/cancel | 取消并释放暂存空间 |
| GET /files/:id | 文件元信息 |
| GET /files/:id/content | 流式下载，Content-Length 与 X-Content-SHA256 |
| DELETE /files/:id | 删除未被使用的文件 |

默认每文件 8,000,000,000 字节、每分片 64,000,000 字节、上传与完成文件的默认有效期均为 1 小时，活动下载租约阻止回收，释放后重新计时、最多 1024 分片。服务级暂存与世界块共享 24 GB 磁盘配额，最多 128 个文件/上传和 4 个并发传输。单个上传串行写入分片，完成时按指定顺序逐块重新校验，无需拼接整份文件。通过 startServer 的 security、managerOptions、transferOptions 可调整默认值。已完成文件仅在当前服务进程有效，正常关闭清理暂存；尚不支持重启恢复、跨进程共享或自动清理崩溃遗留目录。

私有离线世界可调用 `scene_save({worldSessionId, format: "world-file"})` 获取 fileId、bytes、sha256，再通过 HTTP 下载 .asworld；`scene_import({worldSessionId, requestId, fileId})` 通过已有 WorldArchive/WorldStorage 校验并事务提交。导入后的资源块保留到世界替换或关闭，不受上传文件删除影响。使用每次操作独立的磁盘块存储；不接受依赖外部未提供资源块的 linked 包。Studio 桥接不支持此文件模式，原 inline 模式仍保留。.asworld 保存世界数据而非 Object Forge 编辑声明，后者使用 inline 包。资产解码预算和世界激活预算保持独立，不承诺单个 8 GB GLB 可加载。

验证：`npx vitest run tests/mcp/world-transfer.test.js tests/mcp/http-security.test.js`；可选本机压力测试 `node dev/scripts/benchmark-mcp-transfer.mjs`（最大 1 GiB 暂存，完成后删除测试数据）。

### 离线视觉场景导出（GLB）

`scene_export_glb` 是独立的静态视觉导出，不改变 `scene_save` 的存档与恢复语义。
指定私有离线世界 ID，可选择活动对象 ID（默认全部活动托管对象）、透视相机及最多 16 个平行光、点光源或聚光灯。例如：

```json
{
  "worldSessionId": "当前私有离线世界 UUID",
  "options": {
    "objectIds": ["floor", "table"],
    "camera": {"position":[8,5,10],"target":[0,1,0],"fov":45,"aspect":1.7777778},
    "lights":[{"type":"directional","position":[3,8,4],"target":[0,0,0],"intensity":3}]
  }
}
```

返回 `fileId`、`bytes`、`sha256`、对象/材质/纹理统计和限制说明；使用原有 `GET /files/:id/content` 下载并在不需要后 DELETE 文件。GLB 使用 glTF Y-up 坐标，包含世界变换、PBR 材质及受支持纹理，镜头和光源为导出时的独立配置，不修改或持久化到当前世界。未导出内置环境、仿真、交互、编辑器状态、动画；暂不支持蒙皮、合批网格、自定义 Shader 或非受支持的纹理。非 PBR 材质可能有损，渲染器的阴影、后处理与环境照明也不属于 GLB。完整 AgentScape 恢复仍使用 `scene_save`。

Recipe 的 `material` 支持可选 `clearcoat`、`clearcoatRoughness`、`transmission`、`ior`、`emissiveIntensity`，使用 glTF 标准材质扩展，不改变旧 Recipe 的默认值。

持久化相机与灯光：通过 `scene_apply` 的操作
`{"type":"setPresentation","presentation":{"camera":{"position":[8,5,10],"target":[0,1,0]},"lights":[{"type":"point","position":[0,4,0],"intensity":30}]}}`
一次替换整个创作灯光/镜头组；传入空对象清除。该组是实际 Three.js 对象，独立于视口控制与内置环境灯光，支持统一撤销/重做，随世界 JSON、inline bundle 和 .asworld 保存及恢复。`scene_observe` 返回 presentation；未指定导出参数时 `scene_export_glb` 复用保存的配置；显式 `camera:null` 或 `lights:[]` 仅在该次导出中禁用对应项，不修改世界。

### 程序化纹理与单实例材质编辑

Recipe 的 `parts[].material.texture` 支持 wood、stone、fabric、brushed-metal，详见 `modules/asset/README.md`。
对已登记 Recipe 的对象，可调用 `scene_object_definition` 的 inspect → preview → apply，preview 的 changes 示例：
`[{"path":"/parts/@body/material","value":{"color":"#ffffff","roughness":0.7,"texture":{"pattern":"wood","seed":42}}}]`。
即使该部件原先未声明 material，也可设置完整材质。完整声明重新校验、编译并替换当前实例；不修改其他使用同一资产版本的对象。inline 项目包保留可编辑声明及纹理资源；.asworld 保存已编译纹理与世界状态（不含 Object Forge 编辑声明）。

创作场景表现还支持 `environment:{"preset":"interior","intensity":1.4,"background":true}`（预设 `interior|courtyard|street|none`，`null` 或缺省继承世界基础光照）以及各灯光的可选 `castShadow`。通过同一 `setPresentation` 操作、历史及世界包保存；Studio 负责实际 HDRI 渲染，离线会话只保存设置。GLB 不嵌入 HDRI 或阴影设置；浏览器 Studio 复用共享导出核心。预设仅指向应用自带 HDR 文件，不接受任意网络 URL。


Recipe 增加真实穿孔板几何（不使用黑色贴片或透明材质伪装孔洞）：

```json
{"type":"perforated-box","size":[2.65,0.075,1.05],"holes":[{"center":[-0.5,0.2],"radius":0.018},{"center":[0.5,-0.2],"radius":0.018}]}
```

尺寸沿局部 X/Y/Z，孔中心沿 X/Z，沿 Y 贯穿；可借助部件 quaternion 旋转为垂直面板。圆孔有真实内壁，边缘与孔间必须保留正间距（至少 0.0001 m），半径最小 0.001 m，每部件最多 128 孔，每 Recipe 最多 256 孔。圆周为有界多边形近似。此为视觉几何，不自动生成开孔碰撞体；physical/interactive 仍须独立声明、验证碰撞体和能力。
MCP 会话默认允许最多 `maxSessions` 个活跃世界。退出会话后仍有异步写入的宿主继续占用资源预算，直到写入结束。创建世界时同时计算活跃、正在创建及等待回收的宿主，总上限为 `maxSessions + maxRetiredHosts`。后者默认等于 `maxSessions`，达到上限返回 `RETIRED_HOST_BUDGET`。

### 具身感知与显式传送门

- `scene_observe` 的完整场景返回包含 `portals`（入口、出口、方向、入口半径）；分页对象观察不加载该列表。
- `scene_perception({worldSessionId,actorIds:["agent_01"],radius:12,maxResults:32})` 是只读批量感知。最多 16 个角色，且角色数乘以 maxResults 不超过 512；每个角色独立进行物理射线验证。 可选 `view:"actor"` 仅返回当前可见对象与角色自己的位置、朝向和持有物，以及最多 64 条明确标记为未确认的历史记录；不返回遮挡对象或全局计数。限制 12 m / 120° / 90°，拒绝 includeOccluded。该视图还返回当前可听的声音事件（来源、角色相对方向、距离、遮挡、可听度、发声与听到 tick）；不提供隐藏、过期或弱于阈值的声音。声学事件不是原始音频识别。此为局部传感器接口而非其他 MCP 工具的访问控制；参见 [档案馆探索](../../examples/archive-search/README.md)。
- 先用 `scene_interact` 的 `navigate` 到声明的入口，等待 Job 成功，再调用 `scene_interact({worldSessionId,requestId,interaction:{action:"portal",actor:"agent_01",portalId:"mistwood:clearing-to-north"}})`，并通过 `scene_job` 取得最终回执。远程默认纪念大厅模板没有传送门；连接已打开雾隐森境或有显式 portals 的代码世界即可发现它们。
- 传送动作验证通过后返回 `movement:"portal", walked:false, physicsVerified:true`。任意坐标瞬移、持物穿越和跨 Runtime 转移不在当前契约内。

### Prefab 场景组合

`scene_prefab` 使用同一 Scene Runtime：
```js
// 只读捕获，返回 result.value（agentscape.prefab v1/v2）
{worldSessionId, request:{operation:"capture",name:"Observation station",ids:["agent_01","station_platform"]}}
// 只读依赖预检：无需 requestId，不会安装资产、创建成员或写入历史。
{worldSessionId,request:{operation:"preflight",prefab,instanceId:"expedition",expectedRevision:revision,transform:{position:[4,0,0],quaternion:[0,0,0,1],scale:1}}}
// 实例化，必须提供 requestId，建议使用 preflight 或 scene_observe 返回的 revision
{worldSessionId,requestId,request:{operation:"instantiate",prefab,instanceId:"expedition",expectedRevision:revision,transform:{position:[4,0,0],quaternion:[0,0,0,1],scale:1}}}
```
单个模板最多 32 个受管对象；实例成员 ID 默认是 `instanceId_memberId`，可通过 `overrides:[{memberId,id,transform}]` 显式替换 ID 或局部变换。失败回滚整组，成功可用 `scene_history` 一次撤销/重做。模板仅含引用与布局，目标世界需要具备相应资产。不会复制物理运行状态，不执行任意代码，也不捕获 native host 节点。预检返回目标场景当前的本地注册状态，不自动附加已发布资产；如有缺项先准备资源。用途配方按精确版本报告（无可信宿主目录时为 unchecked），不妨碍创建普通实体。canInstantiate 仅代表静态依赖与 ID/变换预检可通过，角色授权、路径、碰撞、执行和回执另行检查。

### 关键帧时间轴

`scene_keyframes({worldSessionId,request:{operation:"status"}})` 返回已提交轨道、playhead、duration、tickRate、环境及播放状态。写操作需要 requestId，建议传 expectedRevision。

```js
{worldSessionId,requestId,request:{operation:"replace",tracks:[
  {id:"dusk",kind:"environment",interpolation:"smooth",keyframes:[
    {tick:0,value:{weather:"clear",daylight:1}},
    {tick:600,value:{weather:"fog",daylight:0.4}}
  ]}
]}}
```

使用 play、pause、seek（tick）控制时间轴；离屏 headless 世界使用 play 后的 step（steps: 1–600）显式推进真实固定步长模拟。视觉变换轨道 kind=visualTransform 需 targetId，关键帧 value 为完整 position/quaternion/scale；拒绝物理刚体、Agent、动画骨骼对象及原生节点。跳转不会倒放物理，播放帧不会单独创建历史，编辑和播放控制可用 scene_history 撤销。旧环境 cue 与环境关键帧不可同时拥有环境写入权。

### NPC 自主行为（scene_npc）

- status：读取独立角色的目标、巡逻游标、记忆、结果及在途状态。
- set：设置巡逻、观察、跟随或多目标观察策略；actorId 必须是受管可导航角色。配置变更可撤销。
- remove：移除策略，只取消其自身所有的导航，不取消人工接管后的任务。
- step：推进共享固定步长模拟 1–600 tick（包括物理与时间轴），用于 Headless；不是只推进 NPC。
- 写入与 step 必须提供 requestId，支持 expectedRevision 与幂等保护，沿用世界会话权限。

示例 request：`{"operation":"set","actorId":"agent_01","config":{"goal":{"kind":"patrol","waypoints":[[0,0,0],[3,0,0]],"dwellTicks":60},"intervalTicks":30}}`。
watch/follow 的 targetId 必须引用当前受管实体，follow 可指定 distance（水平间距）。
只保存最后一次真实可见的位置；被遮挡后不会读取隐藏目标的当前位置。跟随记忆到期时取消尚未完成的自有导航，不取消人工接管的路线。所有移动由原 Recast/Rapier 路径执行。

多目标观察示例 request：`{"operation":"set","actorId":"agent_01","config":{"goal":{"kind":"survey","targetIds":["cup_01","cabinet_01"]},"intervalTicks":30,"memoryTicks":216000}}`。目标列表为 1–32 个不同的受管实体，不得包含观察者。每次决策观察一个目标；所有策略仍共享每 tick 四次决策上限。survey 支持最长 216000 tick（60 Hz 下对应 1 小时）；其他策略仍为最多 3600 tick。status 中的 memories 包含 targetId、最后可见位置、ageTicks，各自过期。记忆及游标随世界存档保存，世界可运行时按固定 tick 老化，暂停墙钟时间不计入；被删除的目标身份不会继承原记忆。该策略不移动角色、不代表完整 LLM 长期记忆或多目标行动规划。
**自主任务目标图（mission）**

示例 request（由使用者提供实际目标坐标和实体 ID）：

```json
{
  "operation": "set",
  "actorId": "explorer",
  "config": {
    "goal": {
      "kind": "mission",
      "goals": [
        {"id": "arrival", "kind": "visit", "destinations": [[2,0,0],[4,0,0]], "tolerance": 0.3},
        {"id": "inspection", "kind": "observe", "targetId": "beacon", "dependsOn": ["arrival"], "maxAttempts": 3}
      ]
    },
    "intervalTicks": 30
  }
}
```

- goals 最多 16 项，ID 唯一，dependsOn 必须是图内 ID 且无环；未满足依赖的目标不能执行。observe 的目标须是其他受管实体。
- visit 表示实际到访事件，可给出 1–8 个等价位置。选择最近的未尝试位置，失败则转向其他位置；每个候选最多一次失败。水平容差 0.2–1 m（默认 0.3），垂直容差 0.42 m。导航返回 arrived 不能代替当前物理位置的核验；可通过原有物理传送门路线到达。
- observe 表示实际看见实体的事件；只接受物理可见且坐标有效的证据。失败尝试最多 1–8 次（默认 3）。使用 visit 依赖可指定观察位置；不会自动发现任意观察地点或偷读隐藏坐标。删除待观察实体会失败，不继承重建同 ID 实体的身份。
- 调度器从已满足依赖的目标中优先处理失败次数较少者，失败目标的依赖后续被阻塞，独立目标仍可推进。沿用共享 4 决策/tick、8 在途导航、手动接管和所有权保护。挂起的自有路线达到 3600 tick 时计为失败；人工取消不消耗尝试。不可读取角色姿态、手动路线或预约占用时等待，不能据此宣称任务完成。
- status 返回 mission.status（running/completed/failed）、mission.goals（ready/waiting/completed/failed/blocked）及证据、失败次数和原因。历史到访和观察事件可持久化，不表示当前仍在原位置或仍可见；存档验证检查图与证据结构及位置一致性，不提供密码学真实性证明。保存中的在途 Promise 不序列化，恢复时依据剩余目标和当前物理状态重新决策。
- Studio 支持目标图 JSON 编辑、配置载入和进度查看；重新 set 策略会重置进度。本功能不是任意物体操作规划、开放式 LLM 自动目标分解或完整世界事件回放。
**对象语义关节任务（actuate）**：在同一 mission.goals 数组内加入：

```json
{"id":"extend","kind":"actuate","targetId":"platform","action":"deploy","partName":"slide","dependsOn":["arrival"],"maxAttempts":3}
```

action 必须是目标资产 Manifest 已声明且能编译成关节目标的动作；platform、deploy、slide 仅为示例，须使用场景中真实注册的实体与动作。若动作对应多个部件，必须指定 partName。当前支持受管资产的旋转或滑动关节，不包含任意脚本/项目动作、拾取搬运及自由关节数值输入。设置策略时校验能力，执行时重新解析；自动寻找可交互位置并导航，使用已有物理扫掠、可达性和稳定性检查。目标由任务作者明确指定，接近过程可访问该目标的已注册几何；这不是从未知世界自主发现目标。

NPC 持有角色及目标的双端预约，预约竞争时等待，不消耗失败次数；采用独立 owner 与取消信号，移除策略会停止其自有路线及关节任务，不取消其他所有者的操作。手动替代导航会令旧交互失效。操作失败或物理终态不符时按 maxAttempts 有限重试，动作完成必须同时满足已稳定的物理回执和实时关节坐标核验。证据记录 targetId、partName、action、jointType、coordinate、target、settled。滑动容差 0.03 m、旋转容差 0.08 rad，沿用物理系统。证据描述已发生的事件，而非关节将永远保持该状态；恢复时校验结构和数值一致性，不认证外部篡改的历史。
**自主物流目标（pickup / carrying visit / place）**：可在一个 mission 中声明连续依赖：

```json
[
  {"id":"collect","kind":"pickup","targetId":"payload"},
  {"id":"transport","kind":"visit","carrying":"payload","destinations":[[2,0,3]],"dependsOn":["collect"]},
  {"id":"deliver","kind":"place","targetId":"station","objectId":"payload","surfaceId":"top","dependsOn":["transport"]}
]
```

- pickup 与 place 的 maxAttempts 为 1–8，默认 3。设置时检查携带能力与指定支撑面；只接受已注册受管资产。place 的 objectId 必须明确，不能把角色当前携带的任意物体当作正确载荷。surfaceId 不填时沿用现有选面逻辑。visit.carrying 可选，声明后到访还要求指定载荷仍由该角色持有，并核验实际锚点。
- 复用交互系统的接近规划、碰撞检测、携带和释放；pickup 需要真实持有关系、运动学刚体与实际锚点误差不超过 0.12 m，graspVerified 固定为 false（不是力控抓握）。carrying visit 在执行中监测载荷身份及持有关系，丢失则取消自有路线并计失败；到达时再次检查锚点。现有携带传送门限制保持不变。
- place 需要正确释放同一对象、动态刚体、稳定完成回执、实际支撑面几何以及当前向下的有效 solver 接触，另检查运动速度（睡眠或线速度 <= 0.04 m/s、角速度 <= 0.12 rad/s）。仅凭 supportVerified 或历史回执不能通过。动作前的预约保护角色及被交互目标；放置后的载荷若被第三方移动，会因实时验收失败而不能完成该目标。不会为了通过验收自动拾取另一个对象。
- 共享原有 4 决策/tick、8 在途动作预算。交互使用同一预约与导航所有权契约；手动接管、取消、目标删除时仅停止自己的动作。取消不会强行回滚已经发生的物理释放；仍由原 settle 流程观察物体。保存时不序列化 Promise，恢复后重新决策。成功证据是历史事件，不代表后续外部动作不能改变物体状态。
- Studio 可编辑这些目标并查看证据；SDK 与 HTTP MCP 沿用原 scene_npc。没有引入新的 LLM 自动任务图生成或通用机械手模型。
**多角色团队协作（team）**：通过原 scene_npc 的 set 操作，将一个可导航角色配置为协调者（不参与本团队实际行动）。例如：

```json
{
  "operation": "set",
  "actorId": "coordinator",
  "config": {
    "goal": {
      "kind": "team",
      "tasks": [
        {
          "id": "survey", "candidates": ["scout_a", "scout_b"],
          "mission": {"kind": "mission", "goals": [
            {"id": "see", "kind": "observe", "targetId": "station"}
          ]}
        },
        {
          "id": "transport", "candidates": ["porter"], "dependsOn": ["survey"],
          "mission": {"kind": "mission", "goals": [
            {"id": "collect", "kind": "pickup", "targetId": "payload"},
            {"id": "deliver", "kind": "place", "objectId": "payload", "targetId": "station", "surfaceId": "top", "dependsOn": ["collect"]}
          ]}
        }
      ]
    }
  }
}
```

- 团队任务图最多 16 项，每项最多 8 名按顺序排列的候选，内层 mission 仍沿用既有最多 16 个目标及各动作校验。外层 dependsOn 必须是无环图，且只在前置子任务全部取得独立验证证据后启动。成员须为可导航受管角色，不可为协调者，不可已有个人 NPC 策略，不可对自己执行子任务目标；携带任务要求持有锚点。
- 协调器按照声明顺序选择空闲候选。共享角色跨团队独占，候选正在执行其他任务、导航、预约或持有载荷时等待，不预占用户动作，不承诺最优匹配；工作者连续资源等待有 3600 tick 上限；当前只支持默认公平或固定优先级调度，沿用 4 决策/tick、8 在途动作。
- 纯观察及不带载荷的到访任务失败或成员退出后，可从未尝试的候选重新执行该子任务；没有候选即失败。包含关节操作、拾取、携带或放置的子任务不跨角色重试，以免重复副作用或错误移交载荷。每段同一载荷的拾取至放置应写在同一子任务中；跨角色接力使用下文显式 handoffFrom/fromSupport，不直接移交持有锚点。无分布式协商或全局最优路径承诺；LLM 草案入口见下文。成员删除/显式个人策略接管后永久退出当前团队配置，重建同 ID 不恢复原资格；未完成的子任务引用被删除目标时失败。
- status 中协调者返回 team（status、tasks、assignment、attempts、failure、子 mission 证据），临时工作角色返回 teamAssignment（leaderId、taskId）及原 mission 状态。持久化只记录协调者的 teamProgress；实际工作上下文不写入角色个人 npc 字段，恢复后重建，继续原角色的子任务进度。尚未完成的物理操作不会序列化 Promise；取消不会回滚已实际发生的物理副作用。完成证据是历史事件，恢复校验结构与依赖关系，不认证外部存档真实性。
- Studio 支持团队任务图 JSON 编辑、载入和状态查看。直接应用或移除工作角色的个人策略会退出协作；重新配置协调者会重置整个团队任务。多个团队之间按稳定 ID 次序检查，不提供跨团队最优调度承诺。
**自然语言任务规划（AI 草案）**

Studio 的 NPC 自主行为 → AI 自主任务规划支持输入自然语言，经本机 Agent Host 的 POST /plan-npc 生成 mission 或 team 草案（使用已配置 OpenAI 兼容模型，沿用 TaskCompiler 的模型配置）。用户明确点击生成时，向模型发送有限的世界作者目录和需求文本；不会发送完整世界源码、历史记录或模型密钥。该目录不是角色物理感知，预检也不是执行验收。

- scene_npc request={operation:"catalog",actorId:"coordinator"}：只读、无需 requestId，返回 actorId、entities（最多 128 项，角色优先）、truncated。含已注册实体 ID、资产 ID、实际位置（不可用为 null）、导航及持有能力、当前策略/忙碌状态、持有物、携带资格、支撑面、声明关节动作。目录截断会明确标记。
- Agent Host 规划请求体为 {runId,prompt,catalog}（prompt 最长 6000 字符）。返回 agentscape.npc-plan-draft v1，包含 goal、complete、requirements（原文片段与 goalId/taskId）、unresolved、status（draft/review-required）。严格校验结构、依赖及目录引用；每个目标必须关联实际用户原文，缺失、未解决、模型不确认完整则不可直接应用。模型可以出错，原文关联不证明语义涵盖全部需求；用户须审查。无工具调用、无自动写世界，模型错误不伪造成功草案。
- scene_npc request={operation:"preview",actorId,config}，带 expectedRevision：对 mission/team 草案进行只读能力预检；返回 valid、scope:"admission-only"、规范化 config、replacesPolicy。不会修改世界或增加编辑提交计数。
- scene_npc request={operation:"apply-plan",actorId,config,allowReplace:false}：显式确认应用，必须提供 expectedRevision；HTTP MCP 变更仍须 requestId。重新校验当前目录和 Runtime 准入，替换已有个人/协作策略须 allowReplace:true。过期版本拒绝；若只是模拟物理状态发生变化，则执行时继续通过真实感知/物理验证。apply-plan 并非模型认证签名，调用者对提交的计划负责。
- UI 草案不自动执行，生成中可取消，切换世界或面板关闭使旧草案失效。已预检草案的应用以捕获版本为准，模型生成中/审查中世界编辑后须重新生成。只有真正执行后的 mission/team 证据可以报告目标达成。

真实模型复现实验：在已配置测试模型的环境手动运行 node dev/experiments/world/npc-plan-live.mjs。它创建隔离合成世界，调用一次配置模型（会使用模型服务额度），用独立预设用户目标检查生成图，再通过真实物理执行验收。不是常规离线测试。
**失败后的增量恢复（repair）**

Studio 的 NPC 自主行为在任务/团队终止失败后显示 AI 恢复建议。刷新状态后，点击生成、审查、确认应用；当前为确认式重规划，不是持续自动调用 LLM。

- scene_npc request={operation:"repair-context",actorId}：只读、无需 requestId。选择第一个安全可恢复的终止失败目标，返回实际失败进度、原 mission、执行者位置、目标参考位置和最多 8 个经过当前直接 NavMesh 路径查询的辅助位置（含路线代价）。visit 恢复还要求从候选点到至少一个原始目的地的当前直接路径查询通过。目录位置是作者数据，不是 NPC 感知证据；不承诺未来物理路径、视线或最终成功。无候选时返回空数组。
- Agent Host POST /repair-npc，{runId,context}，沿用本机、Origin、取消和并发互斥规则；模型只能返回 {candidateId,reason}，candidateId 为目录中的 ID 或 null。不存在任意图编辑/代码执行/工具调用。不允许模型创造坐标、放宽目标或伪造进度；空目录不调用模型。返回 agentscape.npc-repair-draft v1（draft/review-required，proposal 或 null）。
- scene_npc request={operation:"preview-repair",actorId,proposal}：只读，在 expectedRevision 下重新检查失败目标、执行者、恢复次数、候选位置和路径。proposal 为 {workerId,taskId?,goalId,repairCount,candidateId,position,reason}；返回 valid、scope:"repair-admission-only"、构造后的 goal 和 history，不修改世界。
- scene_npc request={operation:"apply-repair",actorId,proposal}：必须提供 expectedRevision，HTTP MCP 还需 requestId。应用时重新校验。只由 Runtime 在原失败目标前增加一个 visit 依赖，沿用原依赖和原目的地/感知参数，归档该目标的原失败计数后重试。其他已验证目标及证据、配置和其他角色不变。恢复最多 3 次，仍受每个 mission 16 目标的上限约束；恢复历史随 NPC 状态保存。不能用辅助点代替原目的地。
- 安全边界：仅终止失败、启用、空闲、无载荷、无其他预约/手动动作的工作者；支持 not-visible 观察和非携带到访的有限路线失败。不恢复已删除目标/退休成员，不重试关节动作、拾取、放置或携带失败，不自动交接，不放宽物理验证。团队在全部终止后可对失败子任务的最后执行者恢复；read-only 转派耗尽时保存最后失败 assignment 的进度，其他较早转派仍采用原有尝试记录。恢复前的同一任务与其他完成任务证据不变。旧版没有 lastFailedAssignment 的失败团队存档不可自动重建该证据。
- 存档检查恢复历史与真实目标图结构的一致性，不认证外部伪造历史。取消后不自动回滚已发生的物理效果。用户仍可通过普通 set 明确替换策略（会重置任务及历史）。

实际模型复现实验：node dev/experiments/world/npc-repair-live.mjs（仅在配置模型后显式运行；发送隔离合成任务，不发送个人世界或凭据，使用模型额度）。先制造真实观察失败，再检查模型选择、原图不变及真实恢复后的全部用户目标。
分级调度通过 config.scheduling 选择，不配置时仍使用公平轮询：

- 固定优先级：`{"kind":"priority","tier":"foreground"}`，tier 可为 foreground、normal、background。
- 距离分级：`{"kind":"distance","focusId":"agent_02","nearDistance":8,"farDistance":24}`。使用显式指定的受管焦点实体与角色的当前物理位置计算三维距离；近阈值以内为重点层，远阈值以内为常规层，其余为后台层。要求 0 <= nearDistance < farDistance <= 10000。配置时焦点须存在且不能是自己；焦点不存在、停用或姿态不可用时回退常规层。
- status 的 effectiveTier 返回当前等级。配置随世界保存；运行时的调度游标在恢复时重新初始化，不承诺跨 checkpoint 的逐决策回放。
- 全部策略共用每 tick 4 次决策上限，保持最多 8 个在途导航。三层竞争时每八个饱和配额包含重点 4、常规 2、后台 1、全局公平 1；没有可用角色的配额自动借用。公平配额针对持续可执行的角色，不能保证被预约、禁用或等待中的角色一定获服务。
- 这是决策频率分级，不是物理体休眠或降低物理步长。焦点位置只用于调度，不写入角色感知记忆；每次真实观察仍通过物理视线。intervalTicks 是最短决策间隔而非更新频率保证；后台密集时应按实际间隔配置记忆有效期。

**多角色支撑面交接与资源等待**

团队支持显式的支撑面介导交接。例：协调者的团队包含 send、receive 两个子任务。

```json
[
  {
    "id": "send",
    "candidates": ["porter_a"],
    "mission": {"kind": "mission", "goals": [
      {"id": "collect", "kind": "pickup", "targetId": "payload"},
      {"id": "deposit", "kind": "place", "targetId": "relay", "objectId": "payload", "surfaceId": "top", "dependsOn": ["collect"]}
    ]}
  },
  {
    "id": "receive",
    "candidates": ["porter_b"],
    "dependsOn": ["send"],
    "handoffFrom": "send",
    "mission": {"kind": "mission", "goals": [
      {"id": "receive_payload", "kind": "pickup", "targetId": "payload", "fromSupport": {"targetId": "relay", "surfaceId": "top"}}
    ]}
  }
]
```

- handoffFrom 指定直接依赖的交付任务。交付任务须有唯一终点 place；接收任务须有唯一根 pickup；两者载荷、支撑对象、明确 surfaceId 一致，候选角色不相交，每个交付任务至多一个明确接收任务。单角色 mission 也可单独使用 pickup.fromSupport。
- 不直接改持有者。交付先完成现有动态刚体、稳定状态、支撑几何和真实接触验收；接收开始及实际拾取转移前再次检查指定来源身份、支撑面、物理接触及运动状态。pickup 证据附 sourceSupport（targetId、surfaceId、contactVerified、position）；完成后仍检查实际持有者、运动学刚体、锚点误差。已完成来源证据是历史事件，删除旧交接站不会取消后续运输。
- 采用现有双端原子预约与真实接近/碰撞扫掠/放置机制，不预占整条物流链、不保证连续独占保管；第三方可能改变或取走物体，系统等待或拒绝，而不伪造交接成功。不是手对手力控抓握或任意物理约束移交。
- mission 仅当全部就绪目标都被真实资源阻塞才累计 resourceWait。独立就绪目标仍可运行；调度配额不足不算资源死锁。资源阻塞记录 reason、resourceId、可确认的 ownerId、ticks；连续 3600 个可运行模拟 tick（60 秒模拟时间）后终止该目标为 resource-timeout，不消耗物理动作尝试次数。普通资源释放后清除等待并继续；暂停/恢复不会凭壁钟增加等待。
- 只有所有就绪选择都在等待同一个实际载荷持有者、且这些等待构成有向循环，才标记 resource-deadlock，并记录 cycle；双端预约本身原子获取，没有半锁持有。检测不把多候选等待、导航拥堵、外部手动操作或调度延迟当作确定循环。终止冲突目标而不撤销外部预约、强制放下他人载荷或自动重新执行副作用。仍持有载荷时需要合法后续放置或人工处理。团队工作者长期忙碌/持有无关载荷时也有 3600 tick 等待上限；不承诺任意分布式死锁检测或全局资源最优分配。
- Studio 状态展示交接来源和资源等待，SDK 与 MCP 沿用 scene_npc set/preview/status；AI 规划提示可生成显式交接图，仍需原有只读预检和确认应用。resourceWait 随任务进度保存，持久化校验不是外部历史认证。增量 LLM 恢复不会自动重新打开资源超时/死锁或携带副作用。
**运行中本地自主恢复（显式启用，默认关闭）**

- mission/team 配置可显式设置 autoRepair:"local"。已有策略可通过 scene_npc request={operation:"set-auto-repair",actorId,enabled:true/false} 原位开关；需 expectedRevision，HTTP MCP 仍需 requestId。不重建任务图、不清空进度或历史；关闭只阻止后续自动规划，不回滚已经应用的辅助任务。普通策略替换仍有原先的重置语义。
- Studio 提供配置复选框和现有任务开关，状态显示已启用、等待导航就绪或需人工处理，自动恢复历史标记 strategy:"local"。AI 生成的普通计划仍默认确认式，不自动启用。
- 复用 terminal failed、空闲、无载荷、无预约、目标身份有效的既有恢复准入。每世界最多每 30 个可运行模拟 tick 执行一轮本地恢复扫描；最多 8 个候选，原到访最多 8 个原始终点，最坏 72 次直接路径查询；选择当前导航代价最小的合格候选，ID 稳定决胜。同步检查、构图与应用发生在同一模拟 tick，保留原目标、原参数、依赖、其他进度和真实验证规则。不运行外部模型、不发送世界信息。
- 导航未就绪时复用现有 ensureBuilt，世界仅跟踪一个当前构建作业；完成回调不写 NPC 状态。下一轮重新验证当前对象及失败状态。等待预算按每轮 30 tick 计，最多 20 轮（600 名义 tick；多角色排队可能延长实际等待）。无安全候选、构建失败或耗尽预算时停止，持久化 autoRecovery 的 review-required、repairCount、waitTicks 和 reason，不重复查询或调用模型。
- 自动与确认式恢复共用最多 3 次增量修复及每 mission 16 节点上限。人工成功应用恢复后清除停止记录；显式关闭再启用可重新评估当前失败，但不能重置已消耗的恢复预算。保存恢复保留启用状态、失败停止状态及自动恢复历史；不保证调度游标或 NavMesh 缓存确定性回放。
- 本地恢复使用明确授权的作者位置目录，不代表角色已经看到目标；不放宽视角、距离和物理证据。仅终止失败的安全非携带到访或 not-visible 观察，不强行打开阻挡物、不自动解决载荷死锁或重放关节/拾取/放置等副作用。不承诺任意障碍或目标可自动恢复。
**世界任务事件回放（World Event Replay，任务投影 v1）**

使用 scene_npc request={operation:"replay",action:"start"|"stop"|"read"}。显式开始记录，默认关闭；不改变世界编辑 revision，不进入编辑历史或要求 requestId。start 若已在记录则拒绝；停止后再次 start 替换旧记录，请先导出。read 未开启时返回 null。stop 在当前已提交 tick 采样最终任务状态并停止；read 仅返回现有归档副本。现有会话授权仍适用。

- 每个完成的模拟 tick 后，捕获受管 mission/team 根策略的规范化 config、任务/团队进度（真实物理完成证据、分配、失败和等待）、恢复历史、结果及 active 状态。团队工作者的子任务证据包含在协调者任务内，不重复保存工作者临时策略。只记录发生变化的角色投影，按 tick 与连续 seq 排列；同一个 tick 的变化是一个原子批次。无连续位姿流、未提交编辑、每条低层命令或 tick 内瞬态的完整记录。两次采样之间同 ID 的删除重建可能仅体现为状态变化，不能证明实体身份连续。
- agentscape.npc-replay v1：checkpoint（seq/tick/hash/actors/digest）、events（seq/tick/previousHash/hash/changes）、lastSeq/lastHash/dropped/status。change 为 {actorId,before:旧投影校验值,after:新投影或 null}。最多 256 个事件、2,000,000 序列化字符（非实际 JS 堆内存字节数），单检查点最多 500,000 字符；超限折叠旧事件到检查点，dropped 明示已不可逐事件读取的前缀；单状态过大停止为 capacity，保留此前可验证归档。记录异常停止为 capture-error，不阻断世界物理执行。
- 复用 foundation/TraceRecorder 的稳定序列化和 FNV-1a 校验函数，但不使用通用 trace 的截断负载。NpcReplayJournal.js 提供独立纯函数 verifyNpcReplay、replayNpcAt(archive,seq)、diffNpcReplay(archive,from,to)。校验检查点、序列、单调 tick、哈希链、变更前提、结尾及目标图/证据结构；不能证明外部日志真实性、抗主动篡改或完整历史未被重新生成（非加密签名）。已完成的物理证据为历史结果，不证明物体当前位置或当前视线。
- Studio → NPC → 世界任务事件回放：开始/停止/读取、选择起始与目标事件、历史任务投影及角色级前后差异、JSON 导出。历史浏览为只读，不修改当前场景，不执行历史动作。MCP 返回相同归档，SDK 类型提供 replay overload。
- 世界还原、环境替换及 Runtime 清理结束当前记录（world-boundary）；已停止归档仅保留在当前 Runtime 内存，完整会话销毁即丢失，需主动导出。不会自动嵌入世界存档；不支持跨恢复边界的连续确定性重演、全量场景状态或可恢复物理快照。
## 长任务与取放恢复

离线会话通过 session_status 和 action_execute 的返回值查询 actionBudget。动作和创作技能共享额度。

- 本地回环服务默认 unlimited 模式，动作不等待配额，limit、remaining 和 expiresAt 返回 null。used 和 totalUsed 均表示累计次数。断开客户端后，可用 session_status({}) 找回当前身份的离线会话。停止服务前请保存，空闲会话占用世界名额，结束后调用 session_close。
- 显式设置 AGENTSCAPE_ACTION_BUDGET_MODE=renewable 或 managerOptions.hostOptions.renewableActions=true 可启用 renewable 模式。每个世界的初始容量为 256，每 100 毫秒恢复一次额度，上限 256。余额耗尽时原请求等待下一次补充，沿用原世界、请求编号和超时。不要切换接口或重新提交。取消、会话关闭和超时会中断等待。
- 公网配置 AGENTSCAPE_PUBLIC_SERVICE=1 或 codeExecution.remote=true 强制使用 fixed 模式。私有部署也可设置 AGENTSCAPE_ACTION_BUDGET_MODE=fixed 或 managerOptions.hostOptions.renewableActions=false。固定模式下主机累计 256 次后仍拒绝新动作。提前在空手的稳定边界保存任务和世界，恢复后重新验证。
- 在 fixed 和 renewable 模式下，limit 为容量，used 为已消耗且尚未补回的数量，remaining 为当前余额。累计执行计数请读 totalUsed。waitCount 记录进入等待的次数。余额耗尽时 renewable 提供 retryAfterMs。幂等重放返回原始快照，最新余额请查 session_status。请求去重窗口仍为最近 256 条、最长五分钟，过期请求不要盲目重发。
- 显式设置 security.rate 和 managerOptions.ttlMs 可恢复本地请求限速与空闲回收。单动作步数和墙钟超时仍生效。反向代理对外提供服务时务必设置 AGENTSCAPE_PUBLIC_SERVICE=1。额度自动恢复不提供进程重启后的业务断点续跑。未解决记录超过 256 个不同请求后保留最近记录与缺失标记，no-unresolved 不会因淘汰而误通过。
- 运行 node apps/mcp-server/budget-probe.mjs 可在临时私有服务复测 150 次送杯和收杯，含第 257 次动作重放。此脚本不调用模型。

scene_apply.operations.items 与 scene_interact.interaction 通过 anyOf 声明具体参数。放置时若持物转向的扫掠检测受阻，运行时在同一预留中最多再尝试一次不同站位。previousAttempt 记录先前受阻的姿态。第二次仍失败时读取 stillHeld 和 reason 后重新规划。只有最终结果才表示放置是否成功。

可选的[常驻工作间宿主](./persistent-home.md)：客户端断开后完成有限的物理任务，重启后恢复上次已提交的场景。
