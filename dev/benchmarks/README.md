# AgentScape-Bench V0.1

最小可执行空间智能评测：三个固定任务、一套真实 MCP 工具、一套独立 Runtime 判分。无外部模型、在线资产生成或长期服务依赖。

## 运行

在仓库根目录安装现有依赖后：

```sh
node dev/benchmarks/benchmark.mjs --self-test
node dev/benchmarks/benchmark.mjs --reference
```

自测覆盖真实具身交互、空操作、编辑位置捷径，以及工具范围和终态冻结。参考执行是固定脚本，不代表任何 LLM 的成绩。报告记录 Git 基线/工作区是否有修改、逐项验收、工具调用轨迹和最终场景快照；score 仅计算 scoreCriteria 中明确声明的任务目标的完成比例，passed 要求全部目标及完整性检查通过。运行环境错误应独立报告，不能当作模型答错。

## 模型接入

Node.js 调用者可 import createBenchmark()，执行 describe() 获取任务描述与实际工具 schema，循环调用 call(name, args)，由可信评测宿主调用 finish()；finally 中调用 close()。

Python/Kaggle 适配可启动 `node dev/benchmarks/benchmark.mjs --stdio`，逐行输入 JSON，逐行读取响应：

```json
{"op":"describe"}
{"op":"call","name":"world_observe","args":{}}
{"op":"call","name":"approachAndInteract","args":{"actorId":"agent_01","targetId":"cabinet_01","action":"open"}}
{"op":"finish"}
```

finish 属于评测宿主，不是模型工具。仅对模型公开 describe 返回的工具，不公开进程、文件、评测规则或凭据。每次运行启动独立 localhost MCP 临时服务、随机身份凭据、单一会话和临时存储；关闭后释放。未开放任意代码执行、跨世界访问和资产生成。

默认任务 AS-EMB-001 为柜内取杯。使用 `--reference AS-EMB-002` 或 `--stdio AS-EMB-002` 选择开柜检查任务，验证开门动作、杯子仍在柜内及角色空手。未接入 Kaggle SDK、未测试真实 LLM、未增加程序化任务生成或视觉评分。正式发布需要固定 clean commit、模型版本、环境和预算，以及验证 Kaggle 的进程执行环境。

AS-EMB-003 使用 `--reference AS-EMB-003` 或 `--stdio AS-EMB-003`。该固定任务仅向模型提供 agent_hear 和 approachAndInteract，必须先听到报警声才能操作对应声源。判分同时检查听觉记录、开柜凭证、杯子位置及空手状态。


AS-EMB-002 / AS-EMB-003 v2 将历史开门动作回执与终态关节坐标分开判分；先开再关属于明确负例。新版分数不可直接与 v1 横向比较。
