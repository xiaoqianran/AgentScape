# 档案馆探索 · 角色局部感知

运行 `npm run dev`，打开 `/examples/archive-search/`，或通过生产构建运行。页面随机确定两个标本的位置、目标及不透明 ID；可通过 `?seed=702` 重现。点击「连接本机 MCP」，给 Agent 传入自然语言目标与角色 ID `archive-visitor`；不要传入 seed、rubric 或全局对象表。

## 协议

`scene_perception({worldSessionId,actorIds:["archive-visitor"],view:"actor"})`：

- 当前观察：12 m 内、120° 水平 / 90° 垂直视场内，经物理射线验证可见的托管对象和具备注册物理体的原生组件。坐标是估计的 AABB 中心（世界坐标），标签来自语义注册，不是 RGB 图像识别。动作提示是已声明的能力，不是可执行或成功证明。
- 角色自己的位置、朝向、眼点、持有物；不返回遮挡对象、全局数量、射线/候选统计、其他角色的隐藏持有关系或 project read 状态。
- `lastSeen` 是每个角色独立的最多 64 条历史观察。离开视野后只返回 `lastSeenPosition`、`lastSeenTick`、`ageTicks` 与 `locationStatus:unconfirmed`，没有当前坐标、动作或仍存在的保证。即使物体在视野外移除，也不能借助删除事件获知真相；只有再次看到才刷新；自己的持有物是明确的自身状态，会清除该物体旧位置而不是仍指向旧架。重置/恢复模拟时清空，角色实例替换不会继承；不持久化。诊断查询不会写入记忆。
- `view:actor` 拒绝扩大半径/视场或 includeOccluded；默认 `diagnostic` 原协议保留。它并非 MCP 授权隔离，拥有场景管理权限的客户端仍可调用其他工具。探索评测只允许 actor view、导航动作、已观察的实体动作及 job 回执；验收员最后单独读完整状态。底层导航仍使用全局 Recast 导航网格。

墙体是实际物理环境，标本为动态刚体，架/交接台为固定物理支撑。任务要求找到正确标本、搬回大厅交接台，保留另一标本。独立验收检查两个真实支撑关系及释放状态，不能仅凭动作执行回执计分。

设计参考：[Unreal AI Perception](https://dev.epicgames.com/documentation/en-us/unreal-engine/ai-perception-in-unreal-engine) 将当前视觉和已知刺激分开；[Habitat](https://aihabitat.org/docs/concepts/) 将环境状态与角色传感器观察分开。本实现直接复用现有 WorldPerception、Recast、Rapier 和 Scene/MCP，不引入第二套感知或物理引擎。

边界：尚非 RGB/语音感知、受权限隔离的黑箱、时间连续不变量验证或多角色协作；没有自动探索控制器。测试固定策略与真实 Dot 操作分别记录。
