# AgentScape 的 GitHub 仓库对照目录

本目录于 2026-12-01 至 12-02 取样，按 **22 个方向收录 148 个去重仓库**。每条记录说明上游解决的问题，并给出一个在 AgentScape 中可验证的用法。点击仓库名可打开固定提交的介绍页或示例。“专项”链接到同一提交的第二份材料。[发展计划与验收顺序](roadmap-2026-12-02.md) · [机器可读来源清单](github-sources-2026-12-02.json)

## 优先看哪些项目

| 当前要做的决定 | 先看的项目 | 怎样比较 |
| --- | --- | --- |
| AI 写完整 Three.js 世界后，人能否继续编辑、让另一个 Agent 验证？ | [paraldaMeta/mirage-engine](https://github.com/paraldaMeta/mirage-engine/blob/51b00c3f99caff54e292244912238d10c441adfa/README.md)、[pascalorg/editor](https://github.com/pascalorg/editor/blob/d1a23f1d2fff6fd1c6ef26c474daf319c82894b5/README.md)、[playcanvas/editor](https://github.com/playcanvas/editor/blob/fc607a21ec50f41401ea62f69ef1fda41b9bcca3/README.md) | Mirage 有代码世界与行走脚本，Pascal 有 CLI/MCP 与浏览器共用场景，PlayCanvas 可追到模板覆盖逻辑。用同一庭院比较创作、修改、交接三段。 |
| 自然语言布局能否产出确实可走、可用的房间？ | [allenai/Holodeck](https://github.com/allenai/Holodeck/blob/362b8ed948b867b69a72f1f9491f4caa88419bfc/README.md)、[allenai/procthor](https://github.com/allenai/procthor/blob/53d5bd4c8c96a699e6a615dc390abb670cc9d353/README.md) | 前者从文本布局，后者拆分程序化生成阶段。把同一个矛盾约束、门宽与工作台可达性加入本项目的验收器。 |
| 如何把“像柜门”的物体变成真的可打开资产？ | [gkjohnson/urdf-loaders](https://github.com/gkjohnson/urdf-loaders/blob/c8c25c8cf6fcb84929b9a03ff866139a8a1e2a01/README.md)、[SarahWeiii/CoACD](https://github.com/SarahWeiii/CoACD/blob/131010c4f03fec375ea88c5c6263f120046cb7f1/README.md)、[vlongle/articulate-anything](https://github.com/vlongle/articulate-anything/blob/b311003f8265c186314618a353089d0d86260a8f/README.md) | 分别看关节坐标、凸碰撞体和候选模型。比较正确轴、错误轴、受阻三例的实际角度、接触及恢复结果。 |
| 什么证据足以宣布任务完成？ | [allenai/ai2thor](https://github.com/allenai/ai2thor/blob/24f79883b4889e3f0e6f4ae301808b9025872dfc/README.md)、[facebookresearch/habitat-lab](https://github.com/facebookresearch/habitat-lab/blob/0fb6f43ffe806a8088a171b036336c093bcf604e/README.md)、[askforalfred/alfred](https://github.com/askforalfred/alfred/blob/f91f4c0c96c7a29f33d0557f86b0a21035379b3b/README.md) | 对照物体实际状态、独立度量、子目标和整项任务判分。用空操作和已换绑的物体检验评分器能否识别过期证据。 |
| 大世界变卡时，先改哪里？ | [NASA-AMMOS/3DTilesRendererJS](https://github.com/NASA-AMMOS/3DTilesRendererJS/blob/3b6baf2fb837ae36d5fba9b4a34a2d2d977cd705/README.md)、[isaac-mason/recast-navigation-js](https://github.com/isaac-mason/recast-navigation-js/blob/8a2ece9f8b4947fcb328e17c7ac76c41744021b3/README.md)、[sparkjsdev/spark](https://github.com/sparkjsdev/spark/blob/f94964a712e217b7121ae642299fdac6041e5a12/README.md) | 把瓦片选择、导航重建和高斯首绘分开测，固定相机路径与真实设备，再决定优化哪个阶段。 |
| 同一个世界可共享到什么程度？ | [hyperfy-xyz/hyperfy](https://github.com/hyperfy-xyz/hyperfy/blob/5d20037435a1d86cda088382bb12737e9f18d5f6/README.md)、[colyseus/colyseus](https://github.com/colyseus/colyseus/blob/7ec712e979e46ccb4cfeb0ceb30d6f5cc52a94f1/README.md)、[yjs/yjs](https://github.com/yjs/yjs/blob/15b0a622be2523d5060f78c57c4f7dba6a5e7132/README.md) | 区分房间权威、角色临时姿态和可离线合并的创作文档。先用现有显式发布与回滚测需求，再选实时协作试验。 |

## 收录依据与证据强度

- 从本项目架构路线、模块任务、目标用户旅程出发，通过 GitHub 搜索主题与关键词，再沿原项目、规范、下游示例及历史来源补齐候选。各方向实际使用的检索词保存在 JSON 中。取舍依据是可检查的相似能力、实现边界、测试价值和资料质量，星数不作为技术结论。
- 逐仓读取默认分支当时的提交与固定文件内容，记录完整 commit、文件路径、Git blob ID、提交时间、主语言、归档/派生标志、GitHub 的仓库级许可识别结果。148 份概览中有 147 份 README，WebXR Samples 直接阅读会话示例。另有 43 个仓库打开了不同的源码、规范、许可证、测试或示例文件。可用 blob ID 核对后续引用的文件是否与本次取样一致。
- 交叉核对前期扩展清单 23 项与完整 Three.js 世界清单 14 项，37 项全部保留历史提交，另有 **111 项超出这两份清单**。前期做过的首屏烟测及其失败条件见原报告，本轮研究为静态预览。未执行这些上游仓库的构建或用户脚本。[扩展源码清单](v2-expansion-sources-2026-11-30.json) · [场景源码清单](../dev/experiments/threejs-worlds-research/reports/source-manifest.json) · [场景首屏实测边界](../dev/experiments/threejs-worlds-research/reports/RUNTIME-VALIDATION.md)
- 许可列只展示 GitHub 元数据。`待核` 表示未识别或返回 NOASSERTION，完整原值保存在 JSON。规范、代码包、模型权重、训练数据、音频与美术素材可能各有条款。比如 Theatre 的 Core/Studio 分开授权，Objaverse-XL 的单个物体有各自许可，采用具体版本时应逐件检查。[项目第三方资料规则](../THIRD_PARTY.md)
- 收录范围是与当前发展方向有关、有公开一手材料的样本。归档仓库可用于复现实验和追溯旧决策。表内的对照、实验和建议未构成依赖采用决定。

## 按方向查找

| 方向 | 仓库数 | 本项目落点 |
| --- | ---: | --- |
| [同类工作台与共享世界](#peers) | 7 | [Studio、application](roadmap-2026-12-02.md#peers) |
| [轻量 Core、原生宿主与引擎接入](#native) | 5 | [SDK Core、Engine、application/native-scene](roadmap-2026-12-02.md#native) |
| [多文件代码世界与执行隔离](#authoring) | 5 | [application、Studio、MCP Server](roadmap-2026-12-02.md#authoring) |
| [场景描述、能力、规则与组合](#semantics) | 4 | [world、application、asset](roadmap-2026-12-02.md#semantics) |
| [自然语言布局与程序化世界](#synthesis) | 5 | [world、application/world-authoring、agent](roadmap-2026-12-02.md#synthesis) |
| [GLB 编译、部件、衍生物与准入](#assets) | 11 | [asset、services/asset-compiler、application/object-forge](roadmap-2026-12-02.md#assets) |
| [生成服务、资产来源与 Connector](#providers) | 11 | [generation、artifact、Python SDK、server](roadmap-2026-12-02.md#providers) |
| [物理、空间、导航与移动](#motion) | 7 | [physics、navigation、world 的 spatial/locomotion](roadmap-2026-12-02.md#motion) |
| [人物、动画、NPC 与多角色仲裁](#actors) | 6 | [world、agent、Studio](roadmap-2026-12-02.md#actors) |
| [地形、植被、分区与资源流送](#scale) | 6 | [rendering、world、navigation](roadmap-2026-12-02.md#scale) |
| [高斯场景、天气与高保真渲染](#visual) | 9 | [rendering、asset、Studio](roadmap-2026-12-02.md#visual) |
| [Studio 编辑、Prefab 与时间轴](#studio) | 6 | [Studio、application、rendering](roadmap-2026-12-02.md#studio) |
| [空间音频、乐器与自适应音乐](#audio) | 5 | [world 音频/时间轴、Studio、MCP](roadmap-2026-12-02.md#audio) |
| [Agent Host、MCP、任务执行与工具诊断](#agents) | 6 | [agent、Agent Host、MCP Server、server](roadmap-2026-12-02.md#agents) |
| [具身感知、任务验证与开放世界评测](#evaluation) | 11 | [application/tasks、agent、dev/benchmarks](roadmap-2026-12-02.md#evaluation) |
| [作品包、存档、迁移与可追溯性](#storage) | 5 | [world 存储、artifact、application、Studio](roadmap-2026-12-02.md#storage) |
| [共享编辑、房间同步与服务运行](#network) | 5 | [application、共享仓库、可选服务端](roadmap-2026-12-02.md#network) |
| [机械装置、电路与可测量实验](#science) | 5 | [physics、world，可选独立实验模块](roadmap-2026-12-02.md#science) |
| [XR、输入与设备兼容](#xr) | 4 | [原生宿主、rendering、Studio](roadmap-2026-12-02.md#xr) |
| [示例世界、世界馆与内容制作](#worlds) | 14 | [world/content、Studio、首页与示例](roadmap-2026-12-02.md#worlds) |
| [诊断、性能与浏览器质量](#observability) | 6 | [Observatory、rendering、Agent Host、dev](roadmap-2026-12-02.md#observability) |
| [SDK、入门、版本与社区交付](#delivery) | 5 | [planning、SDK、Starter、CI 与发布维护者](roadmap-2026-12-02.md#delivery) |

## 逐仓预览

<a id="peers"></a>

### 同类工作台与共享世界

[对应项目计划与验收](roadmap-2026-12-02.md#peers) · [产品工作区](../docs/design/product-workspace.md)

| 仓库与固定资料 | 上游预览 | 在 AgentScape 中借鉴或验证什么 | 仓库许可线索 |
| --- | --- | --- | --- |
| [playcanvas/editor](https://github.com/playcanvas/editor/blob/fc607a21ec50f41401ea62f69ef1fda41b9bcca3/README.md) · [专项](https://github.com/playcanvas/editor/blob/fc607a21ec50f41401ea62f69ef1fda41b9bcca3/src/editor/templates/compute-overrides.ts) | 浏览器场景编辑、模板与实例覆盖。编辑器也提供 AI 接入面。 | 比较同一模板在两处实例化后的局部修改、撤销与更新冲突，沿用本项目的 revision。 | MIT |
| [hyperfy-xyz/hyperfy](https://github.com/hyperfy-xyz/hyperfy/blob/5d20037435a1d86cda088382bb12737e9f18d5f6/README.md) · [专项](https://github.com/hyperfy-xyz/hyperfy/blob/5d20037435a1d86cda088382bb12737e9f18d5f6/src/core/World.js) | Three.js 联机世界制作与可脚本化物件，客户端和服务端共用世界抽象。 | 用同一扇门演示谁能提交动作、谁看到结果。GPL 仓库用作产品对照。 | GPL-3.0 |
| [Hubs-Foundation/hubs](https://github.com/Hubs-Foundation/hubs/blob/986d07a758e9d1184cb355385c6460391bd238d0/README.md) | A-Frame 多用户房间、化身及浏览器 VR 入口。 | 对照访客入场、断线离场与资产释放流程，为共享空间分别测桌面和头显。 | MPL-2.0 |
| [pmndrs/triplex](https://github.com/pmndrs/triplex/blob/32012637305a136fa2eea8960ffa109bea2711a9/README.md) | 在编辑器与源码之间编辑 React / R3F 组件的可视化工作区。 | 用一个有子组件的代码世界检查面板修改、源码重开及宿主所有权。逐包核实许可。 | 待核 |
| [oncyberio/engine](https://github.com/oncyberio/engine/blob/61527f5d64a5e9fd025f11c2a41d9418f1fd511f/README.md) · [专项](https://github.com/oncyberio/engine/blob/61527f5d64a5e9fd025f11c2a41d9418f1fd511f/src/world.js) | oncyber 的 WebGL 世界引擎，世界实现比其简短首页更有信息。 | 阅读 world 生命周期，比较场景卸载和再次进入后遗留的对象、监听器。 | MIT |
| [pascalorg/editor](https://github.com/pascalorg/editor/blob/d1a23f1d2fff6fd1c6ef26c474daf319c82894b5/README.md) · [专项](https://github.com/pascalorg/editor/blob/d1a23f1d2fff6fd1c6ef26c474daf319c82894b5/packages/mcp/README.md) | 本地优先的建筑编辑器，浏览器、CLI 与 MCP 可以操作同一建筑模型，支持将扫描作为参照。 | 在 Studio 与 MCP 各改一次同一对象，比较版本冲突、保存结果和工作台反馈。 | MIT |
| [ahujasid/mcp-for-blender](https://github.com/ahujasid/mcp-for-blender/blob/76da658ff1de1aa11549df8dcd4975b192b15a30/README.md) | 社区维护的 Blender MCP 插件，把外部 AI 工具连接到 DCC 软件。 | 将一次离线道具制作接到现有 GLB 导出与准入流程。区分 DCC 操作权和 Runtime 动作权。 | GPL-3.0 |

<a id="native"></a>

### 轻量 Core、原生宿主与引擎接入

[对应项目计划与验收](roadmap-2026-12-02.md#native) · [原生集成契约](../docs/native-threejs-architecture.md)

| 仓库与固定资料 | 上游预览 | 在 AgentScape 中借鉴或验证什么 | 仓库许可线索 |
| --- | --- | --- | --- |
| [mrdoob/three.js](https://github.com/mrdoob/three.js/blob/736acebfde7b3a1c0659f0780176eb2312a64873/README.md) · [专项](https://github.com/mrdoob/three.js/blob/736acebfde7b3a1c0659f0780176eb2312a64873/examples/webgl_loader_gltf.html) | Scene、Object3D、加载器与示例组成原生宿主的上游基准。 | 从自带 GLB 的宿主挂载 Core 和可选 Engine，计数 canvas、帧循环、资源释放。 | MIT |
| [pmndrs/react-three-fiber](https://github.com/pmndrs/react-three-fiber/blob/d74622ea8ed717f7212d7e19d65ff3e325508389/readme.md) · [专项](https://github.com/pmndrs/react-three-fiber/blob/d74622ea8ed717f7212d7e19d65ff3e325508389/packages/fiber/src/core/loop.ts) | React 对 Three.js 的渲染器，负责组件挂载与帧循环。 | 用宿主驱动的帧验证 attach、重复挂载、卸载和 StrictMode 下的监听器数量。 | MIT |
| [pmndrs/drei](https://github.com/pmndrs/drei/blob/bf6f4addf47467d3885de272d94ca5127f6ef68f/README.md) | 面向 R3F 的相机、控制器、资源和性能辅助组件。 | 选带相机控制和共享模型的宿主作生态回归，检查重挂载后相机和模型仍归宿主。 | MIT |
| [playcanvas/engine](https://github.com/playcanvas/engine/blob/3077c94ae933630739f514d009efd64c1743c885/README.md) | 浏览器引擎覆盖 WebGPU/WebGL、批处理、动画、声音及资源加载。 | 以同一批树木测分组、剔除和更新的成本。借鉴批处理策略，保留既有 Three 渲染链。 | MIT |
| [BabylonJS/Babylon.js](https://github.com/BabylonJS/Babylon.js/blob/fc02a0d6c5021684356738fdc2e70db29770aec7/readme.md) | Web 3D 引擎提供场景加载、检查工具与多后端示例。 | 对照丢失图形设备、加载失败时的诊断信息，校验 Studio 对用户可见的失败原因。 | Apache-2.0 |

<a id="authoring"></a>

### 多文件代码世界与执行隔离

[对应项目计划与验收](roadmap-2026-12-02.md#authoring) · [代码项目契约](../docs/modules/code-project.md)

| 仓库与固定资料 | 上游预览 | 在 AgentScape 中借鉴或验证什么 | 仓库许可线索 |
| --- | --- | --- | --- |
| [codesandbox/sandpack](https://github.com/codesandbox/sandpack/blob/7d60a4334980eef304d53b1c3df371ed6dbcf491/README.md) | Sandpack 的 client 与 React 组件连接多文件编辑器、预览和构建错误。 | 做“改一个模块 → 修复报错 → 保留草稿”的可用性对照，明确预览在哪个宿主执行。 | Apache-2.0 |
| [evanw/esbuild](https://github.com/evanw/esbuild/blob/f6058f8364fe7ab91ca57a83e02577ed74c9cae4/README.md) | 面向 Web 的 JS/TS 打包器，支持多入口、模块解析与构建诊断。 | 在现有代码项目编译器中复测多文件、GLSL、循环引用和错误定位，对相同依赖复用构建结果。 | MIT |
| [justjake/quickjs-emscripten](https://github.com/justjake/quickjs-emscripten/blob/7b7af98e4e69757c64c27aac46a74e1e07229545/README.md) · [专项](https://github.com/justjake/quickjs-emscripten/blob/7b7af98e4e69757c64c27aac46a74e1e07229545/packages/quickjs-emscripten-core/src/runtime.ts) | 将 QuickJS 编为 WASM，提供运行时、上下文及资源生命周期接口。 | 对本地 Worker 测超时、内存预算、句柄释放和下一次构建，不把它当作公网 OS 隔离。 | 待核 |
| [codemirror/dev](https://github.com/codemirror/dev/blob/c010426d06689a7115aa9df08425126b6d3ead2f/README.md)（已归档） | CodeMirror 编辑器的历史开发仓，README 给出迁移地址和分包方式。 | 用语言诊断定位 shader/JS 行号。选型时从现行分包核对 API，此归档只作导航。 | 待核 |
| [gvisor/gvisor](https://github.com/gvisor/gvisor/blob/5b3efba64e90f2845228f40020347220c527f9e8/README.md) · [专项](https://github.com/gvisor/gvisor/blob/5b3efba64e90f2845228f40020347220c527f9e8/g3doc/architecture_guide/intro_to_gvisor.md) | 容器应用内核，通过运行时边界隔离宿主。 | 作为公网代码构建后端的对照，验收默认拒绝、限额、销毁与并发作业的隔离成本。 | Apache-2.0 |

<a id="semantics"></a>

### 场景描述、能力、规则与组合

[对应项目计划与验收](roadmap-2026-12-02.md#semantics) · [实体能力契约](../docs/entity-capability-contract.md)

| 仓库与固定资料 | 上游预览 | 在 AgentScape 中借鉴或验证什么 | 仓库许可线索 |
| --- | --- | --- | --- |
| [PixarAnimationStudios/OpenUSD](https://github.com/PixarAnimationStudios/OpenUSD/blob/72d7fe3b8e67828e8d8f1d7c80ffe22b1536a16c/README.md) | USD 以场景描述、组合和带时间采样的属性支持跨工具创作。 | 比较资产引用和实例覆盖，给 Prefab 升级列出哪些字段保留。作品交换继续沿用现有 JSON。 | 待核 |
| [statelyai/xstate](https://github.com/statelyai/xstate/blob/71b6b6dcccba785b2ca68e992bd30fe231b560fa/README.md) · [专项](https://github.com/statelyai/xstate/blob/71b6b6dcccba785b2ca68e992bd30fe231b560fa/packages/core/src/StateMachine.ts) | 状态机、状态图及 actor 运行模型使转移条件和并发状态可显式表达。 | 对照门锁联动的状态表，在既有 ProjectStateMachine 测重入、非法转移与存档恢复。 | MIT |
| [json-schema-org/json-schema-spec](https://github.com/json-schema-org/json-schema-spec/blob/6c537d36f4781f48c27015e7f2bddaf7bcac0308/README.md) | JSON Schema 的规范与方言演进记录，可用于区分数据形状和校验语义。 | 为项目、动作参数和 extensions 准备新旧版本及未知必需项的固定输入。 | 待核 |
| [godotengine/godot](https://github.com/godotengine/godot/blob/277de86547d2db2477cf1c3bc4135c801bb064d0/README.md) · [专项](https://github.com/godotengine/godot/blob/277de86547d2db2477cf1c3bc4135c801bb064d0/scene/resources/packed_scene.cpp) | PackedScene 将节点树打包和实例化，支持对实例和资源的区别处理。 | 用两间复用同一道具的房间核验共享资产、独立状态和实例删除。 | MIT |

<a id="synthesis"></a>

### 自然语言布局与程序化世界

[对应项目计划与验收](roadmap-2026-12-02.md#synthesis) · [确定性场景组合](../docs/capabilities/deterministic-world-composer.md)

| 仓库与固定资料 | 上游预览 | 在 AgentScape 中借鉴或验证什么 | 仓库许可线索 |
| --- | --- | --- | --- |
| [allenai/procthor](https://github.com/allenai/procthor/blob/53d5bd4c8c96a699e6a615dc390abb670cc9d353/README.md) · [专项](https://github.com/allenai/procthor/blob/53d5bd4c8c96a699e6a615dc390abb670cc9d353/procthor/generation/__init__.py) | 把房屋生成拆为可组合的生成阶段，面向 AI2-THOR 交互环境。 | 用同种子生成房间、开口和家具，将通路宽度及任务物体可达性加入 WorldAcceptance。 | Apache-2.0 |
| [allenai/Holodeck](https://github.com/allenai/Holodeck/blob/362b8ed948b867b69a72f1f9491f4caa88419bfc/README.md) · [专项](https://github.com/allenai/Holodeck/blob/362b8ed948b867b69a72f1f9491f4caa88419bfc/ai2holodeck/generation/holodeck.py) | 从语言描述生成房间、检索资产并求解空间布局。 | 在工作间提示中加入矛盾约束，让现有 WorldIR 流程返回未满足项和可重试阶段。 | Apache-2.0 |
| [princeton-vl/infinigen](https://github.com/princeton-vl/infinigen/blob/53033dd55c7191cbc436be6ffbb63c026935a509/README.md) | 用程序化规则生成室内外场景与物体，支持成批构造变化样本。 | 固定规则版本，按种子留出未见布局。分别验收渲染结果、碰撞代理和感知条件。 | BSD-3-Clause |
| [mxgmn/WaveFunctionCollapse](https://github.com/mxgmn/WaveFunctionCollapse/blob/de7d22e705e816b62b4d613199d0463820fcaef3/README.md) | 通过局部邻接约束和传播生成图案或瓦片地图。 | 给园林廊道定义可接续模块，记录无解种子。生成完成后仍交给 Recast 检查连通性。 | 待核 |
| [DLR-RM/BlenderProc](https://github.com/DLR-RM/BlenderProc/blob/76bd8b82ee19489843578ff045298642197bf883/README.md) | Blender 离线程序化管线可生成渲染及深度、类别等标注。 | 用少量自有资产生成多视角参照，检查投影和遮挡。渲染工作放在离线服务。 | GPL-3.0 |

<a id="assets"></a>

### GLB 编译、部件、衍生物与准入

[对应项目计划与验收](roadmap-2026-12-02.md#assets) · [Object Forge 定点修正](../docs/modules/object-forge-refinement.md)

| 仓库与固定资料 | 上游预览 | 在 AgentScape 中借鉴或验证什么 | 仓库许可线索 |
| --- | --- | --- | --- |
| [KhronosGroup/glTF](https://github.com/KhronosGroup/glTF/blob/d6a5201586817a05eda54a95fb948f69778077c6/README.md) | glTF 规范规定节点、网格、动画、材质、扩展与二进制布局。 | 维护“可显示／需声明代理／无法接收”的输入矩阵，让未知必需扩展得到明确诊断。 | 待核 |
| [KhronosGroup/glTF-Validator](https://github.com/KhronosGroup/glTF-Validator/blob/40a561dad1bfaee4f1adbcb3d0fb0718fdf6b200/README.md) · [专项](https://github.com/KhronosGroup/glTF-Validator/blob/40a561dad1bfaee4f1adbcb3d0fb0718fdf6b200/ISSUES.md) | 校验器区分结构、数据和链接等错误，并给出机器可读的问题代码。 | 将坏 GLB 与合法但无法交互的 GLB 配对，分别断言格式错误和能力不足。 | Apache-2.0 |
| [donmccurdy/glTF-Transform](https://github.com/donmccurdy/glTF-Transform/blob/8e2a94a2616d293c4b503d0fb6a4b42e6ec7c62f/README.md) | 支持 glTF 读写、变换管线与命令行处理，可组合去重、压缩等步骤。 | 为每个视觉衍生物记录原件 hash、步骤和节点映射，检查关节及语义引用仍指向原部件。 | MIT |
| [KhronosGroup/glTF-Sample-Assets](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/README.md) · [专项](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/Models/ABeautifulGame/README.md) | 逐模型提供示例、扩展说明和版权信息，覆盖动画、材质等特性。 | 抽取许可清楚的模型建复杂度分层语料。在每个 fixture 上保留模型级来源。 | 待核 |
| [zeux/meshoptimizer](https://github.com/zeux/meshoptimizer/blob/2111560a8f647c51d0707b5e677019753e6ea080/README.md) · [专项](https://github.com/zeux/meshoptimizer/blob/2111560a8f647c51d0707b5e677019753e6ea080/src/simplifier.cpp) | 提供网格简化、属性误差控制与面向传输的编码。 | 在现有 LOD 编译中同时比较字节、误差、关键部件和碰撞代理。保留源模型。 | MIT |
| [KhronosGroup/glTF-Blender-IO](https://github.com/KhronosGroup/glTF-Blender-IO/blob/620515ef37b8f420b71b37fd8f4140637eb2b176/README.md) | Blender 与 glTF 之间的导入导出插件。 | 选含轴变换、重复实例和动画的自制柜门往返导出，检查米制尺度与铰链朝向。 | Apache-2.0 |
| [gkjohnson/urdf-loaders](https://github.com/gkjohnson/urdf-loaders/blob/c8c25c8cf6fcb84929b9a03ff866139a8a1e2a01/README.md) · [专项](https://github.com/gkjohnson/urdf-loaders/blob/c8c25c8cf6fcb84929b9a03ff866139a8a1e2a01/javascript/src/URDFLoader.js) | 把 URDF 链接、关节与坐标系加载进 Three.js 等宿主，附可操作示例。 | 用已知轴、单位和限位对照 GLB 的关节候选。导入的声明留待实际动作验证。 | Apache-2.0 |
| [SarahWeiii/CoACD](https://github.com/SarahWeiii/CoACD/blob/131010c4f03fec375ea88c5c6263f120046cb7f1/README.md) · [专项](https://github.com/SarahWeiii/CoACD/blob/131010c4f03fec375ea88c5c6263f120046cb7f1/public/coacd.cpp) | 以碰撞相关凹度做近似凸分解，将三角网格转为多个凸体。 | 离线比较柜体凹槽的 hull 数、误差和耗时，在门运动中检查通道是否被封死。 | MIT |
| [mikedh/trimesh](https://github.com/mikedh/trimesh/blob/28802bd988de46663ed599de475f72f3315f5d7c/README.md) | Python 三角网格工具可分析边界、体积、连通性和网格质量。 | 给资产编译服务加入同一坏网格语料，对非封闭、单位不明的输入返回具体诊断。 | MIT |
| [vlongle/articulate-anything](https://github.com/vlongle/articulate-anything/blob/b311003f8265c186314618a353089d0d86260a8f/README.md) · [专项](https://github.com/vlongle/articulate-anything/blob/b311003f8265c186314618a353089d0d86260a8f/articulate.py) | 用视觉语言模型生成、修正关节物体模型，仓库含关节建模管线。 | 比较“候选轴 → 隔离筛选 → 正式 Runtime 验证”各段误报。不能由模型自评授予动作。 | 待核 |
| [3dlg-hcvc/artiverse](https://github.com/3dlg-hcvc/artiverse/blob/44f3d41d015018e9b4dff2cbf01fd0892fe6b2c5/README.md) · [专项](https://github.com/3dlg-hcvc/artiverse/blob/44f3d41d015018e9b4dff2cbf01fd0892fe6b2c5/utils/render_part_articulation.py) | 提供真实关节物体的数据说明、查看器和运动渲染工具。 | 按部件、轴、限位选研究对照。逐项检查数据许可，另建可公开分发的自有夹具。 | 待核 |

<a id="providers"></a>

### 生成服务、资产来源与 Connector

[对应项目计划与验收](roadmap-2026-12-02.md#providers) · [生成运行时](../docs/modules/generation-runtime.md)

| 仓库与固定资料 | 上游预览 | 在 AgentScape 中借鉴或验证什么 | 仓库许可线索 |
| --- | --- | --- | --- |
| [microsoft/TRELLIS](https://github.com/microsoft/TRELLIS/blob/193e0502b5cb3eb5997ec457d5340e95d09b158e/README.md) · [专项](https://github.com/microsoft/TRELLIS/blob/193e0502b5cb3eb5997ec457d5340e95d09b158e/example.py) | 结构化 3D 表示可输出网格及其他表示，仓库带推理示例。 | 选一个来源清楚的输入，保留模型与产物摘要。网格走 GLB 准入，高斯走视觉路径，分别核对组件条款。 | MIT |
| [Tencent-Hunyuan/Hunyuan3D-2](https://github.com/Tencent-Hunyuan/Hunyuan3D-2/blob/f8db63096c8282cb27354314d896feba5ba6ff8a/README.md) | 形状生成与纹理处理可分阶段运行，公开了权重和推理说明。 | 记录各阶段耗时、显存、权重条款与失败产物。缺纹理时报告实际完成阶段。 | 待核 |
| [VAST-AI-Research/TripoSR](https://github.com/VAST-AI-Research/TripoSR/blob/107cefdc244c39106fa830359024f6a2f1c78871/README.md) | 从单张图像快速重建物体网格。 | 以自有杯子照片做最小 Connector 对照，分别报告几何输出与审核后真实取放。 | MIT |
| [Comfy-Org/ComfyUI](https://github.com/Comfy-Org/ComfyUI/blob/3b9177116cf537d4b31b5d09662743767dc60fa6/README.md) | 用节点图组织生成工作流，支持后端执行与任务队列。 | 把工作流版本、输入摘要、作业 ID 与 Artifact 关联，验证取消、重连及重复回执。 | GPL-3.0 |
| [allenai/objaverse-xl](https://github.com/allenai/objaverse-xl/blob/6996a3861b75abb0e0bb036a0766cf3263c708cd/README.md) | 跨来源 3D 资产元数据和下载处理工具。 | 把单个资产许可、来源和内容摘要带入资产库，逐物体确认可再分发范围。 | Apache-2.0 |
| [nerfstudio-project/nerfstudio](https://github.com/nerfstudio-project/nerfstudio/blob/50e0e3c70c775e89333256213363badbf074f29d/README.md) | 将采集数据、相机和神经场训练/导出组织为离线重建管线。 | 用自有实景照片构成重建测试集，检验相机尺度和可视范围，单列碰撞代理制作成本。 | Apache-2.0 |
| [ashawkey/stable-dreamfusion](https://github.com/ashawkey/stable-dreamfusion/blob/5550b91862a3af7842bb04875b7f1211e5095a63/readme.md) | 较早的扩散引导 NeRF 生成与网格导出参考实现。 | 对照从文字到网格的耗时和表面质量。模型权重、实现年龄及输出拓扑影响选型。 | Apache-2.0 |
| [HorizonRobotics/EmbodiedGen](https://github.com/HorizonRobotics/EmbodiedGen/blob/f0124197888c2b733e4eaa65acd81ad9cfda3b79/README.md) | 面向具身任务的三维资产与场景生成上游。 | 对照 Provider 已有的部件、抓取和 URDF 样本，分别核对来源、坐标、候选和真实 Runtime 验证。 | Apache-2.0 |
| [Tencent-Hunyuan/HY-World-2.0](https://github.com/Tencent-Hunyuan/HY-World-2.0/blob/df9988efb87bfc0f4947eb3889411cf957478b06/README.md) | 面向场景重建与生成的多模态世界模型，输出世界级产物。 | 通过 modal-world 对照视觉层、碰撞与导航的独立准入。记录一个失败或缺代理的生成世界。 | 待核 |
| [huggingface/diffusers](https://github.com/huggingface/diffusers/blob/facc812ea3c686f9a3d5d0503a4650d3ed0ff432/README.md) | 扩散模型推理管线覆盖图像生成等任务，调度器和模型版本可配置。 | 将 2D 参考图的模型、种子、许可与摘要传给下一段 3D 作业，重试时追溯实际输入。 | Apache-2.0 |
| [modal-labs/modal-examples](https://github.com/modal-labs/modal-examples/blob/cf66455ec9413c08a1a517606c7847c322e4725f/README.md) | 远程函数及 GPU 推理的官方示例，覆盖镜像、模型资源与作业运行。 | 给 Provider 侧冷启动、模型缓存与重复提交单独计时。AgentScape 通过 Capability/Job/Artifact 接收结果。 | MIT |

<a id="motion"></a>

### 物理、空间、导航与移动

[对应项目计划与验收](roadmap-2026-12-02.md#motion) · [六系统边界](../docs/architecture/world-runtime.md)

| 仓库与固定资料 | 上游预览 | 在 AgentScape 中借鉴或验证什么 | 仓库许可线索 |
| --- | --- | --- | --- |
| [dimforge/rapier.js](https://github.com/dimforge/rapier.js/blob/9f638c5384c282a8abd22515973ac7c82ccfbc43/README.md)（已归档） | Rapier JS 的历史绑定仓，首页明确说明代码已并入主仓。 | 核对旧研究的固定提交与当前锁定包。新 API 研究转向本节的 Rapier 主仓。 | Apache-2.0 |
| [jrouwe/JoltPhysics.js](https://github.com/jrouwe/JoltPhysics.js/blob/9d1d7aa73729b726c05402a28cbdbe129e5e2e43/README.md) | Jolt 的 JS/WASM 绑定提供刚体、约束、车辆和软体示例。 | 在可选后端跑同一个铰链限位与释放用例，记录缺失能力和 WASM 生命周期。 | MIT |
| [recastnavigation/recastnavigation](https://github.com/recastnavigation/recastnavigation/blob/9f4ce64458dfae86e1239c525ddc219c4e9e06f1/README.md) | Recast 建网、Detour 寻路与 Crowd、TileCache 等原生组件。 | 对照障碍变化后的脏瓦片边界与跨瓦片路径。失败时验证旧网仍可服务。 | Zlib |
| [isaac-mason/recast-navigation-js](https://github.com/isaac-mason/recast-navigation-js/blob/8a2ece9f8b4947fcb328e17c7ac76c41744021b3/README.md) · [专项](https://github.com/isaac-mason/recast-navigation-js/blob/8a2ece9f8b4947fcb328e17c7ac76c41744021b3/packages/recast-navigation-generators/src/generators/generate-tiled-nav-mesh.ts) | Recast 的 JS/WASM 绑定包含瓦片网格构建器及示例。 | 在现有 Worker 上测取消和迟到结果，只有相同 world/revision 的网格可以提交。 | MIT |
| [gkjohnson/three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh/blob/92072f8e98ca9756c16530934c5b5391351611c2/README.md) | 为 Three.js 网格建立 BVH，提供加速射线和空间查询。 | 用共享 geometry 和自定义 raycast 的宿主验证对象级安装、遮挡结果与解绑。 | MIT |
| [pmndrs/ecctrl](https://github.com/pmndrs/ecctrl/blob/e2cab804f9f15661a642e76f52d09f0b2db63f35/readme.md) | R3F + Rapier 的角色控制工具，包含接地、移动和动画处理。 | 用斜坡、台阶和运动平台比较脚底接触与状态转换，保留现有 Locomotion。 | MIT |
| [dimforge/rapier](https://github.com/dimforge/rapier/blob/475caa3ff4646fd9a796b67d14116256f4962bc7/README.md) · [专项](https://github.com/dimforge/rapier/blob/475caa3ff4646fd9a796b67d14116256f4962bc7/bindings/typescript/src.ts/control/character_controller.ts) | 现行 Rapier 主仓包含 TypeScript 角色控制绑定与形状查询。 | 以锁定版本测贴地、坡面和碰撞体查询，把控制器意图和实际位移分别记录。 | Apache-2.0 |

<a id="actors"></a>

### 人物、动画、NPC 与多角色仲裁

[对应项目计划与验收](roadmap-2026-12-02.md#actors) · [现有 NPC 专项](../tests/world/world-npc-system.test.js)

| 仓库与固定资料 | 上游预览 | 在 AgentScape 中借鉴或验证什么 | 仓库许可线索 |
| --- | --- | --- | --- |
| [pixiv/three-vrm](https://github.com/pixiv/three-vrm/blob/6282b176be7b1b7219c6567474dcac420915ecf8/README.md) | Three.js 的 VRM 化身加载与人形骨骼能力。 | 在桌面与低预算设备加载同一角色，验证骨骼、视线、脚底偏移及卸载资源。逐个审核角色素材。 | MIT |
| [Mugen87/yuka](https://github.com/Mugen87/yuka/blob/10591304811222d6856020d5de129b39ef43b58d/README.md) · [专项](https://github.com/Mugen87/yuka/blob/10591304811222d6856020d5de129b39ef43b58d/src/steering/SteeringManager.js) | 包括 steering、目标和实体管理的 JS 游戏 AI 库。 | 以短距离跟随和巡逻比较邻域选择及转向，速度提交仍走现有角色控制入口。 | MIT |
| [snape/RVO2](https://github.com/snape/RVO2/blob/662cbf725384f986b2460995564e186486c3f217/README.md) | 二维 ORCA 互惠避碰实现，可比较多主体在窄通道中的局部运动。 | 固定对向角色数量与门宽，分别计时、碰撞和饥饿。楼梯及动态物理由 Runtime 复验。 | Apache-2.0 |
| [behavior3/behavior3js](https://github.com/behavior3/behavior3js/blob/31fd3bf634eae9722967b4cded4534ed50aff5fe/README.md) | 行为树的 JS 实现，提供条件、组合与执行节点。 | 对照巡逻中断、等待和恢复的状态表示，先复用现有 NPC 策略与取消信号。 | MIT |
| [joonspk-research/generative_agents](https://github.com/joonspk-research/generative_agents/blob/fe05a71d3e4ed7d10bf68aa4eda6dd995ec070f4/README.md) | 模拟角色具有记忆、反思和规划，附小镇观察与回放。 | 只向角色投影自己经历的事件，测试恢复后记忆边界及每次决策的调用预算。 | Apache-2.0 |
| [a16z-infra/ai-town](https://github.com/a16z-infra/ai-town/blob/5c91ce6f83cc62e1bc5bf2e3f51732c455064b9d/README.md) | 可部署的 AI 小镇示例，将角色对话、移动与持久化串起来。 | 比较两名角色会面、对话后继续任务的用户体验。重开后的事实由共享世界核对。 | MIT |

<a id="scale"></a>

### 地形、植被、分区与资源流送

[对应项目计划与验收](roadmap-2026-12-02.md#scale) · [分块管线实测](v2-expansion-visual-pipeline-browser-baseline-2026-11-30.json)

| 仓库与固定资料 | 上游预览 | 在 AgentScape 中借鉴或验证什么 | 仓库许可线索 |
| --- | --- | --- | --- |
| [NASA-AMMOS/3DTilesRendererJS](https://github.com/NASA-AMMOS/3DTilesRendererJS/blob/3b6baf2fb837ae36d5fba9b4a34a2d2d977cd705/README.md) · [专项](https://github.com/NASA-AMMOS/3DTilesRendererJS/blob/3b6baf2fb837ae36d5fba9b4a34a2d2d977cd705/src/core/renderer/tiles/TilesRendererBase.js) | 按视点和误差遍历 3D Tiles，并管理下载、解析及驻留。 | 拿有再分发许可的外部 tileset 测远近切换、取消及迟到资源释放，同时跑原碰撞路径。 | Apache-2.0 |
| [CesiumGS/3d-tiles](https://github.com/CesiumGS/3d-tiles/blob/b4eedf8fa441beb7360d25d30903a6672cff5f1e/README.md) | 异构空间数据分层、包围体与瓦片内容的交换规范。 | 对显式层级、变换和不支持的扩展做夹具。清楚报告当前支持的 tileset 子集。 | 待核 |
| [visgl/loaders.gl](https://github.com/visgl/loaders.gl/blob/e9ef4b099d1982d669e13a0dfb9acf9beaa28e08/README.md) | 面向大数据可视化的加载器集合，含多种格式和 Worker 方案。 | 将下载、解码及上传分开计时，对照大块输入的临时内存和取消时的资源释放。 | 待核 |
| [IceCreamYou/THREE.Terrain](https://github.com/IceCreamYou/THREE.Terrain/blob/f4140c18e6718afa9ba06b69b4a308550af4daed/README.md) | Three.js 高度场生成、材质混合与地形散布工具。 | 以同一种子检查分区边界、法线、装饰与地形代理的一致性。 | MIT |
| [dgreenheck/ez-tree](https://github.com/dgreenheck/ez-tree/blob/dcf309bd86bd521083d9c70f01f2de45fdc7c457/README.md) | 由参数生成树干、枝叶的程序化树木工具。 | 为同一树种生成近、中、远外观，区分可穿越装饰和参与碰撞的树干。 | MIT |
| [CesiumGS/cesium](https://github.com/CesiumGS/cesium/blob/a1c8d2a35bb31246738eb63bc21395ea002e38ab/README.md) | 浏览器地理可视化引擎，含地形、影像和分层内容流送。 | 借鉴长距离飞行和快速相机跳转的负载。保持本地世界单位与寻路精度。 | Apache-2.0 |

<a id="visual"></a>

### 高斯场景、天气与高保真渲染

[对应项目计划与验收](roadmap-2026-12-02.md#visual) · [高斯预算回归](../tests/world/gaussian-runtime-budget.test.js)

| 仓库与固定资料 | 上游预览 | 在 AgentScape 中借鉴或验证什么 | 仓库许可线索 |
| --- | --- | --- | --- |
| [sparkjsdev/spark](https://github.com/sparkjsdev/spark/blob/f94964a712e217b7121ae642299fdac6041e5a12/README.md) · [专项](https://github.com/sparkjsdev/spark/blob/f94964a712e217b7121ae642299fdac6041e5a12/src/SplatMesh.ts) | Three.js 高斯渲染器，支持专用 splat 表示与加载。 | 给现有全保真解码准备带方向色、透明和旋转的夹具，记录设备准入、像素差及内存。 | MIT |
| [playcanvas/supersplat](https://github.com/playcanvas/supersplat/blob/ba3678ef730afa802f06954d0d65619c1b588bd0/README.md) | 面向高斯点的浏览器编辑器，提供选择、变换等操作。 | 把裁剪前后固定机位图与原始源文件绑定。视觉编辑须能撤销并持续引用原件。 | MIT |
| [playcanvas/splat-transform](https://github.com/playcanvas/splat-transform/blob/6e2895741141993653ea674269ecd1fdd2375088/README.md) | 高斯场景格式转换与离线处理 CLI。 | 比较衍生档的字节、首屏和外观误差，把转换参数写入资产谱系。 | MIT |
| [gkjohnson/three-gpu-pathtracer](https://github.com/gkjohnson/three-gpu-pathtracer/blob/b29dc85247e80473a59cf309465faaa66cbebe57/README.md) | 基于 Three.js 与 BVH 的渐进路径追踪。 | 作为作品封面离线对照，测收敛时间和变更后重置。交互帧保持原管线。 | MIT |
| [Alchemist0823/three.quarks](https://github.com/Alchemist0823/three.quarks/blob/9d0445c5949c7da570f412ad7007efecd0357886/README.md) | Three.js 粒子/VFX 系统，提供批处理和渲染器实现。 | 用同一阵雨比较绘制次数与近景开销，由固定 tick 天气状态驱动视觉效果。 | MIT |
| [takram-design-engineering/three-geospatial](https://github.com/takram-design-engineering/three-geospatial/blob/b012ad06d858fc035d88aacfd73f092f93c994e4/README.md) | 提供大气、天空、云等 Three.js 地理渲染模块，列出后端支持情况。 | 固定太阳角和相机测试两种后端的画面、耗时与回退，再决定选用哪个效果。 | MIT |
| [pmndrs/postprocessing](https://github.com/pmndrs/postprocessing/blob/a1f103559d15cf56cbcbb15d4373711b09418f3f/README.md) | Three.js 的效果组合与后处理管线，说明颜色空间和抗锯齿设置。 | 用真实分辨率测试辉光、色调、UI 叠层和缩放，记录帧时间及色彩误差。 | Zlib |
| [KhronosGroup/KTX-Software](https://github.com/KhronosGroup/KTX-Software/blob/983695c105618462b8e96458b378222e99faec98/README.md) | KTX 纹理容器、编解码工具和一致性测试。 | 用一套自有贴图比较传输字节、转码峰值和设备纹理格式覆盖。 | 待核 |
| [nerfstudio-project/gsplat](https://github.com/nerfstudio-project/gsplat/blob/512d366b67073d77ca099ede742683c165dfc23b/README.md) | CUDA 高斯光栅化与训练/投影研究工具。 | 离线制作小场景参照图，比较浏览器投影与混合差异，记录相机与色彩设置。 | Apache-2.0 |

<a id="studio"></a>

### Studio 编辑、Prefab 与时间轴

[对应项目计划与验收](roadmap-2026-12-02.md#studio) · [Prefab 集成用例](../tests/integration/scene-prefab.test.js)

| 仓库与固定资料 | 上游预览 | 在 AgentScape 中借鉴或验证什么 | 仓库许可线索 |
| --- | --- | --- | --- |
| [theatre-js/theatre](https://github.com/theatre-js/theatre/blob/6ea82b938ea49609489f6377ded693ccc6ee8f5b/README.md) · [专项](https://github.com/theatre-js/theatre/blob/6ea82b938ea49609489f6377ded693ccc6ee8f5b/packages/studio/LICENSE) | 可视化运动设计与时间轴，Core 和 Studio 采用不同许可。 | 参考区间插值、暂停和定位，核验存档游标。Core 为 Apache-2.0，Studio 为 AGPL-3.0。 | Apache-2.0 |
| [dockview/dockview](https://github.com/dockview/dockview/blob/ba28be41ee7cd0d80d1b33cc894dfab8ce05e8f2/README.md) | 可停靠的分栏、标签和持久化布局，社区包和企业功能分开。 | 测试工作区布局重开、小屏还原和面板移除。选功能时核对具体包条款。 | 待核 |
| [pmndrs/leva](https://github.com/pmndrs/leva/blob/402a1e9d0899e6d384993aaffe8dc0d2c39110e1/README.md) | React 的属性调节面板，适合快速检查参数和控件交互。 | 比较拖动预览与松手提交，避免每个中间值都产生一个世界修订。 | MIT |
| [xyflow/xyflow](https://github.com/xyflow/xyflow/blob/9635a064f9d44cc10c460e3a0c9ca20ad0852450/README.md) | 面向节点编辑器的交互组件，可展示连接、端口和选择。 | 将 RuleGraph 或生成工作流的诊断定位到节点，修改仍经原规则契约。 | MIT |
| [storybookjs/storybook](https://github.com/storybookjs/storybook/blob/18ce75a7cc0124c3f16863bbea4b8c7afb31f608/README.md) | 独立呈现组件、状态和交互用例的工作台。 | 使用真实 Studio 页面与 Playwright 验证作业超时、冲突、可重试及已验证状态。 | MIT |
| [fabricjs/fabric.js](https://github.com/fabricjs/fabric.js/blob/37eaafb0a0fa9983ebdf0b387a5231febac2681a/README.md) | 带对象模型、变换和序列化的 2D Canvas/SVG 编辑工具。 | 对照图片工作区中的裁剪、遮罩、导出与撤销。大图预算在原输入管线验收。 | MIT |

<a id="audio"></a>

### 空间音频、乐器与自适应音乐

[对应项目计划与验收](roadmap-2026-12-02.md#audio) · [音频与自适配音乐](../docs/audio-runtime-and-adaptive-music.md)

| 仓库与固定资料 | 上游预览 | 在 AgentScape 中借鉴或验证什么 | 仓库许可线索 |
| --- | --- | --- | --- |
| [Tonejs/Tone.js](https://github.com/Tonejs/Tone.js/blob/b48d2990b92e8c1068ea912a43dd5fd3ac6f64c3/README.md) · [专项](https://github.com/Tonejs/Tone.js/blob/b48d2990b92e8c1068ea912a43dd5fd3ac6f64c3/Tone/core/clock/Transport.ts) | Web Audio 音乐框架，Transport 区分节拍、音频时钟与调度。 | 用音乐厅的鼓验证下一拍进入、暂停再开与准确停音，同时输出 Headless 的逻辑事件。 | MIT |
| [goldfire/howler.js](https://github.com/goldfire/howler.js/blob/1d3053576a860e9854645493ad6c4a72c6cc6e45/README.md) | 浏览器音频库包含声道管理、空间音源和设备兼容处理。 | 切换世界时检查位置、音量和循环声部释放。用户激活失败须能恢复。 | MIT |
| [GoogleChromeLabs/web-audio-samples](https://github.com/GoogleChromeLabs/web-audio-samples/blob/e7c0e7276a526b5394a836716ce25aa8cd26ebdb/README.md) | Chrome Web Audio 团队的示例，涵盖 AudioWorklet 等浏览器音频技术。 | 在目标浏览器测首个用户手势、上下文挂起和恢复，记录是否真正出声。 | Apache-2.0 |
| [Tonejs/Midi](https://github.com/Tonejs/Midi/blob/1d3a1f539a2de55a448687285a393bc3aff7da1a/README.md) | 解析、编辑和写入 MIDI，暴露轨道、音符与时间信息。 | 用自有 MIDI 检查节奏和力度映射。存档记录播放意图和资源引用。 | MIT |
| [WebAudio/web-audio-api](https://github.com/WebAudio/web-audio-api/blob/42e974ad6a627b8791e75e876dd00a181929ab7f/README.md) | W3C 音频图、AudioContext、调度和空间声源规范。 | 明确模拟 tick 与音频秒数的映射，测试无声设备及暂停时的结果语义。 | 待核 |

<a id="agents"></a>

### Agent Host、MCP、任务执行与工具诊断

[对应项目计划与验收](roadmap-2026-12-02.md#agents) · [任务执行分阶段](../docs/architecture/agent-execution.md)

| 仓库与固定资料 | 上游预览 | 在 AgentScape 中借鉴或验证什么 | 仓库许可线索 |
| --- | --- | --- | --- |
| [modelcontextprotocol/typescript-sdk](https://github.com/modelcontextprotocol/typescript-sdk/blob/5ee54ee30ddc00a914a3d981880f87fdce0e6246/README.md) | 官方 MCP TypeScript 客户端、服务端及传输实现。 | 用正式客户端对照协议协商、工具目录、取消与会话关闭，记录所测版本。 | 待核 |
| [modelcontextprotocol/inspector](https://github.com/modelcontextprotocol/inspector/blob/2069a1a4d8c777360621f4c90c04017012bd5fae/README.md) · [专项](https://github.com/modelcontextprotocol/inspector/blob/2069a1a4d8c777360621f4c90c04017012bd5fae/clients/cli/README.md) | 可通过 UI 或 CLI 查看并调用 MCP 服务工具，支持协议诊断。 | 把私有世界与 Studio bridge 各做一次连接、断线和重连，保留工具回执。 | 待核 |
| [modelcontextprotocol/modelcontextprotocol](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/fc5ae9668276a3acec47edcc16ef80f2e522c0f9/README.md) | 协议规范与变更依据，定义工具、资源、能力协商等边界。 | 保存当前协议版本的工具 schema 与错误夹具，复测旧客户端的兼容范围。 | 待核 |
| [langchain-ai/langgraphjs](https://github.com/langchain-ai/langgraphjs/blob/00de0558c1be115f565583614a64887a7100f080/README.md) | 用图描述可恢复的 Agent 执行步骤，支持持久化与中断。 | 对照任务恢复点保留哪些信息，动作提交后按真实 revision 重新观察。 | MIT |
| [vercel/ai](https://github.com/vercel/ai/blob/2a231338a6ace6644adc821894884fd35b631a1d/README.md) | 统一模型调用与流式工具回合的 TypeScript 工具集。 | 用记录好的供应商回执测试流中断、取消、用量和部分工具调用。继续使用现有网关。 | 待核 |
| [agentskills/agentskills](https://github.com/agentskills/agentskills/blob/83021e2be457a9b6679148719c1f6074f0ad975e/README.md) | 以文件组织可发现的 Agent 技能，区分描述、指令和附属资源。 | 对照技能发现与动作权限边界。引入示例时分别核对文档和代码条款。 | Apache-2.0 |

<a id="evaluation"></a>

### 具身感知、任务验证与开放世界评测

[对应项目计划与验收](roadmap-2026-12-02.md#evaluation) · [可执行基准](../dev/benchmarks/README.md)

| 仓库与固定资料 | 上游预览 | 在 AgentScape 中借鉴或验证什么 | 仓库许可线索 |
| --- | --- | --- | --- |
| [allenai/ai2thor](https://github.com/allenai/ai2thor/blob/24f79883b4889e3f0e6f4ae301808b9025872dfc/README.md) · [专项](https://github.com/allenai/ai2thor/blob/24f79883b4889e3f0e6f4ae301808b9025872dfc/ai2thor/controller.py) | 具身智能环境带可交互家庭物体、动作反馈及环境元数据。 | 把开柜取杯拆成可见、可达、持有、放置四项后置条件，对每一项配置失败场景。 | Apache-2.0 |
| [facebookresearch/habitat-lab](https://github.com/facebookresearch/habitat-lab/blob/0fb6f43ffe806a8088a171b036336c093bcf604e/README.md) · [专项](https://github.com/facebookresearch/habitat-lab/blob/0fb6f43ffe806a8088a171b036336c093bcf604e/habitat-lab/habitat/core/embodied_task.py) | 将 episode、传感器、任务动作和度量拆开，允许独立评估策略。 | 让 Explorer 只获角色观测，Evaluator 从 Runtime 判定达标，并保存种子与停止原因。 | MIT |
| [facebookresearch/habitat-sim](https://github.com/facebookresearch/habitat-sim/blob/57ee4941dc4765240f0f91f70b2c97a919bf9038/README.md)（已归档） | 高性能 3D 具身模拟器，可按代理设置传感器。仓库已归档。 | 取相机和坐标约定作离线对照，记录数据集与物理参数，避免依赖其持续维护。 | MIT |
| [Farama-Foundation/Minigrid](https://github.com/Farama-Foundation/Minigrid/blob/8adf9d7053e501cab3fae1f8c94553909b8975d9/README.md) · [专项](https://github.com/Farama-Foundation/Minigrid/blob/8adf9d7053e501cab3fae1f8c94553909b8975d9/minigrid/minigrid_env.py) | 小型网格环境展示有限视野、固定种子、终止与截断语义。 | 先对静默、超时和空操作做判分自测，再在真实三维任务上复用终止口径。 | 待核 |
| [Farama-Foundation/PettingZoo](https://github.com/Farama-Foundation/PettingZoo/blob/ef25024ca0083597a21ee02c7f73c5d965e5efe9/README.md) | 多智能体环境规范含轮流行动与并行行动两种接口。 | 明确两个角色抢同一物体时的提交顺序，并独立记录每个角色的停止原因。 | MIT |
| [askforalfred/alfred](https://github.com/askforalfred/alfred/blob/f91f4c0c96c7a29f33d0557f86b0a21035379b3b/README.md) · [专项](https://github.com/askforalfred/alfred/blob/f91f4c0c96c7a29f33d0557f86b0a21035379b3b/models/eval/eval_task.py) | 家庭长指令任务基准，包含轨迹、目标与按任务评估的代码。 | 同时报告子目标完成率与整段任务成功率，按见过/未见布局分开统计。 | MIT |
| [Hongcheng-Gao/SpatialWorld](https://github.com/Hongcheng-Gao/SpatialWorld/blob/f47b1e091985a7f141db8d93c6822b42663cc1da/README.md) | 跨模拟器的多模态空间任务与观测—动作评测协议。 | 对同一未知场景保留第一人称观测序列，分别统计定位、交互及结束误报。 | 待核 |
| [StanfordVL/BEHAVIOR-1K](https://github.com/StanfordVL/BEHAVIOR-1K/blob/336bf9ac7cff13e307a07e1a8c1d09fb3a126536/README.md) | 一套面向大量日常活动的具身研究环境、任务与资产。 | 挑可用现有动作表达的日常任务，记录初态谓词与完成条件，逐项审查资产使用范围。 | MIT |
| [mani-skill/ManiSkill](https://github.com/mani-skill/ManiSkill/blob/62ff3a5896b4d5b4cf0ac4c8d79afe600c9404a3/README.md) | 面向操作技能的 GPU 并行仿真和评测工具。 | 参考同任务多初态的统计设计。把桌面浏览器耗时、独立判分与训练吞吐量分列。 | Apache-2.0 |
| [threedworld-mit/tdw](https://github.com/threedworld-mit/tdw/blob/e28687dac79ef7a2aa25cc41569154b550e3fb84/README.md) | ThreeDWorld 用控制器驱动具备图像、音频和物理交互的模拟环境。 | 设计同一事件的声音、视野、接触观测对照，只判该角色和 tick 能取得的证据。 | BSD-2-Clause |
| [xavierpuigf/virtualhome](https://github.com/xavierpuigf/virtualhome/blob/58970fd80951c2eaa1af713e0917d1a105353ad8/README.md) | 以可执行家庭活动脚本和环境状态描述多角色任务。 | 把“走近、打开、拿取”与场景图终态配对，加入物体缺失和步骤次序错误的负例。 | MIT |

<a id="storage"></a>

### 作品包、存档、迁移与可追溯性

[对应项目计划与验收](roadmap-2026-12-02.md#storage) · [世界作品包](../docs/world-package.md)

| 仓库与固定资料 | 上游预览 | 在 AgentScape 中借鉴或验证什么 | 仓库许可线索 |
| --- | --- | --- | --- |
| [ipld/specs](https://github.com/ipld/specs/blob/a7b9376ebd43aeabba7d78487db3d9df456b7714/README.md)（已归档） | IPLD 旧规范仓说明了内容块和链接，并明确指向新的维护位置。 | 用于追踪历史引用，新增格式研究按本节的 ipld/ipld 固定资料核对。 | 待核 |
| [dexie/Dexie.js](https://github.com/dexie/Dexie.js/blob/d9b3642ee2c69423834be47b89e6f85fc76b26e6/README.md) · [专项](https://github.com/dexie/Dexie.js/blob/d9b3642ee2c69423834be47b89e6f85fc76b26e6/src/classes/transaction/transaction.ts) | IndexedDB 封装含事务、索引及版本迁移。 | 在实际浏览器模拟存储配额不足和旧 schema 升级，打开失败时保全当前作品。 | Apache-2.0 |
| [w3c/IndexedDB](https://github.com/w3c/IndexedDB/blob/f9f83f196f8501429282ff1747ebcbe35d41381a/README.md) | IndexedDB 标准给出事务范围、并发和版本变更语义。 | 核对草稿、资产、代码项目分库的提交边界，专测另一标签页阻塞升级。 | 待核 |
| [git-lfs/git-lfs](https://github.com/git-lfs/git-lfs/blob/2af48dcab2e80ffe0ba22f583137d720426e56e3/README.md) · [专项](https://github.com/git-lfs/git-lfs/blob/2af48dcab2e80ffe0ba22f583137d720426e56e3/docs/spec.md) | 用小型指针引用按摘要标识的大内容，规范定义指针字段。 | 对照作品包中的 hash、size 和缺失块错误，测中断恢复后读取的字节是否完整。 | 待核 |
| [ipld/ipld](https://github.com/ipld/ipld/blob/74e124966de8706b459d6ceb3044655dccb0f6a3/README.md) | IPLD 现行资料库维护内容寻址、链接、数据模型及规范。 | 验证同一资源跨世界去重和版本回滚，沿用已有 WorldStorage 的编码与完整性验证。 | 待核 |

<a id="network"></a>

### 共享编辑、房间同步与服务运行

[对应项目计划与验收](roadmap-2026-12-02.md#network) · [现有共享方式](../docs/architecture/shared-world-repository.md)

| 仓库与固定资料 | 上游预览 | 在 AgentScape 中借鉴或验证什么 | 仓库许可线索 |
| --- | --- | --- | --- |
| [colyseus/colyseus](https://github.com/colyseus/colyseus/blob/7ec712e979e46ccb4cfeb0ceb30d6f5cc52a94f1/README.md) · [专项](https://github.com/colyseus/colyseus/blob/7ec712e979e46ccb4cfeb0ceb30d6f5cc52a94f1/packages/core/src/Room.ts) | 服务端 Room、状态同步和客户端重连面向多人游戏。 | 在独立房间原型中模拟两个客户端抢物体和掉线重连，由单一 Runtime 仲裁。 | MIT |
| [yjs/yjs](https://github.com/yjs/yjs/blob/15b0a622be2523d5060f78c57c4f7dba6a5e7132/README.md) · [专项](https://github.com/yjs/yjs/blob/15b0a622be2523d5060f78c57c4f7dba6a5e7132/src/utils/UndoManager.js) | 共享数据类型、事务和按操作来源撤销，用于协同编辑。 | 先对代码文本/备注做离线编辑汇合试验，物理位置继续由仿真写入。 | 待核 |
| [automerge/automerge](https://github.com/automerge/automerge/blob/0af6d0e0dafe34d44a1547e3a2f31a431f9eae7d/README.md) | 支持离线并发编辑以及历史合并的 CRDT 数据结构。 | 与 Yjs 用同一份文档测同步体积、冲突展示和撤销，达到真实协作需求才选型。 | MIT |
| [networked-aframe/networked-aframe](https://github.com/networked-aframe/networked-aframe/blob/13c9795194e8cbbb41c7e01f45f9302d1769cf9d/README.md) | 给 A-Frame 场景中的网络实体和组件提供复制与适配器。 | 对照化身临时姿态和持久实体的生命周期，测试离开房间后 ghost 是否清理。 | MIT |
| [socketio/socket.io](https://github.com/socketio/socket.io/blob/6bc7358f591ad08cb3dbf1f7eee2a2b2ef01982c/README.md) | 面向双向事件的连接、房间与重连工具。 | 模拟断线重发同一命令，核验请求幂等、确认和过滤视图，并测恢复耗时。 | MIT |

<a id="science"></a>

### 机械装置、电路与可测量实验

[对应项目计划与验收](roadmap-2026-12-02.md#science) · [物理契约](../docs/modules/physics.md)

| 仓库与固定资料 | 上游预览 | 在 AgentScape 中借鉴或验证什么 | 仓库许可线索 |
| --- | --- | --- | --- |
| [sharpie7/circuitjs1](https://github.com/sharpie7/circuitjs1/blob/dd47cf43a1baa91e2d6ae0f5884ccf0f589989bf/README.md) · [专项](https://github.com/sharpie7/circuitjs1/blob/dd47cf43a1baa91e2d6ae0f5884ccf0f589989bf/src/com/lushprojects/circuitjs1/client/CirSim.java) | 浏览器电路模拟器中可研究元件方程装配、步进和读数。 | 仅作算法及演示对照，用已知电阻网的解析解验电压/电流。GPL 实现单独审视。 | GPL-2.0 |
| [ra3xdh/qucs_s](https://github.com/ra3xdh/qucs_s/blob/c0edcb025a4e32269c1203b81f0839996b4fda81/README.md) | 桌面电路编辑器连接 SPICE 等后端，区分原理图与求解器。 | 用相同直流电路生成离线参照，记录单位、拓扑错误和无法求解时的诊断。 | GPL-2.0 |
| [google-deepmind/mujoco](https://github.com/google-deepmind/mujoco/blob/f953e5ba32f862adad76447ba3ca44576c5c2486/README.md) | 含接触、关节和约束的动力学模拟器。 | 以简单摆或限位铰链比较轨迹和容差，保留现有物理后端作为世界的实际执行者。 | Apache-2.0 |
| [projectchrono/chrono](https://github.com/projectchrono/chrono/blob/8f15dbcd35cfeb2ff58ba4cf6a14cad784e58a54/README.md) | 多体动力学包含车辆、悬挂和机械系统示例。 | 对照滑轮/小车的解析或参考曲线，先明确时间步和测量误差再考虑可选能力。 | BSD-3-Clause |
| [InteractiveComputerGraphics/PositionBasedDynamics](https://github.com/InteractiveComputerGraphics/PositionBasedDynamics/blob/10a70bc146a97873dc3c8fef372f5217e010542e/README.md) | 研究用基于位置的约束求解，包含布料和可变形体。 | 以两点悬挂布料测试约束伸长、稳定和步长敏感性，将视觉效果与量测结果分别报告。 | MIT |

<a id="xr"></a>

### XR、输入与设备兼容

[对应项目计划与验收](roadmap-2026-12-02.md#xr) · [宿主生态路线](../docs/agentscape-architecture-roadmap.md)

| 仓库与固定资料 | 上游预览 | 在 AgentScape 中借鉴或验证什么 | 仓库许可线索 |
| --- | --- | --- | --- |
| [immersive-web/webxr-samples](https://github.com/immersive-web/webxr-samples/blob/6d548461574f733e2d0578deb32b6f0387735dab/immersive-vr-session.html) · [专项](https://github.com/immersive-web/webxr-samples/blob/6d548461574f733e2d0578deb32b6f0387735dab/input-selection.html) | 官方样例直接展示会话进入、输入选择、参考空间和设备生命周期。 | 从单个选择动作起步，真机测试结束会话后普通相机、输入监听器和循环恢复。 | MIT |
| [pmndrs/xr](https://github.com/pmndrs/xr/blob/0e1acd868ca744032240db819d1e428bd1812901/README.md) | 将 WebXR 输入和交互接入 React Three Fiber。 | 在已有 R3F 宿主检查手柄选物、可达范围和退出后的控制权。 | 待核 |
| [aframevr/aframe](https://github.com/aframevr/aframe/blob/022bcc5f6eef09ff60d3f2110604c78cae0cd5b1/README.md) | 用实体/组件和声明式场景制作浏览器 VR 项目，提供交互示例。 | 用其桌面与头显交互流程对照同一物体的选择与反馈，只研究交互约定。 | MIT |
| [immersive-web/webxr](https://github.com/immersive-web/webxr/blob/dac1745302be7696c48ff2023e505cc439c821df/README.md) | WebXR Device API 规范涵盖会话、参考空间、输入与特征协商。 | 给无设备、权限拒绝、会话被系统结束各做一项回退，绑定具体头显与浏览器记录。 | 待核 |

<a id="worlds"></a>

### 示例世界、世界馆与内容制作

[对应项目计划与验收](roadmap-2026-12-02.md#worlds) · [完整场景研究及运行边界](../dev/experiments/threejs-worlds-research/reports/RUNTIME-VALIDATION.md)

| 仓库与固定资料 | 上游预览 | 在 AgentScape 中借鉴或验证什么 | 仓库许可线索 |
| --- | --- | --- | --- |
| [greenwoodpro/astra-3d-mini-worlds](https://github.com/greenwoodpro/astra-3d-mini-worlds/blob/1a4b3325bb5a6f97123545881aae253d4c0ef745/README.md) · [专项](https://github.com/greenwoodpro/astra-3d-mini-worlds/blob/1a4b3325bb5a6f97123545881aae253d4c0ef745/forest/src/world/NatureWorld.ts) | 提供城市街角、四季森林小屋、樱花小镇三套 React/Three.js 小世界。 | 抽取构图、四季与沿轨运动设计，分别制作参考机位和可行走路径。 | MIT |
| [jstrait/city-tour](https://github.com/jstrait/city-tour/blob/4e35fbea591232f663db975b51ac0e67a74d525e/README.md) | 把城市生成拆成地形、道路和建筑等步骤，并自动运镜。 | 把路网种子与人行路径联动测试，检查生成画面中可走的路是否真的连通。 | MIT |
| [swift502/Sketchbook](https://github.com/swift502/Sketchbook/blob/62f4b7986fd1ce1e4f91daba89ef032c20a6ce55/README.md)（已归档） | 包含第三人称角色及载具交互的早期 Three.js 游乐场，已归档。 | 录入上车/离开载具的交互序列作设计参考。旧版依赖和资源要独立核实。 | MIT |
| [bhoot1234567890/sandbox-world](https://github.com/bhoot1234567890/sandbox-world/blob/46d6e156b548860322f4dcc7796a54370edc5e24/README.md) | 程序地形、天空、水与角色控制组成浏览器沙盒。 | 取水岸、阴影和控制反馈作视觉对照。未识别仓库许可时仅作观察。 | 待核 |
| [paraldaMeta/mirage-engine](https://github.com/paraldaMeta/mirage-engine/blob/51b00c3f99caff54e292244912238d10c441adfa/README.md) · [专项](https://github.com/paraldaMeta/mirage-engine/blob/51b00c3f99caff54e292244912238d10c441adfa/examples/hello-courtyard/scripts/verify.mjs) | Mirage 用 site plan 和模块构建 Three.js 世界，示例附脚本化行走验证。 | 让 Creator 写一个陌生庭院，Explorer 根据公开动作探索。独立验证路径和恢复后的新动作。 | MIT |
| [enestaylan/roamwright](https://github.com/enestaylan/roamwright/blob/c926975e2c699decccaab27e98eabc71b03dbb4b/README.md) · [专项](https://github.com/enestaylan/roamwright/blob/c926975e2c699decccaab27e98eabc71b03dbb4b/examples/viaduct.html) | 用共享高度场放置河谷、桥梁与植被，并驱动天气和人物路线。 | 用同一地表生成桥脚、导航和观景路线，检查桥下与桥面高度不会混淆。 | MIT |
| [ryanfitzpatrickio/threejs-playground](https://github.com/ryanfitzpatrickio/threejs-playground/blob/bec6cda747d14ae757946f21f5bb76bc719f9c0d/README.md) | Dreamfall 收录街区、流送世界、车辆等多类 Three.js 场景。 | 选单一场景比较远景到近景的切换和地表碰撞，资产与设备条件单列。 | MIT |
| [TheNonFungibleHuman/Aether-worlds](https://github.com/TheNonFungibleHuman/Aether-worlds/blob/cb0b40a2e111bfff47ed5858cca54ab005640d4e/README.md) | 五个由滚动驱动的程序化 WebGL 世界，以镜头切换串联。 | 对照灵感宇宙的转场与减弱动画模式，作品目录仍标注可探索范围。 | 待核 |
| [aronprins/open-world-builder](https://github.com/aronprins/open-world-builder/blob/5b100ccdede1b99cf14d7ddc6b88598d270af09b/README.md) | 由内容包、世界编辑和运行组成的浏览器构建器。 | 研究基础包与主题包如何发现资源，AGPL 仓库作内容组织参考。 | AGPL-3.0 |
| [AskAlice/threejs-worldgen](https://github.com/AskAlice/threejs-worldgen/blob/a179054f90e714dea7bdb647176996c31ec657eb/README.md) | 把生物群系、地形与道具等生成器组织成可组合模块。 | 固定种子替换一类生成模块，检查其边界、碰撞代理与旧世界恢复情况。 | Apache-2.0 |
| [CatsJuice/random-city](https://github.com/CatsJuice/random-city/blob/9b4d8829fd6057be8f94c1fafd5a1ffa6b476504/README.md) | 程序生成城市街区及楼宇的视觉作品。 | 在世界馆用同一机位比较街区密度、镜头可读性和角色尺度。 | 待核 |
| [abenoharukas/forest-scene](https://github.com/abenoharukas/forest-scene/blob/985eb4b7494f284fc6f774808724c0361f0f03d8/README.md) | 以程序化种子组织森林、天气与植被表现的小场景。 | 检验只存 seed 时哪些状态会丢失，另存角色、玩家编辑及生成器版本。 | 待核 |
| [barrulus/proceduralterrains](https://github.com/barrulus/proceduralterrains/blob/493a4cd6cb7a7c4fe6af9822fc9fefbd23e9f2ea/README.md)（派生仓） | 展示平铺、无限与行星地形以及云、水和导出。 | 把 GPU 视觉地形与 CPU 地表采样对照，固定边界点核对角色接地和路径。 | MIT |
| [elberacasa/claudeage](https://github.com/elberacasa/claudeage/blob/177e94c3c8a8d2bc7e22916bb89312038aefbaca/README.md) | 浏览器第三人称幻想世界展示程序化地形、寻路、角色动画及音频。 | 借鉴林地路线和人群负载设计，核对 ATTRIBUTIONS 与每项纹理、模型的条款。 | 待核 |

<a id="observability"></a>

### 诊断、性能与浏览器质量

[对应项目计划与验收](roadmap-2026-12-02.md#observability) · [已有植被硬件记录](../docs/evidence/visual-chunk-stream-rtx4060.json)

| 仓库与固定资料 | 上游预览 | 在 AgentScape 中借鉴或验证什么 | 仓库许可线索 |
| --- | --- | --- | --- |
| [open-telemetry/opentelemetry-js](https://github.com/open-telemetry/opentelemetry-js/blob/13443f6cb3a8cc2ea1e7bafa208f106598ba6fa0/README.md) | JS 侧的分布式 trace、指标接口及导出器。 | 以同一 trace 关联 Studio 操作、MCP Job、验证与资源加载，记录取消和世界切换。 | Apache-2.0 |
| [rrweb-io/rrweb](https://github.com/rrweb-io/rrweb/blob/33ad9604e14a62426e04ac597e749fc7d7039935/README.md) | 录制并重放网页交互的事件流，便于诊断操作步骤。 | 仅在受控验收样本记录 UI 操作，遮蔽提示和凭据。物理轨迹另由固定 tick 记录。 | MIT |
| [rerun-io/rerun](https://github.com/rerun-io/rerun/blob/7e12223cfd83c1030eb1bc76bb651d116fc8516d/README.md) | 可按时间可视化多模态空间数据及机器人轨迹。 | 离线叠加角色位姿、视锥、命中与动作事件，先用可导出的基准数据验证价值。 | Apache-2.0 |
| [GoogleChrome/lighthouse](https://github.com/GoogleChrome/lighthouse/blob/ed5eb559f5bb2422df28ec5f80766909acc3a460/readme.md) | 用受控浏览器环境审计页面加载、可访问性及用户体验。 | 比较首页、Studio 壳和首次进世界的加载成本，世界内部另采 GPU/CPU 帧。 | Apache-2.0 |
| [microsoft/playwright](https://github.com/microsoft/playwright/blob/f0d64ab8bfb9f6854bb26766d7b6d1beae705f0c/README.md) · [专项](https://github.com/microsoft/playwright/blob/f0d64ab8bfb9f6854bb26766d7b6d1beae705f0c/docs/src/trace-viewer.md) | 自动化多浏览器并提供录制、截屏与 Trace Viewer。 | 为真实用户旅程保留失败帧和控制台记录，标注浏览器、渲染后端及是否真机。 | Apache-2.0 |
| [dequelabs/axe-core](https://github.com/dequelabs/axe-core/blob/32d9bd503128d4b52d818ca89140c1debe5d70d5/README.md) | 自动检查可访问性规则并定位有问题的 UI 节点。 | 检查工作区和错误态，再以键盘实测焦点恢复、模态框关闭和画布外操作路径。 | MPL-2.0 |

<a id="delivery"></a>

### SDK、入门、版本与社区交付

[对应项目计划与验收](roadmap-2026-12-02.md#delivery) · [三包与独立消费者](../docs/sdk-packages.md)

| 仓库与固定资料 | 上游预览 | 在 AgentScape 中借鉴或验证什么 | 仓库许可线索 |
| --- | --- | --- | --- |
| [changesets/changesets](https://github.com/changesets/changesets/blob/e7b07117723c9c24568a48a35638aa582958315e/README.md) · [专项](https://github.com/changesets/changesets/blob/e7b07117723c9c24568a48a35638aa582958315e/docs/guide/writing-changesets.md) | 为多包项目记录变更说明并计算版本影响。 | 用 Core 单改和 Engine 破坏性修改各演练一次本地候选包，核对用户升级说明。 | MIT |
| [publint/publint](https://github.com/publint/publint/blob/b994a0309546495255242d0d047293d3d2f08a13/README.md) | 检查 npm 包元数据、入口及发布文件的打包问题。 | 在现有 SDK 打包检查中用真实 tarball 对照排除开发文件后的导入路径。 | MIT |
| [arethetypeswrong/arethetypeswrong.github.io](https://github.com/arethetypeswrong/arethetypeswrong.github.io/blob/ee85fcadb8c1130627f36d0f48cc5b8b6b12451c/README.md) | 检测 npm 包在 TypeScript 的模块解析和类型声明下的互操作问题。 | 用独立消费者比较不同 moduleResolution，确保 Core 未从类型入口拖入 Engine。 | MIT |
| [tsdjs/tsd](https://github.com/tsdjs/tsd/blob/9b8d615abd09c6760988b4499b53ac7074f8cc92/readme.md) | 通过 TypeScript 断言验证公开声明的推断及错误输入。 | 选 attach、invoke 和 Job 取消覆盖类型承诺，运行时再由正式契约夹具验证。 | MIT |
| [pypa/sampleproject](https://github.com/pypa/sampleproject/blob/621e4974ca25ce531773def586ba3ed8e736b3fc/README.md) | Python Packaging Authority 教程的最小 Python 包示例。 | 对照 Python Connector 的 wheel/sdist 安装与无凭据启动，用 JS/Python 共用样本核对请求。 | MIT |

## 如何复查与补录

先在[来源清单](github-sources-2026-12-02.json)按 direction 或 repository 找到记录。overview 与 detail 给出固定 URL、仓库内路径及 blobSha，committedAt 是所选提交时间。用 GitHub 的固定链接可直接定位。也可将下例占位符替换为该条记录的真实值。

```sh
gh api repos/OWNER/REPO/commits/COMMIT --jq .sha
gh api repos/OWNER/REPO/git/blobs/BLOB_SHA --jq .sha
```

加入新源前先按 GitHub 返回的正式 owner/repo 查重，遇迁移保留 queriedAs 或以前的研究提交。给一份固定介绍或小示例、一句上游能力、一项可在 AgentScape 中复现的用途。对有维护风险或值得优先试验的项目，再附专项文件。需要把库纳入产品时，另核实目标发行版本、依赖、包级许可和本项目测试矩阵。
