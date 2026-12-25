# World Operation Protocol v1

目标：多种调用方式编辑同一个世界，而不是为 CLI、MCP 或 SDK 再建一个世界。
此页描述已落地的远程操作切面，不承诺 AgentScape 3.0 已完整发布。

## 使用约定

```json
{"version":1,"operation":"object.create","params":{"id":"demoCup","asset":"builtin://cup","position":[2,1,2]},"worldSessionId":"d68f3852-f95e-447d-a723-77ca10054975","requestId":"ee8b8443-f04d-4f11-bc2c-b7cb83d17b61","expectedRevision":4}
```

`worldSessionId` 从自己的会话取得；`expectedRevision` 从同一世界的新鲜查询取得，不要写死。操作列表由 `application/scene/WorldOperationProtocol.js` 按调用者可见的底层工具生成。协议不会自己选择身份、建立会话或绕过原始输入校验。底层会话、权限、项目绑定、取消信号、预算及重放窗口仍由宿主执行。

| 操作 | 底层入口 | 注意 |
|---|---|---|
| object.create / setTransform / remove | scene_apply | 每次一项；UUID requestId 必填，支持 expectedRevision。create 使用内置或已发布引用；setTransform 是完整姿态替换，不是部分更新。|
| scene.batch | scene_apply | 1–32 operations，requestId 必填、expectedRevision 可选；完整输入先校验，但域内后续失败不自动回滚，保留 applied、failed、notRun、revision。拒绝 atomic 字段。|
| scene.transformTransaction | scene_transform_transaction | 2–16 个不重复的托管对象，只改位置、可选旋转。仅私有离线世界；会话、requestId 和 expectedRevision 必填。一次提交或整组回滚。|
| history.status / undo / redo | scene_history | status 只读；undo/redo 需 requestId，支持 expectedRevision；成功返回 value.applied 与新 revision，未发生撤销不等于已修改。|
| object.inspect / query.objects | scene_observe | 单目标或分页。分页默认 50 个，查询总版本与该页数据来自同一次读取。不要把跨页读当快照。|
| world.list / status / create / close | session_status / create / close | 管理自己的离线世界。list/create 不带会话 ID，status/close 要求显式 ID；create 在服务端声明可选 requestId 且使用固定 UUID 时支持有界重放（见下文），断线后不能盲重试。|
| world.revisions | scene_revision_read | 只读、显式 headless 会话；按游标分页返回被记录的管理修订失效通知，窗口或身份不符则要求重读快照；不是对象差量、物理帧或任务事件。|
| physics.inspect | scene_physics_inspect | 显式世界；只读实际刚体根姿态及求解器运动，纯视觉模型只提供 transform-state（不是物理验证）。|
| navigation.preview / diagnose | scene_navigation_preview / scene_navigation | 显式世界；查询真实导航，不移动、不预留路线；推荐动作仍需验证。|
| navigation.move | scene_interact | 显式世界、requestId 与 expectedRevision 必填；进入任务时校验管理修订，返回任务 ID，实际到达需查 task.status 与 verification。|
| world.save / restore | world_save / world_restore | 存档 ID 受所有者隔离。恢复要新 requestId，不带旧会话 ID；恢复为新世界，不搬运历史动作证明。|
| scene.verify | scene_verify | 读回真实验收 criteria 结果；ok 表示成功完成查询，verification.status 才区分通过/未通过，未通过不是传输错误。|
| simulation.step | scene_npc（step） | 显式世界会话，1–600 固定时步，需 requestId，可校验 expectedRevision。读取 data.value.advanced；可能推进 NPC 与环境等共享模拟，不是物理验收，不控制 Studio 播放。|
| commerce.status / mutate | scene_commerce | 显式世界。status 无 requestId；mutate 按原始命令 schema 区分写入，需 UUID requestId，可校验 expectedRevision。库存/订单收据不等于真实取放验证。仅 owner catalog，角色端点不可调用。|
| asset.list / inspect | asset_list / asset_inspect | owner-scoped 元数据分页和查看，不接收 includeSource，不扩大读取源码的权限。|
| scene.save | scene_save | inline 返回小型包；world-file 返回受权限保护的文件引用，仅显式离线会话可用。两者都不是 world.save 的存档 ID。|
| scene.interact / task.status / task.cancel | scene_interact / scene_job / scene_cancel | 动作用原有交互 schema 和 requestId；按 jobId 查终态。task.status 可成功读到 failed/cancelled/quarantined，顶层 ok 表示查询成功，实际任务结果以 data.status 和 verification 为准。task.cancel 返回 cancellationRequested 和当前状态，已终态请求不再次执行，不表示任务已经停止。不存在的 job 或无权访问仍为错误。|

