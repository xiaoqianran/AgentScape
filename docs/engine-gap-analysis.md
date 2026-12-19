# 引擎缺口分析 · 2026-12-15

本文记录 2026-12-15 对 AgentScape 当前状态的一次实查：文档自己的说法、台账与门禁的实测数字、缺口排序，以及构造好引擎的三层原则。它是 L0 现状摘要，不替代 [目标架构](architecture/target-architecture.md) 与 [长期计划](long-term-plan.md)；结论随证据更新，过期即改。

## 实查基线

基线提交 `d0cc6818`（main）。2026-12-15 在 PC2 工作树实跑：

| 检查 | 结果 |
| --- | --- |
| `npm run architecture:validate` | 通过（exit=0） |
| `npm run typecheck` | 通过（exit=0） |
| `npm run test:runtime` | 8 文件 61 项全过 |
| `node dev/benchmarks/benchmark.mjs --self-test` | passed；布局 a/b 两个布局的正例通过，负例（empty/shortcut/reclosed/target-removed/guess）均正确判失败 |
| Bench 参考任务 AS-EMB-001/002/003 | 逐项 passed，score 均为 1 |

仅代表本地固定脚本与证据逻辑。独立作者、真实模型、干净发布包、GPU 长测仍待取证，与长期计划的自述一致。

## 文档自己的说法

- 定位：基于 Three.js 的面向能力的模块化单体。内核契约五条——实体身份与生命周期、每实体根节点只有一个变换写入者、所有入口走同一事务入口、四个时间域分开（Simulation 固定 60Hz / Presentation / Audio / Wall）、存档按内容哈希寻址且扩展带版本。
- 主指标：独立交接成功率。另一人或 AI 无作者协助恢复工程、发现动作、取得本次验证回执并通过终态与完整性检查。
- 明确暂缓：通用建模器、公共世界市场、万人在线、模型训练。多人协作、市场、WebXR 现阶段是负资产，不做。
- 自述短板：语义识别实测弱（冻结词表后匿名茶水间命中 1/6、采纳 0）；原生 Three.js 项目保存/导出未实现；首次使用者、真实模型、干净安装、跨设备交接证据空白。

## 台账审计（2026-12-15 实测）

`planning:list` 共 1195 条：DONE 279、READY 870、DISCOVERY 25、BLOCKED 13、TODO 5、IN_PROGRESS 2、DEFERRED 1。

- READY 中 P1 占 833 条、P0 20 条、P2 17 条。优先级已失去区分度，READY 记录的是"想到的事"，不是"排好的事"。
- READY 来源集中：modules/world 494、apps/studio 113、modules/asset 76、sdk/python 61。
- IN_PROGRESS 仅两条且都是对的：V2-PR-09 开源发布门槛、V2-EXP-BASE 扩展能力性能与兼容性基线。
- 处置已执行（2026-12-15）：保留规则为 P0，或被至少 2 条未完成任务依赖的关键节点，共保留 READY 59 条；其余 811 条降级 DISCOVERY 并打 `triage: 2026-12-15-ready-downgrade` 标记，可按标记批量恢复。执行后 READY 59、DISCOVERY 836、依赖已满足可立即开工 35 条（原 667），`planning:validate` 通过。优先级字段保留原值供重新晋升时参考；新任务默认 DISCOVERY，晋升 READY 需能排进当前季度。

## 缺口排序

