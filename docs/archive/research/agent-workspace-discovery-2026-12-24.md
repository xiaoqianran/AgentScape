# AgentScape 真实工作空间与物理显示面：候选发展路线

状态：**历史研究归档（2026-12-24 原始 DISCOVERY 提案，不代表当前开发状态）**。2026-12-24，源码基线 `main@ea2f46d2`。本提案不替代 [引擎演进路线](../../../planning/engine-evolution-2026-12-23.md)、[目标架构](../../architecture/target-architecture.md) 或现有发布门禁。任务状态仍由 planning/tasks.jsonl 管理。

> **后续进展（归档校注）**：原研究及采集数据来自提交 a988480d。后续 PR #86–91、#98 等已分阶段实现并验收可编程显示、独立工作区、权限/发布及可恢复世界等具体切片，包括按需桌面支持；详见 [Life 现行路线](../../../apps/life/ROADMAP.md)、[私人工作区边界](../../../apps/agent-host/agent-computer.md)。下文的「当前只批准研究」「未批准生产实现」等均指 2026-12-24 的历史状态，不覆盖后续实现，也不证明所有候选路线、性能门槛或跨设备常驻能力已达标。本次仅归档；不重置任务状态、不重新执行采集。

## 1. 产品目标

让智能体不止在世界中移动和操作物体，还能拥有一个可恢复的数字工作空间，使用真实浏览器、终端、编辑器和文件，创造网页、工具、3D 作品，并在物理世界中展示或交接。人类能走近、观看、获得授权后接管，再交还控制。显示器、电视、手机、文件柜、书架、相框、白板、工作台和实验台应是这些能力的可选择物理入口，而不是九套各自实现的引擎。

远程计算与世界模拟独立；作品、项目和可授权的状态不应依靠计算容器永久运行。未来可接入 Modal、已有模型推理、AgentDock/Nexus 或本地设备，但不把某一供应商变成世界格式。真实设备、网页访问、资源消费须独立授权。

## 2. 原始候选路线（保留完整想法，顺序待比较）

| 候选阶段 | 能力与目标 |
| --- | --- |
| P0 Display | 通用显示面、纹理、命中/坐标与生命周期；图片、画板、摄像机、视频等输入逐项验证 |
| P1 Web Surface | 网页或应用可显示在实体屏幕，另提供高效的独立聚焦视图 |
| P2 Remote Browser | 真实浏览器、受控画面传递、鼠标/键盘/滚轮状态、可撤销授权与遮挡 |
| P3 Compute Provider | 按需远程计算，Modal Sandbox 是候选，不要求所有世界都启动实例 |
| P4 Agent Workspace | 稳定工作区身份、独立文件/项目/终端/浏览器、检查点持久化与恢复 |
| P5 Agent Creation | 自主写网页或应用，隔离执行，检查并发布产物，屏幕绑定发布版本 |
| P6 Agent Room | 个人空间与所有权，实体引用工作区而非容器；离开和重返可恢复 |
| P7 Collaboration | 观察、控制权交接、多 Agent/人类协作，有明确写者与权限 |
| P8 World Creation | 创造和导入家具、工具、场景等世界内容，走现有产物验证、审核和提交机制 |

初始演示场景：房间、一张桌子、显示器与一名 Agent。先在真实可控页面上证明观看和点击/输入，再增加两块屏幕显示同一工作区的编辑器与应用预览；停止计算后验证项目仍存在、重新打开可恢复。不得仅凭图像相似或运行回执宣布达标。

## 3. 已观察到的代码基础

- `modules/world/runtime/WorldRuntime.js` 持有实体、动作、物理、固定时钟；Native Host 与 Managed World 共享世界契约。
- `EntityCapabilityRegistry.js` 建立稳定实体身份、能力和生命周期；`RenderingSystem.js` 与 `SpatialSystem.js` 管理渲染及空间查询；`woodlandWorkshop.js`、`magic-cabin/cabinContents.js` 现有 CanvasTexture。
- `application/native-scene/WebPageSceneBridge.js` 做隔离网页内 Three.js 到 Studio 对象桥接，不是将网页像素传到世界。不可假设此方向已有完整系统。
- `ActorRoleRegistry.js` 有角色范围、撤销、请求/动作限制。现有普通 role tool 不是独立电脑授权。
- `SceneExtensions.js` 有版本化可选状态；`WorldStorage.js` 以哈希校验不可变块；Artifact 模块记录与准入产物。世界快照不等于工作空间、浏览器会话或远程程序快照。
- `DockerBuildRunner.js` 是短时、只读、断网的隔离构建；现有 Modal 2D/3D SDK 负责生成任务，不承担持续工作区。

