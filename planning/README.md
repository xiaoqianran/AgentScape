# Planning

工程研究与验收方法见 [工程原则](engineering-principles.md)。性能、稳定性与任务完成情况以可复现证据为准。

全项目发展方向与近期排期建议见 [2026-12-02 发展计划](roadmap-2026-12-02.md)。计划把 22 个方向映射到现有任务、负责模块和验收样本。选型时可按方向查阅 [148 个 GitHub 仓库对照](github-atlas-2026-12-02.md)及[固定提交清单](github-sources-2026-12-02.json)。

项目目标与下一阶段路径建议见 [2026-11-12 重规划](replan-2026-11-12.md)。该文件用于收敛产品主线与验收顺序，不替代现行契约或 tasks.jsonl 的权威状态。

用户确认的下一代引擎方向与验收顺序见 [2026-12-23 引擎演进路线](engine-evolution-2026-12-23.md)。

关于引擎基础建设如何逐步支持角色自主选步、关节与受力控制、环境改造和技能传授，见 [2027-01-01 自由行动路线与多种 Jev 模型的协作](jev-realtime-control-2027-01-01.md)。长期方向已确认，模型分工、演进顺序与验证方法仍在讨论。

[实时控制技术审查](jev-control-technical-review-2027-01-01.md)用现有引擎对比了导航重发、多人改向、感知与抓取证据、居民策略的差异，并提出第一轮改造和停止条件。实验入口见[本地复现记录](evidence-2027-01-01-jev-control.md)。

[第一轮重构与验证](jev-movement-refactor-2027-01-01.md)记录了空手角色如何在原任务中改向、按候选接收异步选择，以及如何在配送站复现 33 组对照。当前入口仅供本地宿主实验。

## v2.0 执行基线

本轮 v2 决策优先于旧草案：JSON 是唯一规范格式；以 `AgentScape.open()` / SceneHandle 为公共目标，保留现有 Runtime 和四层目录。Scene Project、Asset Package、StylePack 分别版本化；Recipe 有界且声明式。目标能力尚不能当作已发布接口。

按 `V2-PR-01` 至 `V2-PR-09` 的任务依赖顺序验收。实际本机基线见 `planning/v2-baseline.json`。历史 READY 任务不是 v2 执行授权，原 ID 和状态保留；涉及多后端扩展、任意代码插件或 YAML 的历史提案不进入 v2 范围。`APP-SCENE-API-001` 保留为旧提案记录，其后续实施由 v2 依赖链管理，不重复执行。

当前维护以已确认的生产问题和用户需求为范围，不将历史 READY 批量转成开发任务。相关修改复用现有定向测试；提交前按影响范围执行一次标准 npm run check（已含架构和 MCP 单测），涉及浏览器行为再运行相关已有浏览器用例，涉及 SDK 分发再验收安装后的公开契约。不重复执行已包含的测试集合。check 与 browser 都会写 dist，必须串行执行。真实 Provider 与 Docker 集成证据单列，不把默认跳过当作通过。

当前实现与限制见 [v1 契约](public-contracts-v1.md)。本机验收见 v2-baseline.json 和 v2-pr02～08-acceptance.json；发布准备与外部验收边界见 [发布清单](../docs/v2-release.md)。任务状态仍以 tasks.jsonl 为准。

每条任务只有一份权威记录，放在其主要所有者的 tasks.jsonl。planning/tasks.jsonl 只保留跨模块、仓库和集成任务，不是模块任务的副本。

## 文件发现

dev/planning.mjs 读取 planning/tasks.jsonl、application/tasks.jsonl，以及 modules、apps、sdk、services 的直接子目录中的 tasks.jsonl。不会扫描 node_modules、构建产物或更深层的副本。

```sh
npm run planning:validate
npm run planning:list
npm run planning:ready
```

聚合输出为 { source, task }，source 是原文件路径。Planning UI 应使用同一个读取接口；编辑时写回 source，而不是生成另一份总表。

## 字段

稳定字段顺序：id、type、title、status、priority、path、depends、files、criteria。保留既有可选 owner/evidence，不要求新增字段。

- id：全项目唯一、迁移或换分类时不变。
- type：feat/fix/refactor/perf/test/docs/build/ci/chore/revert/research。
- title：明确可观察的结果。
- status：保留现有 READY/IN_PROGRESS/BLOCKED/DISCOVERY/DEFERRED/DONE；也接受 TODO。此次迁移不批量修改原状态。
- priority：P0–P3。
- path：能力分类，不随源码目录迁移而改写。
- depends：全项目任务 ID，可跨文件。
- files：仓库根目录相对路径；未知位置留空。
- criteria：验收条件。

Ready Queue 是状态为 READY 或 TODO 且所有依赖都 DONE 的任务。不是简单筛选 READY。

读取时检查格式、全局 ID、依赖缺失和环。未来编辑器保存必须检查读取版本、串行化写入并原子替换，防止覆盖其他编辑者。当前提供读取与校验 CLI，没有宣称 UI 编辑已经实现。

## 归属

领域改进归模块，跨领域产品用例归 application，UI/HTTP 入口归 apps，SDK/独立服务就近维护。一次任务只选一个主要所有者，协作关系用 depends 表达。

现有 1152 条任务全部保留原 ID、状态、分类和依赖，仅拆分存放并更新 files。README 不再维护第二份任务进度。

## v2 扩展研究（2026-11-30）

- [开源源码研究与功能扩展蓝图](v2-expansion-research-2026-11-30.md)；[固定源码提交清单](v2-expansion-sources-2026-11-30.json)。CNB 研究基线为 `642f3ce`，PC2 接收基线为 `193e9c5`（开放世界实验已提交）。
- 采用 `V2-EXP-*` 跨模块集成里程碑；具体领域任务在实施前核对现有 owner 的任务，复用已有 ID，不建立平行任务库。研究原稿中的 `source-manifest.json` 指上述清单，原阶段编号为研究顺序，不替代现有 M0–M7 或 V2-PR-01–09。
- 已批准按依赖和门禁逐步实施；[本轮实施与剩余能力](v2-expansion-progress-2026-11-30.md)、[CPU 实测基线](v2-expansion-cpu-baseline-2026-11-30.json)。研究建议不代表所有功能已实现或第三方依赖已批准。`V2-PR-09` 继续按原发布门禁执行，不因扩展研究阻塞或自动完成。扩展发布候选另设门禁，版本号待发布决策。
- 新任务验收状态以 `tasks.jsonl` 为准；CPU 专项性能数据已记录；真实多世界开放实验、硬件浏览器性能与第三方集成验收仍待执行。