1. **外部证据空白。** 引擎内部已完整（事务、回滚、隔离、独立验证、负例 Bench），但 5 位首次使用者、真实模型评测、干净机器安装、跨设备/跨版本交接都还没跑。引擎成色由陌生人能否接手决定，这正是主指标所在。
2. **语义理解是命门。**（2026-12-15 已落地修正模板闭环：修正按结构指纹沉淀、同结构实例 inspect 给建议、仍走 preview/apply；自动推断置信度本身未变。） "一切可交互"的前提是任意 GLB 能推断部件、关节与可供性。prepare/screen/add 流程方向对，但自动推断置信度低，资产规模被人工修正成本卡住。缺低成本人机纠正闭环：修正一次沉淀为可复用契约，同类资产下次自动套用。
3. **性能与规模只有设计、没有门禁数字。** P95 预算、8 小时 soak、100 次开关世界查残留都写在计划里，未变成 CI 能红能绿的数字。渲染侧（Gaussian LOD、GPU meshlets、WebGPU 后处理）已豪华，核心交互帧预算需要同等硬度的证据。性能是预算制，不是感觉制。
4. **确定性重放不完整。** 固定步长与 NPC replay journal 已有，但"同种子 + 同输入日志 → 同结果"的跨机器重放未成为 Bench 地基。没有它，模型对照公平性与失败复现都弱一截。
5. **台账膨胀。** 见上节。870 条 READY 持续稀释主线。
6. **文档漂移与大文件。** 架构文档步进顺序漏 NPC/Animation/Thermal 三步、Spatial 依赖说法与构造器注入不符；PhysicsSystem 89.5KB、InteractionSystem 58.2KB 占 systems 目录一半以上，Physics 尚无 Interaction 那样的子运行时拆分。

## 好引擎的三层原则

- **内核层回答"什么是真的"**：身份、时钟、mutation 事务、证据。要小、要冻、要无聊。Truth Owner + mutate 回滚 + 独立验证是本项目最值钱的部分，任何新功能不许绕过它直接改世界。
- **领域层回答"世界能做什么"**：物理、导航、交互、热学、音频等系统通过能力注册接入，拥有自己的求解器与资源，互相只用实体 ID、只读查询、命令、提交事件协作。新增领域先答：它防的是哪次真实失败？答不上来不加。
- **宿主层回答"谁在看、谁在操作"**：Studio、SDK、MCP、Headless 都是可替换宿主，共享同一判定规则。渲染权归宿主，真相权归内核——守住这条线，引擎才能嵌进别人的项目。

三条纪律：观察与修改分离（observe 只读、affordance 现算不缓存）；验证独立于执行（执行者不给自己发合格证，负例与正例同等重要）；预算制（依赖预算守 core 瘦身、性能预算用 P95 数字、复杂度预算用"第二个真实消费者出现才扩 API"）。

## 下一步顺序

首次使用者证据 → 语义纠正闭环 → 性能门禁进 CI → 确定性重放 → 台账砍到真实可排期量 → 其余。与长期计划首季度表一致，仅把台账治理与性能门禁提前为并行项。

## 附录：与 UE 20 子系统对照（2026-12-15）

总判断：AgentScape 已有引擎骨架，但重心与 UE 不同——UE 服务"人看得爽"，AgentScape 服务"AI 操作得对、且能证明"。对照表中缺的许多项恰恰是不该补的。

| UE 子系统 | AgentScape 现状 | 判定 |
| --- | --- | --- |
| 渲染 | Three.js + WebGPU 后处理、Gaussian LOD、GPU meshlets | 有，够用 |
| 物理 | Rapier 默认/Jolt 可选，深契约后端抽象 | 有，强项 |
| 动画 | AnimationSystem（骨骼、状态切换、crossfade） | 部分：无 IK/retarget/motion matching |
| 几何 | 资产编译管线（凸包、碰撞体生成、部件分割、glTF 处理） | 部分：无 CSG/减面/remesh 编辑 |
| 光照 | HDRI + StylePack，无动态 GI | 弱，非定位所需 |
| 虚拟几何 | Gaussian 流送 + meshlets + 视觉分块 | 部分，方向对 |
| 导航 | Recast + 动态障碍 + 反事实可达分析 | 有，强项 |
| AI | NPC 系统、任务/感知/修复、Agent 宿主、MCP | 有，差异化核心 |
| 实体管理 | ObjectStore + EntityCapabilityRegistry，非 ECS | 部分：够用，未到 MassEntity 规模 |
| 粒子 | extras/particles 基础层 | 弱 |
| 音频 | AudioSystem + 乐器、空间音频、时间轴编排 | 有 |
| 地形 | 无 | 没有，不急 |
| 世界管理 | 视觉分块流送、实体预算设计 | 部分：无 World Partition 级分区 |
| PCG | Recipe、生成管线、程序化资产 | 部分：无约束求解式场景生成 |
| 网络 | 无（MCP 是工具协议，不是世界同步） | 没有，明确暂缓 |
| 脚本 | Code Project（QuickJS 沙箱、自定义动作） | 有，相当于 Blueprint |
| UI | Studio（React） | 有 |
| 资源 | 哈希寻址、准入、不可变版本、全局库 | 有，强项 |
| 时间轴 | WorldTimeline + 关键帧 + 规则运行时 | 有 |
| 性能分析 | Observatory 诊断台，无帧级 profiler | 部分：缺 P95 门禁数据 |

