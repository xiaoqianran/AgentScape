# AgentScape 2.x 大版本功能扩展研究与实施蓝图

日期：2026-11-30；基线：AgentScape main@642f3ce，2.0.0-dev.1，MIT。
范围：源码抽样、架构选型、兼容性与实施规划；无第三方构建/运行、无性能实测、无 AgentScape 代码修改。
研究仓库清单：source-manifest.json（23 个，22 个浅克隆成功；PlayCanvas Engine 完整浅克隆超时，固定 SHA 3077c94ae933630739f514d009efd64c1743c885 抽取五个核心源码文件及许可证）。不把 HEAD 当作已发布 npm 版本，落地必须固定经过验收的稳定版本与完整依赖锁。

## 1. 产品定位与不变原则

AI-native interactive world engine：Creator 自由编写 Three.js，Human 和 Explorer 在真实世界中行动，Evaluator 独立判分，作品可保存恢复与发布。不要用固定关卡代替开放创作；不要用 LLM 的口头判断代替物理、时间和状态证据。

保留 agentscape3d Semantic Core、agentscape3d-engine 和 Studio 三层包边界；保留 Three.js 0.187、现有 Rapier/Jolt、Recast、SceneFacade、WorldCommands、WorldRuntime、EntityCapabilityRegistry、WorldStorage、WorldRepository。扩展时每个事实只有一个 owner，每个实体根只有一个 transform writer；不要为每种效果新建服务，不引入第二套渲染/物理/ECS/状态机。新增能力以领域模块和现有扩展状态格式接入，非必要不抽象插件框架。

运行模式：Native Host 仍允许直接编程，不要求使用 R3F 或编辑器；Managed World 提供可选能力集；Headless 没有 GPU 视觉时明确 unavailable，不能伪造视觉。Studio 与 MCP 共用 SceneFacade，Agent 工具分 Creator/Explorer/Evaluator；多人服务可选，单机无网络服务依赖。

## 2. 外部源码证据与集成决定

所有路径相对于对应研究仓库，完整 commit 在 source-manifest.json。

