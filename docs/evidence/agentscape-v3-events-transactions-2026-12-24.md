# AgentScape 3.0 第三轮：修订恢复与姿态事务

基于已全部通过远程验证的 main `f02c5021`。Astra、Sol 分支独立实施并交叉审查；使用原 WorldRuntime、SceneFacade、SessionManager、CommandHistory 与既有权限体系，未新增发布包或外部依赖。

## 已实现

- `world.revisions` / `scene_revision_read`：仅已认证、显式 headless 会话。权威管理修订递增出口进入惰性、有界的 128 项失效日志。分页、跨会话/未来游标、历史缺口、窗口溢出与隔离/销毁会话均有明确结果。首次读或缺历史返回 snapshot-required，重新观察后从完成的快照 revision 继续。SDK `client.revisions` 对回包的身份、连续性、上下界和进度做严格校验；CLI `world revisions`、`world snapshot` 亦可用。不是持续推送，不包含对象差量或每帧物理状态。
- `scene.transformTransaction` / `scene_transform_transaction`：仅 headless、2–16 个不同托管对象的位置与可选旋转，必须有明确世界、expectedRevision、requestId；不支持 scale、资源/资产替换、native Studio 编辑、物理交互或进行中的模拟。复用一次 WorldRuntime.mutate 与一次 history commit。收到 `rolledBack:true` 和 `mutation:none` 表示已确认回滚（取消/超时/断线可能结果不确定，须先读状态）；旧 `scene.batch` 仍保留部分提交语义。CLI `scene transaction --stdin --expected-revision N` 和 Node `client.transformTransaction` 复用统一契约。
- 交叉审查修正：隔离 Runtime 即使 revision 未变也拒绝读；姿态事务失败不触发导航版本、状态和定时器失效，成功提交后才安排导航与发布 object.transformed 通知。不声称任意 Runtime 内部事件、渲染或资源编辑都原子。
- 完整 owner MCP 62 项工具、25 项统一操作；scene-only 21 项操作，Agent/actor/project 仍沿用原授权边界。

## 已验收的真实证据

- 真实 HTTP：断连后重认证、游标分页连续、其他 owner 拒绝；129 次真实 undo/redo 驱逐窗口、关闭、存档恢复新会话和 TTL 回收、隔离世界无虚假空页；旁路修订缺失 fail-closed。
- 真实事务：第二项无效前第一项确实写入；失败后原 Object3D、Manifest、physics body 身份、可移植物理快照、场景对象、history、revision、导航状态均验证保持。成功仅一条历史记录及一项 revision，原 requestId 重放不会再次改动，换参数被拒绝；一次 undo 恢复前状态。
- 真实 CLI 与 Node：初始化游标、分页快照、提交事务、重放结果、读取同一修订通知、失败事务和版本判断。
- 完整离线 Vitest（`660b8ad2`）：639 个文件全部通过，3365 passed / 4 skipped / 0 failed，3369 项；保留原先两项在线外部服务测试排除。仓库/域/收敛/资产验证、world viability、根及两个 SDK 类型检查均通过。

- 最终额外的客户端畸形回包断言通过；7 个相关文件 15/15。Core、Engine、Studio 实际构建、npm pack 边界与 Core 离线独立安装全部通过（9 / 678 / 465 文件）。Engine 构建后的真实 MCP 进程验证 25 个统一操作、62 个工具，姿态事务一次提交、revision 增加 1、只读回一条失效记录，关闭会话成功。

[操作协议](../architecture/world-operation-protocol.md) · [恢复契约](../architecture/world-reconnection.md) · [Engine 使用指南](../../sdk/engine/README.md)
