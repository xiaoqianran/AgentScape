# AgentScape 下一代引擎演进路线

2026-12-23 经用户确认。基线：main@1d3a3af537193eb36ded8edb259065ce11c15dc4。
本路线补充 [年度路线图](roadmap-2026-12-02.md) 和 [目标架构](../docs/architecture/target-architecture.md)，不替代既有任务库、公开接口或发布门禁。

## 一、目标与架构原则

将 AgentScape 演进为人类与 AI 都能创作、观察、操作、独立验证并持续保存的通用三维世界模拟平台。保留 Three.js 和模块化 WorldRuntime，而不是一次性改写全部引擎或为每类物件分别发明动作协议。

- 语义实体身份、绑定、生命周期、控制权、命令与证据由既有 Runtime 契约统一管理。
- 渲染、物理、导航、动画、音频、感知与科学模拟分别管理其领域状态。画面替换或 LOD 不改变碰撞、动作、物体 ID 或导航可达性。
- Simulation 固定步进，Presentation 插值只读，Audio 和 Wall 使用各自时钟；共享事件必须注明世界、运行实例和模拟 tick。
- 新的功能先通过可运行的陌生真实场景验证，再按重复出现的职责提取公共能力；不预设通用抽象、强制依赖或 GPU 后端迁移。
- WebGL 后备、Managed / Native / Headless 模式、旧项目读取和既有 SDK 合约是迁移门禁。只重构有可复现瓶颈的边界。

## 二、十个技术方向

| 领域 | 目标 | 优先技术路线与验收 |
| --- | --- | --- |
| Rendering | 高画质、大场景、动态光影 | Three.js WebGPU/TSL 与 WebGL 后备；固定路线逐 Pass 计量，移动画面和导出画质不退化 |
| Spatial & Streaming | 连续大世界、按需加载、近远景切换 | 复用空间索引与分区，参考 Unreal HLOD；跨区寻路、碰撞和身份连续，释放远区资源 |
| Physics | 刚体、关节、机械装置、移动平台 | Rapier 默认、Jolt 可选；在相同场景检查真实接触、受阻、取消与恢复 |
| Navigation | 步行、攀爬、跳跃、乘梯、动态绕障 | Recast + 有效期与占用约束的可执行路径连接；到达不等于完成，禁止假瞬移 |
| Character & Animation | 坐卧、攀爬、抓握、双手操作 | VRM、动画混合、IK 与接触约束；骨骼对位与物理承重分别报告 |
| Assets | GLB、高斯泼溅、生成模型、可交互部件 | glTF、Spark、独立碰撞代理；内容哈希、可用性、来源、替换和导入准入 |
| Audio | 实录乐器、空间听觉、声学遮挡与混响 | Web Audio、MIDI、采样音色；听觉事件、实际播放与音色质量分别验证 |
| Environment & Science | 昼夜、天气、温度、电路、水与机械 | 按领域选择求解器，共享固定模拟时钟；物理量、单位、收敛及守恒有测量证据 |
| Agent | 第一人称视觉/听觉、记忆、多角色协作 | 借鉴 Habitat 观测、动作与评测分离；角色看不到的编辑器全局状态不进入其观测 |
| World persistence | 保存、重开、迁移、分支与回放 | 版本化状态与内容寻址资源；跨版本兼容、冲突、坏包拒绝、新运行实例回执 |