| 项目 | 源码证据 | 值得采用 | 决策 |
|---|---|---|---|
| 3DTilesRendererJS | src/core/renderer/tiles/TilesRendererBase.js; src/core/renderer/utilities/DownloadPriorityQueue.js; LRUCache.js | 屏幕误差遍历，下载/解析/节点队列，按 origin 隔离请求，字节级 LRU、使用标记、分批回收 | 可选 Three adapter；不能用视觉瓦片替代碰撞/语义，Apache-2.0 |
| THREE.Terrain | src/generators.js; src/random.js; src/scatter.js | 组合高度图、seeded random、排斥半径、InstancedMesh 植被 | P0 候选 optional；MIT，Three >=0.160 |
| ez-tree | src/lib/tree.js; src/lib/branch.js | 规则树生成、seed、树木 LOD、释放旧几何 | P0/P1 植被工具；MIT |
| meshoptimizer | js/meshopt_simplifier.js; js/meshopt_simplifier.d.ts; src/simplifier.cpp; src/clusterizer.cpp | 带属性权重、边界约束与误差目标的减面，分级网格，压缩 | P0 离线资产编译可选；MIT |
| three.quarks | packages/three.quarks/src/ParticleSystem.ts; packages/three.quarks/src/webgpu/WebGPUBatchedRenderer.ts; WebGPUBatches.ts | 同材质批渲染、TSL WebGPU/WebGL2 fallback、性能档、释放并重建 batch 时保留仿真 | P0/P1 视觉粒子可选；HEAD 0.18.0 peer three >=0.182；MIT，实际发行包验证 |
| three-geospatial | packages/atmosphere/src/webgpu/AtmosphereLUTNode.ts; packages/clouds/src/CloudsEffect.ts | 大气 LUT、空闲时间分片、天空/太阳、云分辨率和级联阴影 | P1 原生大气适配 POC；云 WebGPU 仍有风险；不要导入整套 R3F peer |
| three-gpu-pathtracer | src/webgpu/WebGPUPathTracer.js | 渐进采样、场景变化重置、异步 BVH 构建 | P1 静态导出/照片模式，非默认帧循环；HEAD requires BVH >=0.10，现有 ^0.9.18，先做升级对照 |
| PlayCanvas Engine | playcanvas-engine-source/src/scene/batching/batch-manager.js; src/framework/anim/controller/anim-controller.js; src/scene/frame-graph.js | 按兼容性/AABB 分组，dirty group 增量重建，动画条件/过渡，渲染 pass 组织 | 设计参考，保持 Three；MIT；仅固定 SHA 源码抽取 |
| PlayCanvas Editor | src/editor/templates/compute-overrides.ts; src/editor-api/history.ts; src/editor/mcp/register.ts | 模板实例 ID 映射、覆盖/删除/新增差异；可扩展编辑器 | P1 Prefab 使用现有事务，不复制编辑器/历史系统；MIT |
| SuperSplat | src/splat-state.ts; src/edit-history.ts; src/selection.ts; src/tools/ | 点选择/锁定、局部变换、裁剪、编辑历史 | P1 资产编辑器设计参考；MIT；现有 Spark 不换 |
| splat-transform | src/lib/ops/select-lod.ts; src/lib/voxel/filter-floaters.ts; src/lib/readers/ | 多 LOD 流式 source view，共享父资源生命周期，浮点过滤、格式转换 | 可选离线 CLI/worker；HEAD peer PlayCanvas，不进 Runtime |
| Recast Navigation JS | packages/recast-navigation-generators/src/generators/generate-tiled-nav-mesh.ts; packages/recast-navigation-core/src/crowd.ts; tile-cache.ts; examples/src/example-off-mesh-connections.ts | per-tile build/addTile，Crowd 固定步进插值、临时障碍、off-mesh link | P0/P1 扩展已有 Recast，无新主依赖；MIT |
| Rapier JS | src.ts/control/character_controller.ts; ray_cast_vehicle_controller.ts | ground snap、autostep、坡度与碰撞响应、悬挂轮/油门/刹车 | P1 扩展已安装 Rapier 后端；确认已固定版本支持 |
| JoltPhysics.js | Examples/soft/soft_body.html; Examples/constraint_pulley.html; Examples/vehicle_wheeled.html | 布料顶点、约束与固定点，车辆、滑轮 | P2 Jolt 可选能力；MIT；不在同一世界运行第二套冲突的刚体求解 |
| ecctrl | src/character/Ecctrl.tsx; src/character/animation/resolveAnimationState.ts | ray/shape cast、接地法线、移动平台反馈、跳跃和动画状态 | 参考算法，不引入 R3F/Rapier React/Leva；MIT |
| Yuka | src/steering/SteeringManager.js; src/core/EntityManager.js | 优先级累积转向力、空间邻域、分离/队列/路径跟随 | 参考，小型实现；旧 HEAD 2023，避免重复导航/FSM |
| Theatre.js | packages/core/src/sequences/interpolationTripleAtPosition.ts; playbackControllers/DefaultPlaybackController.ts | 已排序关键帧区间缓存、贝塞尔、播放/暂停/时间定位 | 参考/独立实现；Core Apache-2.0、Studio AGPL-3.0-only，不导入 Studio |
| Colyseus | packages/core/src/Room.ts; src/serializer/SchemaSerializer.ts | server authority、patch、重连、input sequence ack、filtered views | P2 可选远程房间，MIT，Node >=22；不改变单机默认 |
| Yjs | src/utils/Transaction.js; UndoManager.js | CRDT 文档更新、origin-scoped undo | P2 仅代码/文本协作，不同步刚体状态；HEAD v14 RC，不采用 RC；MIT |
| Dockview | packages/dockview-core/src/dockview/dockviewComponent.ts | 布局 toJSON/fromJSON，面板、浮动、持久化 | P1 Studio-only 可选；React 19 peer 兼容，MIT |
| Habitat-Lab | habitat-lab/habitat/core/embodied_task.py; simulator.py; dataset.py; env.py | Episode、Sensor、Action、Measure 分离，独立指标 | P0/P1 参考评测契约，不引入 Python 模拟器；MIT |
| MiniGrid | minigrid/minigrid_env.py | seed reset、step、有限视野、reward、terminated/truncated、状态 hash | P0 参考可复现评测与终止；Apache-2.0 |
| CircuitJS1 | src/com/lushprojects/circuitjs1/client/CirSim.java | 电阻、电流源、电压源 MNA stamp，线性矩阵 LU，拓扑变化重建 | P2 依据公开数学独立实现；GPL-2.0-or-later，不复制源码，不进 MIT 主仓库 |

