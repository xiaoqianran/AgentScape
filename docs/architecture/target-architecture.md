# AgentScape 目标架构

**已采纳。** AgentScape 采用基于 Three.js 的面向能力的模块化单体架构。本文规定新增能力的设计与验收契约。目标和当前实现之间的差距由测试和里程碑追踪。

审查基线为 CNB 的 `main@d02e625`（2.0.0-dev.1）。本次落地基于同一 HEAD 的 PC2 工作树，包含附加的音频、时间轴和 Benchmark 修改。本文中的工作树验收与远端发布分别记录。

## 包、运行模式与依赖

| 入口 | 所有权与装配 |
| --- | --- |
| agentscape3d | Semantic Core 可独立附加到宿主对象，拥有语义注册、动作声明和插件钩子。依赖预算排除物理、音频、模型服务与数据库。 |
| agentscape3d-engine | 每个运行实例装配一个 WorldRuntime。Managed World 使用自管渲染，Native Host 显式借用场景、渲染器、监听器与帧循环；Headless 使用相同的规则、物理和验证器。 |
| agentscape3d-studio | 负责交互、创作和编辑工作流。SDK、Studio 和 MCP 通过应用层调用 Engine。模型供应商、对话与发布工作流位于 Runtime 外。 |

基础契约位于 foundation，领域代码位于 modules，跨域装配与协调位于 application，产品入口位于 apps。领域之间通过实体 ID、只读查询、命令和提交事件协作。每项可选能力由实际消费者显式安装。依赖沿此方向流动，CI 运行 architecture:validate。Core 与 Engine 共同绑定一个世界时，用一方的身份适配另一方的视图。

## 身份、生命周期与控制权

EntityCapabilityRegistry 持有 Engine 实体 ID、对象绑定、能力索引和生命周期。ObjectStore 管理资产实例及其编辑状态；ProjectCapabilities 管理自定义动作与状态机；SceneGraph 计算空间关系。各求解器和播放器独立拥有刚体、热状态和发声节点。同一资源的多个实例分别持有运行状态。

绑定操作依次校验、登记、安装、激活；失败按取得所有权的逆序回滚。停用、删除和关闭必须停止异步任务，断开节点、监听器及绑定。可选的监听器由宿主拥有，关闭 Engine 只释放 Engine 创建的节点。完成异步加载时重新验证实体绑定、世界身份和取消信号。

每个实体根节点同时只有一个变换写入者。静态定义、宿主、编辑器、运动学目标、动态物理、动画与关节控制根据绑定类型取得写入权。动态根节点的连续运动由物理求解；编辑传送经受管理命令同步物理并使派生索引失效。动画可驱动独立骨骼与材质。控制权变更应在提交边界记录旧所有者、目标所有者、物理同步和失败恢复。

## 命令、时钟与结果

Studio、SDK、MCP、规则及时间轴编辑通过 SceneFacade、WorldCommands 和 WorldRuntime 的事务入口。入站校验会话、权限、参数及调用者提供的 revision，幂等键绑定请求内容。请求取消后停止后续写入。编辑成功一次提交 revision 与历史，失败回滚；回滚失败隔离世界。结果分别表达执行状态、提交状态与独立验证证据。实时播放、物理子步与渲染帧使用领域运行状态。外部生成先离线准备，提交前重新检查目标世界。

| 时间域 | 所有者 | 暂停与恢复 |
| --- | --- | --- |
| Simulation | SimulationSession 的固定步长，默认 60 Hz | 拒绝的步进不消耗 tick。保存剩余 tick，恢复时映射到目标时钟。 |
| Presentation | 宿主帧循环、插值和视觉特效 | 允许在逻辑暂停时继续渲染，插值只读。 |
| Audio | 宿主 AudioContext | 音符调度、切拍和淡化使用音频秒数。需随世界暂停的乐段由编排者显式暂停。 |
| Wall | 网络、生成和服务超时 | 独立于世界暂停，迟到结果按会话和实体身份校验。 |

运动目标在物理步之前进入；物理、热学、交互依次推进。领域事件在成功步进后发布；空间关系和有限感知按需计算。规则后续动作排入命令边界。耗时物理交互在等候验证期间必须能继续步进。

## 资源、存档与兼容

