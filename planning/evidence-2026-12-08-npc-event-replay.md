# 2026-12-08 专项证据：World Event Replay / NPC 任务投影 v1

基线 5c12ac92，PC2，延续 P2-11 与 P1-07/08。十二项总体路线图尚未结束。

## 实现边界

- 默认关闭，scene_npc replay start/stop/read 显式控制当前 Runtime 的内存记录；不改变世界编辑 revision/undo，不重演命令。Studio 历史选择、角色级前后差异及 JSON 导出；SDK 类型和 HTTP MCP 会话授权兼容。
- 复用 SimulationSession 已提交 tick 的 afterStep，在环境时间轴更新之后采样 canonical mission/team 根策略投影，任务配置、进度及原始验证证据、恢复历史完整保留。不重复保存团队临时工作者，不录连续位姿、低层动作、渲染、未提交编辑或 tick 内全部瞬态。stop 额外采样当前 tick；read 只读归档。无变化不产生事件；同一采样点角色变化原子成批。采样间同 ID 重建不能证明身份连续。
- 归档含滚动 checkpoint、连续 seq、单调 tick、前置投影校验值、后置投影、前后哈希链。复用 TraceRecorder 的 stable/FNV-1a 函数而非截断 payload。verifyNpcReplay/replayNpcAt/diffNpcReplay 独立重建并校验目标图与进度证据的结构关系。非加密签名，不认证外部历史真实性或当前物理终态。
- 最多 256 个事件和 2,000,000 序列化字符，单检查点 500,000 字符。超限折叠旧事件，dropped 明示丢失的逐事件前缀；过大投影停止 capacity，异常停止 capture-error，保留此前归档。此为序列化容量，不是实际堆内存占用或帧时承诺。
- 世界恢复/替换/清理停止为 world-boundary，继续记录需显式 start（替换旧归档）。归档不随世界存档持久化，关闭 Runtime 前应导出。不保证跨边界的连续历史、确定性物理重演或全世界状态恢复。

## 实证

- 5 个独立新增测试：原子新增/变更/删除及精确证据、250 轮随机状态变更滚动检查点与独立快照 oracle 逐保留序号对照、篡改/重排/截断/tail/语义证据错误拒绝、序列化容量边界、时钟倒退和会话重启隔离。
- 真实 Rapier/Recast：观察失败，原始目标和已完成到访证据保持；显式启用本地恢复后任务完成；历史失败点和完成点重建结果与实际任务进度一致，差异比较和停止不修改世界快照。
- 原真实双角色接力回归增加证据顺序 oracle：交付者 place 接触证据在接收者 sourceSupport pickup 前；持有时存档恢复结束旧记录，重新开始记录后最终交付的真实 place 证据一致。旧支撑站移除仍能完成任务。
- 真实 HTTP MCP 读取未开启记录、开启/停止、读取副本、跨会话拒绝；不增加编辑 revision。完整专项 25 个 Vitest 文件 203 项通过，architecture:validate（1195 tasks）及 typecheck 通过。未执行全量 Vitest。

- Studio 真实 Chromium 1 项通过：开始/停止记录、历史事件切换和角色差异展示，不修改当前世界。Vite 既有 bundle 与 Node externalized 警告仍在。
- 功能提交 31e9d0c2 独立 detached worktree（仅复用 node_modules）6 个关键 Vitest 文件 45 项及 typecheck 通过；45 项为专项重复复验，不叠加计数。