许可证不是全部风险：还需审查第三方资产、模型、纹理、地图服务授权与依赖树；不把参考库源码直接复制进项目。

## 3. 能力系统设计

### A. World Scale（P0）
现状：RecastNavigationBackend.build 已使用 generateTileCache，但合并全部静态几何；现有内容有局部 LOD。OptimizeGLBPass 仅 dedup/prune/weld。已有资产注册表/内容寻址/渲染后端。
新增：
- WorldPartition：作品坐标下的稳定 cell ID；visual LOD、collision proxy、nav tile、semantic entity 独立引用资源 hash，仍由现有 owner 管理。
- 第一版本地网格分区，远处仅保留元数据/状态；近区按 camera/actor/rule/interaction pin 引用；离开区域保存实体状态，资源回收前保证持有物、活动约束、任务和跨区对象安全。
- 只读摄像机改变 visual residency，不推进 tick，不改 authored revision；仿真 interest zone 独立，物理/语义不得随视角 LOD 变动；不可用区域的探索返回 unavailable，而非编造或穿模。
- 有界下载/解码/upload 队列：优先当前交互、近区、预测路径；按源并发限额和总内存上限，取消及过期丢弃。先准备后原子装载；world/session/revision/generation token 校验。
- 地形：seed + chunk coord 采样公共边界，独立 heightfield collider，GPU visual LOD；森林用实例化和稳定实例映射；第三方 tileset 先 visual-only，显式准入碰撞/导航。
- Recast worker 仅重建 dirty tile，原子交换版本，动态障碍保留现有 TileCache；跨块边界测试，分区失效回收。路径失败报告未加载/阻断原因，禁止承诺不可达路径。
- 资产：优化原件不可逆前保留原件，生成 LOD0/1/2 + 物理代理；glTF Meshopt/KTX2 解码器与 WebGPU/WebGL 兼容性检验；简化误差/语义拓扑与 collider 独立。
- 变更点：modules/asset/production/compiler/passes/OptimizeGLBPass.js，modules/navigation/RecastNavigationBackend.js，modules/world/runtime/systems/{Rendering,Navigation,Spatial,Physics}System.js，现有 WorldStorage/SceneExtensions。
- 不能提前引入：分布式 ECS、大型地图服务、远程数据库。

### B. Creative & Living World（P0/P1）
- EnvironmentState 扩展 WorldTimeline 已有 clear/rain/snow/daylight：按 simulation tick/seed 保存太阳位置、风、天气强度、温湿参数。Presentation 消费，视觉特效可降级；热学与声音独立消费物理参数。不要复制一个天气时钟。
- VFX：可选 three.quarks TSL renderer；火、烟、尘、雨雪、传送门、星云、能量流、尾迹；同类 emitter batching；粒子仅视觉时无 collider，物理烟/流体用明确不同能力。
- Atmosphere：优先天空、雾、昼夜与太阳，渐进验证 LUT、体积云、阴影及水面效果，基于 WebGpuPostFxPipeline，不把 WebGL postprocessing 与新 GPU 管线硬混合。
- GS：沿用 loadGaussianSplatVisual/Spark；可选 asset worker 进行裁剪、去漂浮点、分块、LOD、压缩、格式转换。Splat point ID 不等于 entity/collider；交互物体用 mesh/proxy + semantic binding。每次编辑生成新资源 hash。
- Photo mode：路径追踪可选离线/暂停渲染，明确 samples、progress、取消、资源释放；避免影响常规实时帧循环。未解决 BVH peer 之前不上生产。
- Animation：Three.AnimationMixer + clips；WorldTimeline 扩展 track/marker，按 tick 或 presentation clock 声明，支持 position/quaternion/scale/material/camera/morph；关键帧缓存、可定位与插值；actor root 仍归 physics 或 kinematic controller。Studio 支持 timeline、曲线、预览；save/undo/redo 使用原历史。
- Prefab：asset definition + local instance id -> entity id + typed override；实例独立状态，模板升级显式 diff/冲突，不隐式更新旧世界；Portal、门、机器人、气象站、星舰为通用样例。
- Dockview：面板布局只存用户 UI preference，不写世界 revision，支持默认布局重置。
- Native Creator 仍自由 Three.js，不要求 prefab/JSON/特定渲染器才能构造世界。