## 4. 初始假设及研究问题

候选假设：通用 Display + Workspace Broker + 本地/Modal Compute Provider。世界仅持有声明和可见内容引用；后端持有计算会话与输入控制。初版按需图片帧/CanvasTexture，必要时测试 CDP screencast、WebRTC；使用权限隔离和按需唤醒、关闭。在最终比较前不冻结任何 API、目录、传输、录像、浏览器实现、持久化后端、默认帧率或云供应商。

重点研究：

1. 通用显示是否需要新的模块还是复用现有显式对象/渲染能力？必须不增加第二个 Renderer、RAF、物理时钟或无界帧队列。
2. 比较本地 DOM/聚焦界面、CanvasTexture/普通 HTTP 图片、CDP 推帧、WebRTC、桌面协议；分别评估内容生产和消费，符合拥塞、输入与遮挡语义。
3. 比较本地隔离、Modal、成熟远程工作区的运行模式；冷启动、失败恢复、租约、网络、数据迁移、资源释放、成本和权限。
4. 真实世界操作与数字输入的验证、独立控制权、不可重放的外部副作用。用户/Agent 不应获得未经授权的设备、账户、文件访问或云资源。
5. 静态作品、工作区检查点和引擎场景存档的边界，权限和代次；在相同场景、硬件、网络下测试延迟、画质、带宽、CPU/GPU、资源回收和失败反例。

## 5. 研究门禁（不等于性能承诺）

比较必须遵守 [工程原则](../../../planning/engineering-principles.md)。每项报告来源、当前版本、真实实测/理论/待验证的区别；优先完成最小架构闭环并保留替代方案的退出条件。不因构想全面而提前建多个抽象、常驻计算或改发布优先级。禁止用降低画质、权限、真实状态验证换取性能。

当前只批准研究、记录与设计审查。任何付费 Sandbox 或生产实现都需另行授权。下一节补充三路研究汇总与最终推荐，仍以实测门槛决定推广。

## 6. 深度研究后的支持路线（设计推荐，未批准生产实现）

三路独立研究并交叉核对源码；本次还在 本地测试主机 执行了本地受控 Chromium 采集实验。结论不是「某供应商最快」，而是 **先把真实用途拆开；以最小可运行切片作为性能基线，仅在证据不足时升级技术**。前述 P0–P8 是产品方向，不是九个必建框架，也不是已经承诺的排期。

### 6.1 显示实现与传递形式的取舍

| 方案 | 保留理由 / 限制 | 决策 |
| --- | --- | --- |
| 普通 Studio UI / 受保护的独立浏览器视图 | 文本选择、键盘、无障碍、全屏编辑原生且廉价；不具备物理遮挡 | 所有真正工作都允许聚焦到普通高效视图，不强迫在 3D 中编辑 |
| CSS3DRenderer + iframe | DOM 交互便宜，但不使用 Three 材质/几何，受浏览器缩放及目标站 iframe 限制；不是一般世界遮挡方案 | 仅可选已知网页展示层；不作主方案 |
| 本地 CanvasTexture/直接 Texture | 本地数据仪表、图像、时钟无需运行浏览器；现有例子可复用 | 首选本地生成内容；有物理位置意义才挂显示面 |
| 受控 Chromium + 按需二进制截图 | 支持真实网页、透明的 HTTP/权限边界；可保留最新帧、不依赖复杂媒体协议；文本可无损 | 首个远端画面基线，事件触发 + 有界采样；比较 CanvasTexture 与直接 ImageBitmap 上传，不强加额外复制 |
| CDP Page.startScreencast | Chromium 实验性 API，JPEG/PNG、需 ACK；不是编码视频，默认持续推送会烧带宽和 CPU，协议版本有差异 | 仅当连续动态网页的基线不过线时纳入对照，不能暴露 CDP 权限给世界客户端 |
| WebRTC + VideoTexture | 适合真正连续画面、音视频、高帧率，协商/拥塞/跨网/生命周期更复杂 | 只在已有基准显示真实需要低延迟连续交互后使用成熟方案；不串流整个 AgentScape |
| WebCodecs / VideoFrameTexture | 降低某些已有编码流中间复制的候选能力，不负责网络、权限或会话 | 只在 profiler 证明解码/上传瓶颈时试验；保留跨浏览器 fallback |
| noVNC / Apache Guacamole / 完整远程桌面 | 已有多平台桌面协议及交互支持，更大攻击面、常驻图形桌面和成本 | 仅当任务真的需要非浏览器 GUI/完整桌面时适配成熟服务；不自研桌面、协议或浏览器 |

