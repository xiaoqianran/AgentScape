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