### C. Embodied & Multi-agent（P0/P1）
- Actor observation profile：眼/耳/触觉/温度/距离；按 sensor pose、tick、actor id、FOV、遮挡和范围生成 bounded snapshot；视觉可用 RGB/depth/instance mask，Headless 缺视觉时标记 unavailable；全局编辑观察与 actor observation 分离。
- 单一 ActorAction intent：move/jump/turn/look/interact；Navigation 给目标与 path，Locomotion/Physics 实际执行，动画跟随结果；Rapier KCC/Jolt 原有控制入口拓展 ground/slope/platform/collision receipt。
- 多角色：每 actor 独立视野、私有任务/记忆和动作 cancellation；deterministic command arbitration（tick/actor/idempotency key）；资源交互锁、冲突明确回执。Crowd 用路径/速度建议，不直接覆盖 dynamic body。先本地多 Agent，后多人网络。
- NPC：以现有 RuleRuntime/ProjectStateMachine 为行为 owner，加入 schedule/goal/steering，按需邻域；普通 NPC 无需模型 token，复杂任务才用模型。
- 传送门：off-mesh link + 明确 cross-zone activation + 原子 teleport + collider/nav sync，权限检查、cooldown、音画提示。是否可达以实际动作/物理证据为准，不因展示粒子就自动成功。

### D. Scientific & Engineering（P2）
- 已有 ThermalSystem、关节、固定步长时钟；新增 electrical circuit 领域，最小 DC MNA（电阻/电源/开关/表头），拓扑变化重建矩阵，单位/误差/收敛/开路/短路与数值证据；先小系统后 RC/RLC，拒绝不可解电路，不假装 SPICE 全功能。
- 机械装置：齿轮/滑轮/弹簧/车辆与关节；保留后端能力探测。布料软体在 Jolt 可选模式，明示不支持的碰撞/持久化语义，不宣称真实材料仿真。
- 视觉流体与科学流体区分；前者粒子/shader，后者须守恒、步长稳定性及已知解验证。没有明确用户需求前不引入 CFD、大型 GPU 多物理框架。

### E. Network & collaboration（P2）
- Colyseus 房间权威：server owns tick/commands/revision，client 只预测/插值与发送意图；delta snapshots，ack、reconnect、权限、interest region。保留当前本地模式。
- Yjs 仅独立代码/文档草稿，CRDT 合并后通过显式发布/运行进入 Runtime；不能用 CRDT 合并刚体位置、世界 undo 和物理求解。
- 只有双客户端真实合作通过才开启多人默认入口；不添加 Redis/常驻微服务，单节点开始。

### F. Benchmark（P0，贯穿各阶段）
现有 dev/benchmarks/benchmark.mjs 只有固定柜子/杯子等三类任务；已隔离 MCP、独立 finish。扩展而非另起引擎。
- Episode manifest：world digest/project version/seed/backend/tick budget/action spec/sensor profile/hidden criteria/evaluator version。
- Creator 生成陌生世界；可信源码与隔离 origin。Explorer 不读源码、创作者对话、全局编辑工具、评测 oracle。Evaluator 读取真实独立事实；自定义状态是语义证据，不自动称物理。
- 固定测试集做回归、开放生成集做泛化，保留 held-out seed/template，另测不同 creator/explorer 模型；不可用动作、猜测、仅文本声称成功、越权/旧 job/过时快照应失败。
- 输出 per-episode success/path efficiency/collision/failure reason/actions/tokens/wall time/replayable trace；成功、失败、超预算、取消分开；相同 seed 语义/轨迹可重放，跨硬件浮点/视觉允许公差，不保证 bitwise deterministic。
- 评测函数与世界脚本隔离。恶意代码安全不是工具白名单；涉及陌生生成代码启用隔离 origin/进程、禁凭据与网络权限、内存/CPU/时限；没有安全隔离时只运行可信源。
- 新主题：星舰能源控制、雨夜港口、失落行星传送门、森林救援、双 Agent 机械装置协作，避免继续使用柜子/杯子作为旗舰演示。

## 4. 实施顺序和门禁

每个 PR 均要求向后兼容、scope/owner 定义、API + typed extension + UI/MCP、针对性单测、旧档恢复和取消/资源释放、浏览器与 headless 验收；不要一轮同时引入全部功能。