对应一手依据：[Three CSS3DRenderer](https://threejs.org/docs/pages/CSS3DRenderer.html)、[Texture](https://threejs.org/docs/pages/Texture.html)、[VideoTexture](https://threejs.org/docs/pages/VideoTexture.html)、[VideoFrameTexture](https://threejs.org/docs/pages/VideoFrameTexture.html)、[Playwright Mouse](https://playwright.dev/docs/api/class-mouse)、[Chrome DevTools Page protocol](https://chromedevtools.github.io/devtools-protocol/tot/Page/#method-startScreencast)、[W3C WebCodecs](https://www.w3.org/TR/webcodecs/)、[Unreal Pixel Streaming](https://dev.epicgames.com/documentation/en-us/unreal-engine/overview-of-pixel-streaming-in-unreal-engine)、[noVNC](https://github.com/novnc/noVNC)、[Guacamole 架构](https://guacamole.apache.org/doc/gug/guacamole-architecture.html)。这些证明接口存在、限制和先例，不是本项目实测速度。

### 6.2 第一份真实采集证据

本地测试主机 已安装 Playwright 1.65.1、Chromium 159.0.8154.6、Node 24.24.0，1280×720、DPR=1。三个合成场景：静态文本/表格/柱状图，动画柱状图，高熵纯色随机像素（极端压力控制，不代表实际照片）。前两组每个编码先后 PNG/JPEG/JPEG/PNG，每次 n=12；高熵每次 n=8。以下 P95 为两轮独立小样本的范围（每轮近似最大值），中位字节为实际编码负载，JPEG quality 75。完整数据及逐字可复跑脚本见 [采集证据](../../evidence/workspace-capture-probe-2026-12-24.json)。

| 工作负载 | PNG 采集 P95 / 字节中位 | JPEG 采集 P95 / 字节中位 |
| --- | --- | --- |
| 静态文本/表格 | 39.22–40.36ms / 45,108B | 36.83–37.03ms / 71,407B |
| 动态图表 | 37.05–38.23ms / 45,109–45,133B | 35.55–36.82ms / 71,070–71,236B |
| 高熵压力 | 118.41–121.62ms / 2,773,406B | 35.27–39.13ms / 528,302B |

动态画面 CDP JPEG 推帧 2.5 秒收到 150 帧（149 个间隔 P50 16.62ms、P95 18.45ms），每帧编码负载中位 70,788B。**帧间隔不是采集延迟，更不是点击到可见结果延迟。** 按中位 payload 及约 60 帧/s 估算约 4.25MB/s，未测 base64/传输开销。文本型页面 PNG 比 JPEG 小约 36.8%；高熵控制则 JPEG 小约 81.0%。不要采用「JPEG 总是更小」「CDP 一定更低延迟」的通用结论。

本次只测本机 Browser→Node 接收/编码，不包含网络、解码纹理上传、画质、GPU 渲染、输入闭环、多个会话或 Modal；未启动收费 Sandbox。后续根据画面类型与测量结果选择 PNG 或 JPEG，当内容真的动态且业务有需要才升级协议。

### 6.3 计算、工作区与发布的取舍

| 方案 / 开源先例 | 发现与适用边界 | 决策 |
| --- | --- | --- |
| 受控本地 Chromium / 本地测试进程 | 最低依赖、可重复的真实 Fixture；BrowserContext 不是 OS 隔离 | 首个验证环境，不运行陌生代码或使用个人 Chrome Session |
| Docker / Podman | 本地可控、适于隔离构建；现有 DockerBuildRunner 只读、断网、有严格资源和超时 | 保持原职责；需要长会话时用新的安全边界，不放宽旧构建器 |
| Modal Sandbox | gVisor 与独立内核 VM，生命周期、探针、Connect Tokens、卷等接口可用；闲置规则会被活跃 exec/TCP 连接影响，暂停持久功能为实验能力 | 远端第一候选（CPU、资源上限、独立授权）；敌对第三方代码优先评估 VM 的兼容与冷启动。GPU 不进第一版 |
| E2B 持久 Sandbox | 保存文件/内存、恢复与生命周期有成熟接口，但暂停可能失败或仅保存文件；需独立 checkpoint | 作为 Modal 不过线时的可替换对照，非第二套立即集成 |
| Daytona Volumes | 跨 sandbox 复用持久盘的接口，仍需多写者协调和恢复检查 | 借鉴存储与隔离分离、备选供应商 |
| OpenHands Workspace | local/remote 工作区文件与执行接口；证明可以隐藏计算位置，不代表需要引入完整 agent 框架 | 借鉴边界，不替换 AgentScape agent/scene/job 系统 |

一手来源：[Modal lifecycle](https://modal.com/docs/guide/sandbox-lifecycle)、[runtime and platform](https://modal.com/docs/guide/runtime-and-platform)、[networking](https://modal.com/docs/guide/sandbox-networking)、[persistence](https://modal.com/docs/guide/sandbox-persistence)、[filesystem snapshots](https://modal.com/docs/guide/sandbox-snapshots)、[filesystem & Volume](https://modal.com/docs/guide/sandbox-files)、[Modal JavaScript Sandbox SDK](https://modal.com/docs/sdk/js/latest/Sandbox)、[E2B persistence](https://e2b.dev/docs/sandbox/persistence)、[Daytona Volumes](https://www.daytona.io/docs/en/volumes/)、[OpenHands Workspace](https://docs.openhands.dev/sdk/arch/workspace)、[Playwright BrowserContext](https://playwright.dev/docs/browser-contexts)。官方 Modal JS SDK 支持服务器侧 Node 22+；AgentScape 为 Node 24，优先评估是否可直接用 JS SDK 完成生命周期、认证、存储操作，若 API/隔离/稳定性不够再使用用户已有 Python Modal 工具链。不要未做 POC 就引入独立 Python 微服务或供应商框架。

长期选择：稳定 Workspace、短命 Compute Session、可复现 Project Version、不可变 Published Artifact **四个概念分离**。项目 manifest 内容哈希、版本与 ACL 以供应商外的持久化为权威；Volume 是工作盘，可选择调用方实际可用的既有存储，不能将容器文件系统、Pause ID 或浏览器 cookie 当持久化契约。使用单写租约，checkpoint→校验→条件提交→启动新实例恢复→独立核对同一版本；不要每块显示屏一台 Sandbox。静态发布物走独立安全来源，可在计算停止后阅读。活跃观看不能无限延长成本，按业务活动时钟、并发/硬时限及显式终止核对管理计费资源。当前不承诺任何供应商成本或速度优势。

### 6.4 迁移 architecture（最小而非通用框架先行）

- **物理绑定**：先在现有实体能力上显式绑定一张屏幕平面，复用 Renderer 和当前 Present/帧循环；不自动扫描任意 GLB 猜测是屏幕、不新增 RAF 或 Renderer、不修改宿主对象全局原型。原生宿主拥有的几何、材质、纹理负载只在显式授权范围内修改，新生成纹理由绑定拥有并在 detach 恢复和释放。Headless 仅保留描述，不分配纹理、Chromium 或云实例。
- **命中与交互**：现有 SpatialSystem.raycast 全 active roots 查询、实体去重且舍入 point，不返回子网格 UV；不能直接拿它每帧做屏幕输入或改变原 RPC。专门对授权展示平面做准确 UV 命中，再证明最近遮挡；逆 letterbox/crop、DPR/zoom 和 viewport 版本到 Playwright CSS 像素，纵坐标只翻转一次。可见/到达不等于输入权。服务器接受点核实 actor/world/owner/runtime generation、屏幕 ACL、唯一写入租约及序号；撤销与命令串行，已发送的副作用结果未知时不自动重试；世界 Undo/Restore/Replay **不得重发外部输入**。
- **数据与呈现时钟**：已有 WorldRuntime 固定模拟步不得等远端网络/解码。源会话的 generation/frame seq/viewport epoch 只作用于呈现与外部输入，物理状态、访问租约和外部结果独立。按需推帧排队至多最新的1帧；重复、迟到代次丢弃并释放 ImageBitmap/VideoFrame；同源同安全域同一 renderer 的多个显示面共享采集/解码/资源引用（不共享编辑权限）。不把实时帧、登录状态、URL token 或外部过程写入 WorldRevision、Undo/Redo 或世界资产。只保存稳定屏幕描述、可授权工作区/应用标识、明确许可的静态 Artifact；世界恢复后重新授权、重连，不自动唤起昂贵资源。
- **权限和非信任内容**：沿用 ActorRoleRegistry 的角色作用域及现有请求校验思想，不将普通 actor grant 扩为任意终端、DOM、浏览器会话或全局工作区访问。存在独立 Workspace/Compute/Frame/Input/File/Publish 授权；人类接管使用后端排他租约。公开世界包不得包含私人预览、文件或登录信息；禁止任意 URL 转发、SSRF、宿主内网、原生 CDP 或 Modal token 直接暴露。不是靠 iframe 或 Playwright context 防御敌对代码；远端服务需要适当网络策略和 OS 安全边界，静态应用独立源隔离。产物经 Artifact 完整性与既有 Asset/世界准入验证。
- **模块增长纪律**：首个 POC 只实现真实用例所需的 ScreenBinding（局部绑定/释放）+ 已授权只读帧通道 + 单写输入。第二个真实使用场景证明需要共性时才提取 Display 模块；同样，只有 Local 与 Modal 都跑通时才提炼最小 Provider 契约，不提前发明供应商插件平台。不新增数据库、消息队列、物理 ECS、通用浏览器引擎或独立场景运行时。

### 6.5 研究优先序与可证伪门禁

下面是经过研究后的试验顺序，与上面的原始 P0–P8 产品愿景不同；要通过验收才能选择后续实现。

| 切片 | 最小实验 | 不通过 / 停止或升级条件 |
| --- | --- | --- |
| R0 baseline | 同一表单任务比较普通 Studio/聚焦页与 3D 实体显示；必须有空间导航、遮挡或角色协作价值 | 若3D仅仅更酷却任务更慢且无空间价值，保留普通界面，不加3D依赖 |
| R1 local screen | 受控 local 页面，1个明确 UV 平面，真实点击改变 DOM 并新帧证实；动态版本与遮挡反例 | 无原始功能/主世界循环/所有权破坏，不准引入云供应商 |
| R2 local streams | 相同可信输入、1280×720、固定硬件和网络；按需 PNG/JPEG，必要时 CDP；1、4 同源观看者、8 独立源，上下翻滚和静态文本，0/1/20 显示面；WebGL2/WebGPU 和 Headless | 普通截图过线就停止加栈；持续动态不够才比较 CDP，CDP仍不达标且业务确需实时才引入 WebRTC |
| R3 control | 真实不同角色+人，observe/agent/human 交接，遮挡、越权旧代次输入、断线重连、取消、世界回放/恢复 | 任何越权、虚假成功、跨域帧泄漏、重复外部动作即失败，不以更快妥协 |
| R4 persistent project | 真实小网页：编辑、预览、发布到独立静态产物、终止局部计算、完全新实例恢复相同源码哈希、再次编辑；两屏共享项目而不是两实例 | 无计算时仍展示许可发布物；失败不破坏上次版本，双写被拒绝 |
| R5 remote compute | 经另行授权，CPU Modal 候选与 Local 基准同样项目/输入/安全门禁，真实启动、操作、保存、释放、恢复与独立终止核验；1/10 并发容量、断网、重复创建 | 计量首个可交互页面、P50/P95冷/热、整体每成功任务成本、资源释放、恢复内容哈希。不满足安全、冷启动或成本预算再评估 E2B/Daytona，不更改物理契约 |
| R6 expand | 第二类型内容、空间工作间/电视/Agent 共创，证明公共接口自然复用，再批准正式阶段和依赖 | 不把完整桌面、通用 SDK 和多供应商一次性投入 |

**建议门槛，尚未在真实世界验证：** 受控 LAN 静态表单动作到新画面 P95≤200ms（独立 DOM marker 与实际显示帧核对；网络环境分开报告），4 个活跃显示相对同环境无显示场景帧时间 P95 增加≤10%，静态无变化帧 0 不必要 texture upload、无观看订阅 0 捕获（私有后台任务另有授权）、队列≤1 最新帧/安全域、50 次开关/断线后监听/纹理/会话回到基线；同硬件对照 ABBA，多轮每类至少30个事件，记录 P50/P95/P99、样本数、真实编码/网络字节、CPU/GPU、显存、文本可读性及失败样本。不能做到这些门槛时，先修复根因或回退更简单体验，不动发布门禁。

世界空间遮挡与焦点等边界已有 [Unreal Widget Component](https://dev.epicgames.com/documentation/en-us/unreal-engine/widget-components-in-unreal-engine) 和 [Godot SubViewport](https://docs.godotengine.org/en/stable/classes/class_subviewport.html) 的一手设计先例。但不迁移整个引擎或直接引入它们的渲染层。

**最终支持的是渐进选择方法及上面这些不变量，不宣称已经决定最快传输、最快云服务或完整产品界面。** 用户若批准实施，仅开始 R0/R1，不申请 Modal 直到本地可验证闭环与另行授权。当前任务保持 DISCOVERY，原始分期保留但不创建 READY 实现任务。
