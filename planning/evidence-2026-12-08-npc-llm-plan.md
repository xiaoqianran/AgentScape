# 2026-12-08 专项证据：LLM 原生任务图规划

基线 c9bfc7f8，PC2。延续 P1-07/P1-08 具身任务，未关闭十二项整体路线图。

## 实现

- 共享 NpcPlanCatalog 对象能力目录、结构化草案与源文片段校验。最多 128 个活跃受管实体（可导航角色优先）；每项最多 64 个声明关节动作和 32 个支撑面。仅输出必要作者信息；不是自主角色感知证据。
- Agent Host 新增只读 /plan-npc。复用 TaskModelClient 的配置、超时、取消、响应边界和模型接口；不连接 MCP 或调用 Agent 工具，无任意代码执行。与原 /run 共用并发互斥，Origin 限制与本机地址不变。完整性未确认/缺失源文关联/未解决需求不自动应用；未知目标/能力/依赖和无效模型响应失败关闭。原文引用不能证明语义完整性。
- Runtime scene_npc catalog、preview、apply-plan；目录与预检只读，应用须 expectedRevision，替换已有策略须显式允许，当前能力再次校验。编辑队列只读调用不触发提交。保留既有 set 契约。Studio 新增自然语言草案、原文覆盖及遗漏审查、显式应用按钮；世界切换及取消阻断旧草案。
- 本轮不增加未知世界自动探索、LLM 运行时重规划、交接、自动语义证明或确定性重放。目录提供已知作者位置，不能推断隐藏目标已被观察或坐标可达；执行仍由原 Runtime 物理证据验收。当前本机 Agent Host 模式，不承诺远程浏览器代理。

## 实际模型对照

隔离合成场景，原文：让 observer_01 实际观察 signal_01，确认观察成功后，再由 runner_01 到达坐标 (3,0,3)。

模型 nvidia/nemotron-3.5-super-vl-120b-a12b，使用已有 .env.local 配置；没有提交或打印凭据。第一次实际调用 5473 ms，产生正确两子任务、指定角色与依赖，但 complete=false，unresolved=[]。草案被标为 review-required，独立实验主动停止，未应用。失败退出还出现 Windows Node/libuv async handle 断言；本轮未修复底层退出异常。保留拒绝规则，没有把 false 强制改成 true。

仅修订提示词，区分自然语言到支持目标的翻译覆盖与未执行物理可行性，要求明确记录未覆盖条款；并拒绝意外 tool_calls。第二次真实模型调用 2583 ms，complete=true，无未解决需求，两项分别准确关联原文。独立用户目标 oracle 检查恰好两个子任务、明确角色、观察目标 ID、指定坐标与跨任务依赖（不单独使用模型生成目标作为评分）。确认草案生成前后无 NPC 策略变更，真实 preview/apply-plan 后执行 156 tick（模拟 2.6 s）。最终 team.completed，两个子任务均取得独立物理证据，无失败重试、无剩余预约；到达 [3.0996966362,0.0143227736,2.8504514694]，水平误差约 0.180 m，小于 0.3 m。真实观察 signal_01 成功后才允许 runner_01 行动。单一合成实验成功不等于广泛模型泛化；第一次拒绝也计入证据，不作为成功样本。

## 回归

14 个 Vitest 文件 139 项通过；包含原任务编译、Agent Host、NPC 协作/物流/存档/调度，新增 5 项模型规划与 HTTP 反例、1 项真实场景只读/过期版本/替换确认、1 项 Studio 命令队列隔离、实际 HTTP MCP catalog/preview/apply-plan。架构校验 1195 tasks、typecheck 通过。未运行全量 Vitest；PC2 共享工作树存在其他并行修改，提交时仅纳入本轮文件及 EditorCommandQueue 单独读路径 hunk。

Studio Playwright 1 项通过（真实 Chromium 中模型 HTTP 固定协议响应，review-required 禁用应用、draft 预检不改变策略、用户显式应用、同一 Canvas）。真实模型实验独立运行，不将浏览器固定协议测试冒充真实模型。Vite 仍有既有 bundle 大小及 Node externalized 警告。
