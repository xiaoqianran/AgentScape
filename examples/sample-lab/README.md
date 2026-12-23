# 样品登记站：从自然语言到独立物理验收

这是一组可复现的具身 Agent 任务，而不是写死的动作序列。它复用已有 Recast、Rapier、native carry、Scene Job、ProjectCapabilities、WorldAcceptance 与 Studio Live Bridge。没有新增推理服务或另一套物理引擎。

## 使用

```sh
npm run dev
# /examples/sample-lab/
# 可复现固定任务: /examples/sample-lab/?seed=596013926
```

默认从浏览器随机生成种子。样品标签、两侧存放位置、登记台位置以及被要求处理的一件样品和一台仪器均由种子确定，实体 ID 不是任务词语。显示的目标是自然语言，不包含实体 ID、动作清单或评分规则。

本机点击「连接本机 MCP」，使用 `studio_sessions_list` 找到 sample-lab 会话，显式传入该 worldSessionId。Agent 只使用 scene_observe / scene_navigation / scene_interact / scene_job / scene_verify，不用编辑变换来伪造完成。界面「独立验收」基于开场固定的 rubric；Agent 可以自行将自然语言翻译成自己的验收条件，最后与独立 rubric 比对。

登记键只在样品实际稳定支撑于本台且角色到达操作位置后可执行。真实运动学按键位移 75 mm；样品搬运是单锚点 KCC 碰撞检测、实际释放与 Rapier 支撑接触，不宣称力控抓握，也不模拟真正的化学、光学或计量读数。

## 独立评分

1. 正确样品实际支撑于指定登记台表面。
2. 指定登记台记录的是正确的样品 ID。
3. 登记动作存在独立 verified 回执。
4. 其他样品仍实际支撑于原存放架。
5. 其他登记台未登记。
6. 指定样品已经释放，不在角色手上。

这些是**当前终态 + 验证回执**的检查，不是连续轨迹监控；若有故意先移动无关对象再恢复，终态关系本身不能证明从未移动。本次实际调用记录可审计无关对象是否被操作。测试包含错样品成功完成物理登记但最终评分失败的负例。

## 真实数据

[PC2 Dot MCP 操作 trace](../../docs/evidence/sample-lab-dot-2026-12-23.json)：随机种子 596013926，金标样品 → 光学登记台。实际观察后分解任务，17 个 MCP 调用、四个 verified Job（拾取、带物放置、导航、登记）。独立 rubric 从 3/6 到 6/6，自身通过 MCP 构建的验收同样 6/6。没有修改编辑坐标，完成后断开会话。一次实测只证明本实例，不能作为未知世界泛化成功率。

Headless 测试覆盖两种目标样品 × 两种登记台 × 同/跨通道布局，共八个真实物理任务实例，以及错误样品负例。生产 Chromium 和隔离真实 HTTP MCP 又验证一次固定种子的完整任务。Lab 本身是已知工程场景族，随机任务在 Agent 调用前固定；不是安全沙箱或双盲通用智力评测。