结果为 `{version, operation, ok, data?, error?}`，回显通过校验的请求 ID；世界修订、mutation、verification **仅在底层返回时**提到外层。错误码保持有界，不返回内部异常堆栈。成功读取和受理任务均不意味着验证通过；必须查看终态、验证状态及证据对象。编辑返回业务失败时仍保留原始部分执行信息。只在支持重放的操作上用同一个 requestId、相同参数重试；窗口受时间、容量和会话生命周期限制。

## 从发现到调用：同一扇柜门

授权的世界所有者可用 `object.inspect({id, actor})` 读取角色视角下的可用能力，等同于 MCP 的 `scene_observe({target:id, actor})` 或 CLI 的 `agentscape inspect <id> --actor <actor> --world <uuid>`。这里的 actor 用于计算能否靠近和操作，不是登录身份，也不改变工具权限。

提交前从同一世界读取管理修订（例如 `query.objects({limit:1})` 的 revision），再发现能力；如修订已变化，重新观察，不盲重试。Node 和 Python 均用 `execute("scene.interact", {interaction: ...})`，分别传入选项 `expectedRevision` / `expected_revision`；MCP 使用 `scene_interact` 的 `expectedRevision`，CLI 使用 `agentscape scene interact --stdin --expected-revision N`。旧客户端可继续省略修订。用发现的 `source`、`partName` 和 `name` 构造 `action:"invoke"`，不要用名称猜测权限。返回的 running 任务 ID 只表示已受理；等到 `task.status` 的终态再检查 verification。修订不追踪每个物理帧，不能保证动作最终成功。

## 离线姿态事务

姿态事务参数为 `{"transforms":[{"id":"cup_01","transform":{"position":[2,1,2]}},{"id":"table_01","transform":{"position":[4,0,3]}}]}`。省略 quaternion 时保留现有旋转，始终保留缩放；不接受新增、删除、资产编译、原生 Studio 对象、持有中的物体或物理动作。实际变更产生一次修订和一条撤销记录；失败时只有明确收到 `data.value.rolledBack:true` 与 `mutation:"none"` 才证明已完成回滚，修订不变。断线、取消、超时不等于已回滚。事务限制 MCP 中途读取，并将 `object.transformed` 及导航失效延迟到成功提交后；不承诺所有内部事件或渲染帧级隔离。物理回滚覆盖现有可移植刚体状态，不宣称求解器内部缓存一致。完成或回滚结果可在当前会话的有限重放窗口内用同一请求 ID 和参数查询，不重新执行。

## 为什么没有新增一个 Runtime

- `WorldRuntime` 管理互斥、修订、历史与场景命令；`SceneFacade` 和 `SceneEditService` 已将编辑与核验集中在 Runtime 上。适配层只翻译请求，不再次修改对象。
- `SkillRegistry` 仍负责已有 Skill 的输入校验和执行结果；`AgentTools` 仍是它的入口。不是每个内部 Skill 都适合向远程身份公开。
- 原生 SDK 的 Three.js 每帧更新走本地引用。此协议用于跨进程的命令和读回，不会把每帧渲染变成网络往返。
- `scene_apply` 的多项写入有可能部分完成，不是通用原子批处理；`withEditBatch` 的互斥和合并更新也不等于任意命令可回滚。例如 prefab.instantiate 的固定资产组在既有 WorldRuntime.mutate 内按一条事务安装，失败按该路径撤回；这是特定支持的操作，不可据此宣称任意 scene.batch 原子。原 prefab 的事务、历史和存档机制各自保留。

## 3.0 的 12 项验收（此切面）

