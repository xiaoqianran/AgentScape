# 水文观测站 / Canal station

一个独立的新场景，验证真实世界动作路径规划。不传送角色；渡台为有碰撞的运动学平台，演员通过 KCC 步行登台、移动、离台。取样键仅核验实体位移，不是化学传感模型。

```sh
npm run dev
# /examples/canal-station/?blocked=north-shuttle
```

点击“执行下一段”只执行当前规划的一段，不会自动完成整个任务。每段完成后重新观察。近侧堵塞时应该选择远侧渡台。到东岸按“取样”。

独立命令行工具（同一 SceneFacade，不依赖浏览器或远程 MCP 传输）：

```sh
node dev/benchmarks/canal-agent-console.mjs north-shuttle
```

逐行发送 JSON，例如：

```json
{"tool":"scene_observe","args":{"actor":"surveyor"}}
{"tool":"scene_navigation","args":{"actor":"surveyor","position":[1.5,0,12]}}
```

根据返回的 `actionRoute.recommendation` 发送 `scene_interact`，使用返回的 job ID 发送 `scene_job`，确认回执后重新观察，而不是预先写死动作顺序。发送 `{"tool":"close"}` 释放场景。实际 PC2 Dot 操作见 `docs/evidence/canal-dot-2026-12-23.json`。

## 真实远程 MCP 验收

在本机（`localhost` 或 `127.0.0.1`）打开观测站，点击「连接本机 MCP」。默认端口 39015；测试时可通过 `?mcpPort=...` 指定同机隔离 MCP 服务。使用现有 AgentDock 动态 MCP，调用 `studio_sessions_list` 找到 canal-station，显式传入其 worldSessionId。连接期间本地执行按钮禁用，维护挡块可以作为独立环境变化操作；界面显示实际角色位置、平台状态和按键行程，而不重复运行规划。MCP 断开或页面关闭会释放桥接会话。没有把 MCP Bearer Token 放到前端。

[实际 Dot 操作](../../docs/evidence/canal-dot-live-mcp-2026-12-23.json)：PC2 真实动态 MCP 31 次场景调用（4 observe、6 navigation、7 interact、14 job poll），7 个 Job 成功且 verified。第一次推荐 near，行走到入口后独立切换物理维护挡块，重新观察与规划后选择 far；取样键实测 74.999909 mm。两次横移各 93 个物理 tick。没有尝试强行执行旧路线；这是已知场景中的新障碍实验，并非完全盲测陌生世界。

同一生产 Chromium、独立临时 HTTP MCP 服务和官方 SDK 的确定性控制器对照也成功：正常路线 6 个验证 Job；插入相同维护阻挡后 7 个验证 Job。它也能完成任务，说明此次改道能力来自实时规划和验证机制，不能据此宣称 Dot 比确定性控制器更聪明。不同的 poll 次数不适合作为速度对比。

```sh
npx playwright test tests/browser/canal-live-mcp.spec.js
```