WorldStorage 的 resource 节点以 `sha256` 标识原始内容，`size` 表示字节数，`format` 记录媒体类型。节点引用的 `hash` 寻址存储节点及其分块索引。读取完成时校验内容长度和 SHA-256。Artifact 记录来源，AssetModule 处理可实例化资产及准入。共享不可变字节或已解码资源，每个世界独立拥有播放控制器、动作、刚体与编辑状态。

SceneProject、CodeProject、WorldDocument、ScenePackage 和 NativeOverlayCheckpoint 保留各自载荷与所有权。检查点区分编辑定义、运行状态、派生缓存、临时句柄和历史证据。场景 v1 可携带按命名空间区分的 extensions，每项含正整数 version、required 与 JSON state。加载前校验；未知必需能力或版本拒绝，未知可选能力原样保留。已知能力无法安全解释版本时报告错误。旧存档缺省到领域默认状态。场景应用失败使用原检查点和物理状态回滚。

时间轴沿用 configuration.timeline v1，保存环境、待执行事件和活动声音剩余时长。音频扩展 agentscape.audio v1 保存按总线设置的音量。Headless 可保留可选音频配置。运行中 AudioNode、定时器、GPU 对象不进入存档。每个 AudioSystem 具有独立的 maxVoices 预算（默认 128），发声槽和音符共用，达到上限时回收最早调度的声部。

worldId 表示作品，sessionId 表示运行实例，revision 表示本次编辑顺序，repositoryVersion 表示发布版本，tick 表示模拟步骤，resourceHash 表示内容身份。Undo/Redo 作用于编辑历史；发布回滚创建新的仓库历史记录。

## 领域、演进与验收

| 里程碑 | 交付边界与验收 |
| --- | --- |
| M0 Foundation | 实体、时钟、修改权、资源和扩展存档契约。注册失败、关闭、迟到回调、并发冲突、跨世界串扰和旧档恢复都需回归。 |
| M1 Audio & Music | Web Audio 与 Three.js 声音节点；音频资产引用、采样乐器、节拍切换和播放意图。以音乐厅、单实体释放和 Headless 声音事件验收。 |
| M2 Timeline & Animation | SimulationClock、Three.js AnimationMixer、RuleRuntime 和 ProjectStateMachine。以关键帧、运动学目标、暂停及撤销验收控制权。 |
| M3 Multimodal Perception | 视觉、听觉、接触、温度按角色和 tick 查询。全局编辑观测与具身观测有不同的工具权限。 |
| M4 Living World | 环境提供天气、风、昼夜与区域事件。渲染、声音、材质或热学系统分别消费。 |
| M5 Scientific World | 热学、电路和机械求解器按模拟时间采样，交互变量具有单位、所属实体和验证标准。 |
| M6 Multi-Agent | 每个角色拥有独立观测、记忆和可取消任务，世界统一仲裁动作。将[居民空间记忆](resident-spatial-memory.md)纳入认知地图与探索设计；用协作、陌生世界探索、记忆变化及失败恢复任务验收。 |
| M7 Scale & Ecosystem | 通过空间分区、流式资源、WebXR 和显式扩展入口扩展规模。性能预算取自固定环境下重复测量的 P95。 |

固定技术路线包括 Three.js、Rapier（默认）/ Jolt（可选）、Recast、three-mesh-bvh、React、Zustand、Zod 与 TypeScript。可选音乐和动画库通过领域适配器使用。新领域拥有独立资源和依赖需求时再提取模块。

Benchmark 贯穿各阶段。宿主初始化独立世界，模型在工具白名单内观察、行动和步进，验证器读取真实世界状态，冻结结果并输出 score、evidence、trace。每个正例应配有无操作、越权或无效动作的负例。导入源码与用户显式运行分离。

### 当前门禁入口

- npm run architecture:validate 检查仓库分层、领域边界和收敛规则。
- npm run typecheck、npm run sdk:verify:packages 校验公共类型及打包安装。
- node dev/benchmarks/benchmark.mjs --self-test 验证独立判分、受限听觉与猜测负例。
- tests/world、tests/mcp、tests/integration/native-scene.test.js 和 tests/browser/music-hall.spec.js 覆盖无设备、原生宿主与浏览器的跨模式路径。
- node dev/scripts/benchmark-scene-graph.mjs 输出固定场景的 median、P95 与最大耗时。比较时记录硬件、Node 版本、工作树与样本数；首次测量只作基线。保存输出为 JSON 后，向同一命令传入基线文件路径，可在相同 CPU、平台、Node 和样本数下比较当前 P95 与基线实测最大值。
