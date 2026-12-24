# AgentScape 3.0 第二轮：恢复与固定时步（2026-12-24）

基于第一轮验收提交 `b850a4fe`。Astra 与 Sol 独立实施并相互审查；没有新增运行时、独立数据源或额外依赖。

- `client.snapshot(worldSessionId)`：重新授权后显式恢复原 headless 会话的对象投影，校验身份、同页 revision/total/offset、跨页唯一 ID，变更则丢弃整次读取并有界重试。拒绝未经确认的 Studio runtime（同 session 可能切换项目，revision 也可能重置）。不自动重发写入、不冒充物理或帧级原子快照、不是历史事件补发。详见 [恢复契约](../architecture/world-reconnection.md)。
- `agentscape simulate step --steps 1–600`：V1 `simulation.step` 复用原 `scene_npc` 与真实 shared fixed tick，不新增权限。requestId 精确回放不再推进；revision 冲突、跨 owner、越界均拒绝。读取真实 advanced，部分推进不伪造完成或物理验收。全 owner 23 项 V1，scene-only 19 项，原 MCP 工具数不变。Studio 播放时间线仍是独立能力。
- 交叉审核发现 Studio 同一认证连接更换 Runtime 的风险；增加同 revision/total 的不同 projectBinding 测试与 headless status 授权检查，拒绝普通 Studio 未能证明身份的快照。

## 本地证据

- 合并两项核心实现的 `6b8c0572`：636 个文件、3361 passed / 4 skipped / 0 failed；离线套件与第一轮同样排除两个外部在线服务文件。
- 最终快照边界修复 `604f3590`：6 个相关真实 HTTP、CLI、契约和包边界文件 18/18，通过 Engine TypeScript 和实际 Engine 构建。之前全仓统计属于 `6b8c0572`。
- 不承诺通用事务、任意实时事件恢复、Studio 跨 Runtime 历史补发、任意物理 setter 或 npm 新版本发布。