借鉴来源：[Unreal World Partition HLOD](https://dev.epicgames.com/documentation/unreal-engine/world-partition-hierarchical-level-of-detail-in-unreal-engine)、[Godot NavigationLinks](https://docs.godotengine.org/en/stable/tutorials/navigation/navigation_using_navigationlinks.html)、[Habitat Lab](https://aihabitat.org/docs/habitat-lab/quickstart)、[Three.js 资源释放](https://threejs.org/manual/pages/how-to-dispose-of-objects.html)、[glTF 实例化标准](https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Vendor/EXT_mesh_gpu_instancing/README.md)。这些是设计参照，不是直接迁移源码、服务或引擎的决定。

## 三、优先交付顺序

### 1. 固定真实大世界联合基准（V2-EXP-BASE）

参考场景「山间音乐庄园」：室外森林、跨区域道路、两层建筑、真实 GLB 资产、可演奏音乐厅。允许逐片验证，但必须明确哪些能力已经实际覆盖；不能把合成空间索引测试当作真实大世界验收。固定提交、硬件、驱动、浏览器、后端、分辨率、资源哈希、种子、摄影机轨迹与采样窗口。

- PC2 RTX 4060：冷启动到首个有效画面、热状态 P50/P95 帧时间、适配器及实际渲染后端、可读 Pass 成本、Draw calls、三角形、纹理/几何/区域/资源数量；若硬件计时或显存不可读，记录 unavailable，不用 JS 提交时间冒充 GPU 时间。
- WebGL 与实际 WebGPU 分别观察，软件渲染只作功能对照。
- 复用已有 `bench:partition`、`bench:partition-session`、`bench:npc-render` 和现有 WebGPU/WebGL 对照。初始基线不是速度提升承诺。
- 首先跑出可重复的路线和可读报告，再逐个选瓶颈，不在基线阶段同时改变渲染参数与世界逻辑。

### 2. 流送和渲染优化（V2-EXP-WORLD）

依据基线先做最值得的变化：区域按需加载与预取、HLOD、实例化、资源共享与回收、阴影或后处理预算择一试验。固定相同输入做 A/B，保留近景、远景和运动视角质量证据。往返穿越区域、反复关闭重开、检查资源数量是否回落到预热后稳定水平。不能以隐去物体、碰撞、可达性或交互来换取速度。没有可靠收益则不合入。

### 3. 通用动作与移动控制

以已通过固定物理步的移动梯、载货升降台，以及全新第三种装置形成能力交叉样本。验证路径规划与动作执行分离，动作拥有执行人、控制权、前置条件、取消和恢复、完成后的独立状态证据。通过无效位置、旧计划、阻挡、争用、半途取消负例再收敛公共机制，不能只重测柜门取物。

### 4. 多模态角色和跨引擎任务（V2-EXP-ACTOR / V2-EXP-BENCH）

让两名角色在陌生场景中通过视听反馈寻找彼此、分工、演奏或操作装置。感知按角色与 tick 隔离；状态机、物理、动画和音频各自产生可追溯事件。成功依据世界真实状态，模型声称成功不计分；保留静默、遮挡、越权和争抢负例。独立脚本评测与真实模型成绩分别发布。

### 5. 交付与扩展（V2-EXP-CREATIVE / V2-EXP-RELEASE）

保存、导入、编辑、重新运行、新会话独立验证。跨构建兼容有明确版本规则，不执行未经信任的包内代码；同一构建成功并不代表任意版本兼容。保持既有 SDK、Studio、MCP 入口，逐步验证 XR、插件以及科学和大型世界扩展。

## 四、每轮工程门禁

先查当前仓库与任务，明确改动边界；固定输入测基线，比较上游已验证实现；只作一个可归因变更。实际入口验证、定向回归、必要的类型/架构检查及完整 CI；通过后按阿里规范中文 conventional commit、feature 分支推送、合并，核对 GitHub/GitCode。保留原工作树未提交改动。自动化成功、失败和未测项都如实记录，不以演示替代可用产品。

初始行动是阶段 1，后续阶段按照前置证据选择，不能预先声称完成。

## 五、自然语言任务评测的第一块

在路线图第 4 阶段，先把目标、世界能力与独立结果验收分开。新 [样品登记站](../examples/sample-lab/README.md) 用固定种子生成样品/台面标签及位置、自然语言目标、预编译的六项 rubric。真实物理搬运和登记使用既有引擎；Dot 只能通过 Scene MCP 观察、计划和执行，本身不决定独立得分。实际 [PC2 记录](../docs/evidence/sample-lab-dot-2026-12-23.json) 17 个调用、四个验证动作，独立 6/6；确定性物理用例覆盖八种布局/目标组合与错对象负例。

这是从单元动作进入跨域任务的一个纵向切片。当前仍是全场景 MCP 观察，不是第一人称视觉受限、多角色协作或连续事件不变量验证；下一步应增加历史事件/副作用边界与角色局部感知评测，再扩展两角色分工。