UE 没有、AgentScape 独有的三样：affordance 能力发现（对象自报能做什么、为什么不能）、独立验证层（执行与验收分离、负例 Bench）、修正模板闭环。这三样就是定位本身。

真正需要补的（按为什么排序）：

1. 语义理解深度——一切可交互的前提；修正闭环已补"改一次、下次建议"，纠正数据回流已落地（2026-12-15）：LearnedSemanticRules 按命名节点结构记住确认语义，SemanticHeuristicPass 优先查学习规则（confidence 0.9、source=correction-template），AssetCompiler 与 SceneObjectForge 均可注入同一规则库。
2. 确定性重放 + 性能门禁——没有这两样，Bench 对照与"引擎变快了"都只是感觉。（2026-12-15 已落地 ReplayJournal：规范化状态哈希、命令日志、检查点比对，WorldRuntime 以 `replay:{seed,checkpointEvery}` opt-in，导出记录 `runtime.{physicsBackend,physicsVersion,platform}`，`compare()` 先报告运行时不一致；Bench 三参考任务在 a/b 两布局跨进程双跑哈希全等、最大位置差 0，`npm run bench:replay` 可复验（该脚本只是参考任务 outcome 快照复跑，不等于全状态重放）；2026-12-15 cnb-chutianqiuer（Linux/Node 26）复跑哈希与 PC2（Windows/Node 24）逐项相同，跨机器逐位一致已证。）
3. 几何处理补强（碰撞体/凸包质量、部件分割）——决定任意 GLB 能否变成可交互资产，是资产规模瓶颈；CSG/减面建模编辑不做。
4. 约束式 PCG——LLM 出高层意图、PCG 出精确可重复布局；约束放置已落地（2026-12-15）：modules/generation/pcg/ConstraintPlacer 种子确定性保证间距/禁区/边界/可达合法性，放不下明确报告 unplaced；支撑面放置待接表面查询。
5. 动画 IK/retarget——具身通用抓取绕不过去。双骨 IK 解析解已落地（2026-12-15，modules/world/runtime/animation/TwoBoneIk，极向量弯曲、不可达钳制并标记）；骨骼绑定与 retarget 待接 AnimationSystem。
6. 世界分区流送——实体规模上去后内存与帧预算先爆。分区索引已落地（2026-12-15，modules/world/runtime/spatial/WorldPartition：均匀网格、半径查询、距离激活 wake/sleep 差分）；接入运行时步进跳过休眠实体待实体规模实测后。

明确不做：Lumen 级 GI、Nanite 级虚拟几何、地形编辑器、流体、万人网络同步。它们服务画面与规模，不服务"AI 能理解、操作、验证"，每做一个就稀释一分主线。

Rust + WASM 路线：物理（Rapier）与导航（Recast）本来就是 WASM 内核，JS/TS 层是编排与契约；整体重写 Rust 等于扔掉已验证的事务/验证/证据链。合理路径是契约层留在 TS，热点（几何处理、PCG 约束求解、空间索引）逐个抽成 WASM 模块，与目标架构"仅对有性能剖析依据的热点引入 Worker"同一原则。