| 阶段 | 交付 | 依赖/验收 |
|---|---|---|
| 0 兼容性及基线 | 固定 PC2 GPU/浏览器/依赖；大型场景 fixtures；性能采样器；明确预算 | 原测试全部通过，记录帧/CPU/GPU/内存/资源数；不算优化 |
| 1 世界与资产 | LOD、meshopt、地形、植被、分区、异步有界队列、分块导航 | 原件/语义不变；跨区路径、取消、跨世界、恢复、单 canvas；有可重现的大世界收益 |
| 2 视觉与创作 | 环境时间轴、粒子、天空、Prefab、关键帧/镜头、布局 | WebGPU+fallback、保存/撤销、重复恢复、画面评审、资源无泄漏；路径追踪先实验 |
| 3 具身智能 | actor 传感器、动作、NPC/Crowd、传送门、本地多 Agent | 工具权限，非全知观察，碰撞/ground/动作终态证据，冲突/取消/公平性 |
| 4 开放世界评测 | seeded episodes、Creator/Explorer/Evaluator、保存恢复和继续探索 | 至少 5 类陌生世界，正负例、独立验证、结果可复现；回归和开放集分开 |
| 5 2.0 发布候选 | 以上稳定能力成为发布基线；实验性模块不挡主包 | npm SDK、三种运行模式、旧世界、MCP、Ego Lite、无严重缺陷 |
| 6 2.x 扩展 | 协作网络、科学电路、车辆/布料、XR、路径追踪和高级云 | 每项需求驱动，能力探测、单独可安装，未达到门禁不上生产 |

## 5. 性能验收建议（指标为待测目标，不是已达成结果）

统一 PC2 RTX 4060、固定浏览器版本、1080p、相同 DPR、相同相机路径、相同种子、同一代码基线、冷热分组，各做至少三次；输出 p50/p95/p99、CPU/GPU、long task、资源释放。CNB 负责非视觉测试和离线编译；Ego Lite 做 PC2 浏览器验收。

- 轻量基准：500 可见逻辑实体、1 万植被实例（视觉实例不是全量刚体）、中等粒子；目标 p95 frame <= 16.7ms，若达不到先测原因、调整画质，不承诺。
- 大世界基准：64+ 区块/按近区载入，10 万静态视觉实例预算，10/50 具身 actor 对照；目标 p95 <=33.3ms，固定仿真逻辑、摄像机不改变真相；报告峰值内存、GPU 占用代理和回收曲线。
- 资源：冷/热启动、首屏、区域穿越时 p95 stall；主线程单次同步工作尽量 <= 8ms；下载/解码并发受控；取消后零跨世界提交。
- 恢复：连续 20 次 open/close/reload，一张 Canvas，WASM/GPU/定时器/事件订阅计数回归，已加载引用不单调增长；检查失败回滚和持久化。
- 动作：物理、导航、验证收据不得因视觉 LOD 或网络状态虚假成功；所有新增能力区分 accepted/committed/verified。
- 资产：对同一 GLB/Splat 比较原始/优化大小、纹理、几何误差、边界/关节/碰撞/语义，不能仅按压缩率通过。
- 科学：解析解、容差、单位、守恒/奇异矩阵；失败显式。
- 依赖：bundle size/首次初始化时间与基线对比，未启用可选能力不得加载第三方重包。
- 生产之前全量运行 npm run check、SDK 安装/类型边界、MCP 和浏览器测试；数值目标只在真实测量后更新。

## 6. 首批旗舰世界（非固定评测关卡）

1. 宇宙孤独：荒漠星球与轨道站，远景地形/太阳/星云/传送门；Agent 自主发现能源装置和传送能力。
2. 雨夜港口：湿地、水面、天气、动态光、车辆/电梯、可听见信号，跨区探索。
3. 会呼吸的森林：程序化植被、大世界分区、昼夜、风、群体 NPC、角色感知。
4. 星际机械工坊：关节、电路、机械联动及仪器读数，科学证据和协作。
每个世界既可自由编码/扩展，也可作为独立可复现评测的生成素材，不固化成唯一目标脚本。

## 7. 已完成与限制

完成真实 CNB 连接、基线、23 候选源码研究、具体实现点、初步许可证/peer 检查。未安装、运行、编译或测量第三方仓库；未验证 npm 发布版本可用性、完整传递依赖许可证或跨硬件性能；PlayCanvas 完整 clone 超时，仅抽取所列源码。基线 AgentScape 主仓库未修改。此文件是预研方案，不是功能实现或性能证明。