| 阶段 | 仓库已有 / 本次覆盖 | 不应据此宣称 |
|---|---|---|
| 0 审计 | 已区分原生对象、Runtime、Skill、Scene 与传输适配的职责 | 所有历史接口已去重 |
| 1 操作协议 | 共享请求、30 项可发现映射、严格 schema、错误与证据 | 所有旧工具都已迁移 |
| 2 Runtime | 真实编辑、交互与保存仍走同一现有处理器 | 原生帧循环也必须走协议 |
| 3 SDK | 既有 NativeObjectScene 和 native-object-sdk 回归 | 新 SDK 发布或所有原生对象均可远程编辑 |
| 4 Client | Node/Python 客户端；headless 管理修订有界恢复与 [实时推送](world-revision-streams.md) | 任意写入安全重试、永久事件日志或 Studio 完整事件流 |
| 5 CLI | 可由命令行复用相同协议，CLI 行为单独验收 | 参数和帮助文案本身即代表端到端通过 |
| 6 MCP | 可复用原 session / scene 路径与权限；动作受理与最终验证分开 | 所有 agent/profile 都能使用 owner 操作 |
| 7 性能 | 复用分页查询与已有 scene-scale / native-object-sdk 测试 | 本切面重新测得万级对象帧率 |
| 8 事务与持久化 | 场景编辑修订冲突、幂等、批量部分失败、历史撤销重做、存档恢复、inline/world-file | 任意批处理原子性、跨重启永久幂等 |
| 9 Headless | 无 UI 启动真实服务和世界，经过 HTTP 读写 | 无头结果等于浏览器画面或硬件 GPU 性能 |
| 10 插件和资产 | 复用现有资产引用、注册和权限边界 | 通用第三方插件热卸载或任意代码可信 |
| 11 文档与发布 | 本页和回归覆盖该切面，可从源码复验 | 已发布 npm、部署到生产或全流程已毕业 |

复验：`node node_modules/vitest/vitest.mjs run tests/contracts/world-operation-protocol.test.js`。该测试使用临时私有目录与两种真实身份，经过已认证的 MCP 工具及无头 Runtime；另需运行 CLI/新 MCP 入口的集成验收。

### Explicit creation and reliable retries

- Current servers advertise `supportsOptionalRequestId: true` for `world.create`. The original requestId catalog value remains unchanged for older v1 clients. A supplied UUID replays the same owner's in-flight or still-live creation (the live map is bounded by the session and request limits, and another owner's failed requests cannot evict it). Closed/failed tombstones use a separate bounded window (256 settled records / five minutes, evictable under pressure). After a closed world, a retained creation ID reports `SESSION_NOT_FOUND`; it does not create a replacement. Persist the UUID before issuing the request; without it legacy creation is not idempotent. Do not reuse expired IDs to retry ambiguous requests. New Node and Python clients generate a UUID if omitted; the error preserves it for explicit recovery.
- `client.prepareUpdate(world,id,changes)` reads the current managed revision and returns a JSON-serializable `object.patchTransform` envelope containing only changed fields. The owner-only, headless patch resolves unspecified position and quaternion from the current physics solver and scale from the live managed object under the session lock. Managed revisions do not track physics ticks; partial updates must not replay a stale full pose. Old servers or Studio require explicit `allowLegacyFullTransform:true` (Python `allow_legacy_full_transform=True`, CLI `--legacy-full-transform`) to use the old full-transform overwrite, which cannot protect physics frames. Persist it before dispatching `client.execute(plan.operation,plan.params,plan.options)`; retry the exact envelope, not another shorthand update. No automatic write replay.
- `client.waitTask(world,jobId,{timeoutMs,pollMs,signal})`, `agentscape task wait`, and Python `wait_task` wait for a terminal receipt, including failure/cancellation; verify result evidence separately. A cancelled or timed-out local wait does not cancel the server task. Use `task.cancel` explicitly.
- Invalid operation parameters report up to 16 structured schema issue codes and bounded field paths; unknown dictionary paths are masked (`*`). Values and arbitrary keys are omitted.
- Local MCP defaults to no idle expiry as before. Set `AGENTSCAPE_MCP_IDLE_TTL_MS` (1000–86400000) explicitly to expire idle worlds; active mutations remain protected, ordinary authorized reads refresh the lease, and passive revision watches do not keep it alive. Public service defaults remain unchanged.
