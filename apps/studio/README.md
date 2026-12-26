# Studio

人类编辑器与产品 UI，入口 main.js，公开路径 /。
使用 application/createSession.js 装配产品模块；输入、帧循环、面板和自动保存触发仍由本应用管理。
保留现有 editor/ui/react/build 结构和工作台功能，不增加企业式横向层。

任务见 tasks.jsonl。验证：npm run test:studio、npm run typecheck、npm run build。

代码世界工作台支持原生多文件 JS、Shader、JSON 编辑、相对 ESM import、字面量动态 `import()`、资源上传，以及 AI/MCP 文件级操作与存档。普通 Three.js/npm 工程可通过 `dev/build-code-project.mjs` 生成可编辑的入口和异步分块，统一走现有 Studio/MCP 代码项目运行时。
Studio 默认直接运行已保存的完整 JS 项目：用户点击「运行」，Pi/DSH 可通过 MCP 的 run 操作自动执行，无需每次手动批准。底层仍保留修订检查、失败回滚和状态恢复。需要源码审批的部署可显式注入 requireProjectApproval 策略，继续验证绑定 SHA-256 内容指纹的当前版本；MCP 不能授予审批。无论是否开启审批，JS 都在浏览器同源上下文执行，不能当作沙箱使用。

## 场景对象与个人偏好

在编辑模式下用 Ctrl 或 ⌘ 单击多选，也可以按住 Shift 拖动框选。对选中对象执行编组、锁定或冻结后，Studio 会将这些状态写入运行时场景存档，并记录为可撤销的操作。旧存档缺少这些字段时，默认未编组、未锁定、未冻结。

锁定可以防止手动移动、缩放和删除。需要阻止物体因重力或碰撞移动时，另选「冻结物理」。该操作只处理未被持有的动态刚体。解冻后从静止开始模拟。

隐藏只影响当前视图。可从场景树选中标有「隐藏」的对象，点击「显示」恢复。隐藏列表按场景存档保存，网格吸附间距在各场景间共用。两项偏好均保存在当前浏览器配置的同源本地存储中，使用不同端口、浏览器配置或设备时互不共享。

## 自动保存失败处理

Studio 自动保存仍使用同步 `localStorage`，不会声称已经完成 IndexedDB 迁移。每次有新编辑时延迟 600 ms 保存；如果存储或序列化失败，发送 `scene.autosave.failed`，并自动最多重试 2 次（默认延迟分别为 2 s、4 s）。重试全部失败时发送 `scene.autosave.retry-exhausted`，任务面板提示用户及时导出备份。新编辑可重新触发保存，成功后清空失败状态。

主动切换世界时的 `flush()` 依旧会向调用方抛出保存失败，从而阻止未经保存的世界切换；定时保存失败则不会作为未捕获异常破坏页面。**配额不足不会被重试机制解决**，必须由用户清理存储或导出备份。IndexedDB 主存储迁移需要同步改造 WorldSession 的异步读写、回滚和旧存档恢复流程，尚未实施。

## 渲染像素比例（可选）

托管世界默认按设备原生 DPR 渲染，不再设置固定像素总量上限，仅受 GPU 实际绘制缓冲区尺寸限制；Observatory 实验台保留独立的 1080p 像素预算。独立代码项目仍由自身渲染器控制。渲染诊断提供 CSS 尺寸、实际 Canvas 尺寸、设备 DPR、有效 DPR、硬件限制和缩放比例。

Studio 可在启动 URL 中附加 `renderScale=0.75`（允许范围 0.5–2，默认 1；大于 1 为显式超采样）。它只缩放实际 GPU 渲染像素比，不修改世界坐标、摄像机宽高比、物理步长或导航网格。例如：`/?world=industrial-cabinet-lab&page=world&renderScale=0.75`。设置在页面初始化时生效；无效值回退到 1。

高 DPI 屏幕上按 0.75 比例渲染，理论像素工作量是原来的 56.25%；实际 FPS 是否提升还取决于 GPU、物理和 CPU 瓶颈。这个设置是显式可选的画质/性能权衡，**不是已测量的自适应调画质功能**。

WebGPU 默认使用全分辨率 GTAO（24 采样）、Bloom 和 SMAA。保留显式 FXAA 或禁用 AA 的后处理选项，不开启未经验证的多采样 MRT 深度解析。真实 GPU 不支持该管线时保留直接渲染及失败诊断。

## Studio UI 边界

Studio 采用单 React Root 的产品展示层，避免视觉设计反向侵入 World / Agent / Asset / Generation 主链路：

- `main.js` 只负责产品装配与用例编排，不创建产品 DOM。
- `ui/AppShell.js` 只创建一次 `createRoot(app)`，并保留一个窄 UI facade 给 bootstrap / runtime adapters 使用。
- `react/StudioApp.tsx` 是 Shell、Chrome、Dock、Workspace、Command Bar 与产品面板的唯一 DOM owner。
- `navigation/StudioNavigation.js` 只保留导航模型与 URL 纯函数；React 与 bootstrap 共享它，不再经过 legacy `ui/`。
- `TaskPanel`、`RunsPanel`、scene controls 与 authoring controls 是独立 controller/store；React 通过 external-store contract 消费它们，不让业务执行逻辑进入 hooks。
- `react/` 不再反向 import `ui/`；共享的 navigation / Agent journey / scene projection / run presentation 已移到明确的 feature owner。
- `StudioWorldSurface`、`HumanViewController`、`WorldInteraction`、`RuntimeDriver` 继续保持 imperative，它们属于 Browser ↔ Runtime adapter，不属于产品 Presentation。
- Advanced Generation、Developer Settings、Debug Overlay 仍可作为明确的 technical island 使用 imperative DOM，但不能成为普通产品 UI 的依赖方向。

核心所有权固定为：React owns DOM；WorldRuntime owns World；Three renderer owns GPU scene；controllers connect them。

### CSS ownership

旧的 `apps/studio/style.css` 已退休。样式与产品 owner 同目录维护，不再用后加载的全局 stylesheet 覆盖前面的历史版本：

~~~text
ui/chrome/
  studio-tokens.css       design tokens
  studio-base.css         reset / accessibility / transitional feature tokens
  studio-shell.css        Studio chrome + responsive layout

react/build/BuildWorkbench.css        Build
react/artifacts/*.css                 Artifact Tray
react/inspect/ObjectInspector.css     Inspector
react/agent/TaskPanel.css              Agent task panel
react/generation/GenerationJobCenter.css Advanced Generation
react/resources/ResourceLibrary.css    Library
react/runs/RunsPanel.css                Runs
react/developer/DeveloperSettings.css  Developer dialog
debug/DebugLayers.css                 Debug controls
ui/WorldOverlays.css                  world-first / cabin / placement overlays
ui/content/StudioContent.css          small shared content primitives
~~~

一个 feature selector 只允许由它自己的 CSS owner 定义；Build 对 Advanced Generation 的显隐是唯一明确的跨 feature layout 例外。`architecture:validate` 会阻止全局 `style.css` 回归，以及 Build / Task / Generation / Resource / Runs / Inspector / Developer / Debug / World Overlay selector 越界。

## 前端架构

Studio 不复制 Runtime 事实，只保存产品交互需要的临时状态。当前边界：

~~~text
main.js                         composition root
   │
   ├─ bootstrap/                lifecycle / dependency wiring
   │
   ├─ AppShell                  one createRoot(app) + narrow UI facade
   │      │
   │      ▼
   │   StudioApp               React owns product DOM
   │      ├─ Chrome / Dock / SceneToolbar
   │      ├─ SceneExplorer / Inspector
   │      ├─ BuildWorkbench / ArtifactTray
   │      ├─ TaskPanel / RunsPanel / ResourceLibrary
   │      └─ studioStore        UI-only state
   │
   ├─ controllers/projections   product behavior + external stores
   │
   └─ runtime adapters          imperative
          ├─ StudioWorldSurface
          ├─ HumanViewController
          ├─ WorldInteraction
          └─ RuntimeDriver
                 │
                 ▼
             WorldRuntime
~~~

- `react/state/studioStore.ts` 只拥有选择、Workspace / Context、Recent Outputs、Build workflow intent 等 UI 状态，不保存第二份 World / Asset / Generation truth。
- `SceneExplorer`、`ObjectInspector` 读取 `WorldQueries`；写操作经 `AgentTools` / `WorldCommands`，不直接修改 Runtime systems。
- `StudioBuildController` 是 Build UI 对 Generation 的产品接口；composition root 只注入 `GenerationRuntime`、事件与状态同步回调，Controller 不持有整个 `WorldRuntime`，组件也不直接操作 Connector / Provider internals。
- `resources/StudioResources.js` 是 Library / Build preview / Artifact Tray 的产品资源投影；composition root 显式注入 `AssetModule`、`ArtifactModule`、事件与 environment getter，隐藏 Registry、ByteStore 与持久化细节，也不持有整个 `WorldRuntime`。
- `editor/`、`runtime/`、`HumanViewController` 属于浏览器 Runtime adapter，可以接触 Rendering / Physics / ObjectStore；它们不是 Presentation，因此不强行包空 facade。
- `ui/generation/GenerationJobCenter.js` 与 `ui/developer/` 是明确的 Advanced / technical surface，可以展示底层诊断信息，但不作为普通产品 UI 的依赖方向。

依赖方向保持：

~~~text
Presentation
    ↓
Studio product controllers / projections
    ↓
application + public domain boundaries
    ↓
World / Asset / Generation internals
~~~

`architecture:validate` 会阻止 React 产品 UI 与 Resource Library 重新直接读取 `world.assetModule`、`world.generation.artifacts`、`world.physics`、`world.store`、`world.rendering` 等 Runtime internals。

## 世界优先体验：林间工坊

访问 `/?world=woodland-workshop`，或从世界选择器选择「林间工坊」。默认世界仍为纪念大厅。

参考工作区 `web-012-line-art-style-magic-cabin/index.html` 的持续世界视口、点击/拖动区分和原地交互方式。新环境由 `modules/world/content/woodlandWorkshop.js` 提供，建筑 collider 与可见结构一起定义，导航使用生产 Recast；柜子、桌子、杯子和 Agent 使用现有 bootstrap 资产。

工坊默认收起面板。点击对象出现随对象位置更新的动作浮层，动作经 AgentTools 执行并显示失败原因；「检查详情」展开现有 Inspector，「让 Agent 操作」将对象 ID 带入输入框。底部工具栏按需打开 Build、Agent、资源和记录，「返回世界」收起面板。拖动视角不会触发选择。

世界内原地编辑（魔女小屋同样适用）：世界定义用 `inlineEditors` 声明表单，`apps/studio/ui/WorldInteraction.js` 构建带稳定 `#<id>Input` / `#<id>Ok` 契约的浮层，世界内容模块再绑定保存。林间工坊的告示板与木牌文字都画在真实 CanvasTexture 上，点击物件即原地编辑，并保存在当前浏览器。

视角控制：`apps/studio/ui/HumanViewController.js` 提供轨道 / 第一人称 / 第三人称三种模式。世界优先（worldFirst）环境加载后按当前交互模式进入人称视角（初始为第一人称）；切到「编辑」回到轨道，再切回「探索」恢复上次选择的人称视角，偏好由 `human-view.mode` 事件记录。非世界优先环境不挂载该控制器，工具栏对应按钮显示「只读」。轨道仍是该控制器自身的初始模式。人类体是只用于查询的胶囊 manifest，不进入 ObjectStore / Physics / Navigation：移动前用生产 Rapier 的 `checkManifestPose` 判定无碰撞，地面高度来自 `physics.raycast`，第三人称相机会被真实墙体拉近。人类视点通过 `InteractionSystem.setHumanViewPose` 成为当前交互视点。

放置资产：资源库、机械资产创建和生成结果的「放置到〔世界名〕」打开当前场景，预览跟随指针，点击可用表面后才真正创建对象。遇到障碍可继续选点；Esc 或「取消放置」清除预览，切换世界也会取消。资源库保留分类和搜索，并提供显式的「放到视口中心」。
底部「生成落点」仍支持固定未来生成物的锚点。生成结果托盘的「放入世界」用于快速放置和后续 Agent 验证：有锚点时用锚点，否则用视口中心。

图片生成仍使用现有 Build 流程与连接器配置；生成任务运行中的占位 ghost 与 Observatory 未改动。

## 原版二层魔女小屋迁移

访问 `/?world=magic-cabin`，或选择「魔女小屋 · 原版迁移」。这与上面的简化林间工坊是两个世界。

直接迁移参考 HTML 的两层房屋、旋转楼梯、室内外陈设与点击动画。点中物件即可交互；浮出的动作按钮可以重复执行。「全景 / 一楼 / 二楼」改变观察位置，「显示完整外墙 / 剖开房屋」切换原版切面。「寻找可交互物件」可定位小物件，方便发现书架书本、计划板便签等细节。路牌和便签支持原地文字编辑，挂画支持图片地址或本地图片上传；编辑内容保存在当前浏览器。

详细迁移范围、来源与验证见 `modules/world/content/magic-cabin/README.md`。本次按用户要求不运行浏览器验证，验证使用代码测试、真实 Rapier / Recast、类型检查与构建。


完整代码项目已接入主工作台。世界页面点击「代码世界」，可编辑、运行、发现动态动作、保存和重开。任务面板 AI 和 MCP 操作同一运行实例。详见 [操作说明](../../docs/modules/code-project.md#studio-主工作台)。

### Recipe 材质编辑

普通世界中，由 Studio/MCP 登记的 Recipe 实例支持对象属性 → 材质。展开后可在独立材质球中预览基础 PBR、高级 PBR 和程序化纹理，编辑模式下应用到选定部件。预览通过 AssetModule 的真实 Recipe 编译入口生成，不进入世界、不会修改共享资产。应用复用 Object Forge 的版本校验、预览/应用和单实例替换；MCP 修改后面板同步。未登记源定义的内置模型、任意导入 GLB 和原生代码世界不显示此编辑器；它们需要各自的源定义编辑入口。

### 场景表现工作台

普通运行时世界 → 工具栏「场景表现」。编辑模式可从自由视角创建透视相机，修改位置、目标、视场角、画幅及裁剪面；自由视角与创作相机预览独立。可增加最多 16 个方向光、点光源或聚光灯，调整颜色、强度、位置、方向及可选阴影。HDRI 可继承世界、关闭，或选择随应用提供的室内/庭院/街道预设，并调整强度、背景。应用修改统一调用 SceneFacade setPresentation，支持 MCP 同步、历史撤销/重做、世界存档；HDRI 文件加载有明确状态。

PNG 1920/3840 为独立 WebGL 光栅静帧的长边分辨率，按已保存相机画幅输出（无创作相机则使用当前自由视角），采用 PBR、ACES 色调映射、抗锯齿及受限阴影贴图，隐藏编辑装饰，不是路径追踪器，也不包含 WebGPU 专属后处理、SPZ 或独立 authoring 场景。GLB 导出共享离线 SceneGLBExport 核心，支持全部或选中托管对象，包含实际 PBR 纹理和创作相机/灯光，仍受对象数量与纹理预算限制，不包含 HDRI、内置环境建筑、物理、动画或交互。完整恢复使用世界包。

场景表现中的 PNG 输出支持“仅托管对象”：静帧期间隐藏当前世界的内置建筑与雕塑（不改变编辑场景及世界状态），保留已配置的环境光与背景；取消勾选可按原方式包含世界环境。

### 视口画质与自主角色

世界编辑工具栏的「画质」允许实时选择 50%–200% 的视口像素倍率（默认原生 100%）。它不更改世界、物理、相机宽高比或静帧导出分辨率，也不自动降低画质；实际像素比仍受 GPU 附件尺寸限制。

检查器的「世界工具 → NPC 自主行为」可配置观察、跟随、巡逻、感知视角、距离、有限记忆及速度；可载入现有策略、刷新状态、移除策略。写入走 Scene 的修订号和事务队列，可随场景存档恢复。旧策略不指定视角时保持原来的 360°/180° 行为，新面板默认 120°/90°。NPC 只依据真实感知更新记忆，手动动作优先。

## 本地居民工作台（可选）

用 [Interactive Home 的 desk 构建步骤](../../examples/interactive-home/README.md) 准备两台房间电视。如果 Studio 已运行过本版生产构建（`npm run build`），一条命令即可打开：`node apps/agent-host/home-studio.mjs --built <已构建的桌面示例目录> helper`。它临时启动两个本地预览，退出时一起关闭。也可以复用正在开发的服务：

1. 仓库根目录：`npm run libraries:build`，然后 `npm run dev -- --host 127.0.0.1 --port 5173`。
2. 在 desk 构建副本目录运行 `npx vite preview --host 127.0.0.1 --port 4173`。
3. 仓库根目录：`node apps/agent-host/home-studio.mjs http://127.0.0.1:5173 http://127.0.0.1:4173 helper`。需要 Playwright Chromium，或用 `CHROMIUM_PATH` 指向本机 Chrome。两个地址必须是可信的本地服务。末尾为居民 ID；首次创建，同一 ID 重启后继续使用。
4. 在新开的专用 Studio 窗口，选「Agent → 打开居民工作台」。写静态 HTML，保存 → 预览 → 选电视 → 发布。打开「查看访客画面」可在真实房间看到结果。保存新的私稿不会改电视；撤销或默认一小时到期后电视自动回到无信号。关闭 Studio 窗口结束本次本地会话。

**权限和存档。** 此入口管理的是所选居民的 Interactive Home，不会控制 Studio 中任意项目。Studio 页面可打开工作台，但拿不到草稿或授权。真正的编辑器在独立浏览器上下文里；HTML 由既有被动预览器渲染，不在编辑器中直接执行。客厅/卧室只接收授权版本的 PNG；不能读源码、改草稿或控制电脑。撤销可禁止后续读取并清除受控画面，不能收回别人已保存的截图。主机本地的 `~/.agentscape/private-homes` 保存草稿与版本；已关闭/过期的授权不恢复，同一居民同一目录一次只开一个写入进程。进程意外退出留下 .lock 时，先确认旧进程已停止，再删除对应锁文件。

**接入自己的 Agent。** CLI 默认纯手动，不调用模型。宿主可用 `openHomeStudio(browser,{studioOrigin,homeOrigin,directory,actorId,adapter,modelId})` 传入可信 Studio 框架插件相同的描述符（`id`、`run({prompt,tools,signal})`）。只有主人在工作台点「交给居民 Agent」才启动该次任务；插件经官方 MCP 内存通道仅看见 `private_workspace`，不能发布、授权或选择另一个居民。它不继承 Studio 世界写入工具，也不安装远程插件。只使用有权向其提供该居民草稿的模型服务。无需 Modal 或云沙盒。

离线端到端验收：`node dev/acceptance/home-studio.mjs <已构建的 desk 副本>`；用真实 Studio、Chromium 和本地确定性插件，不需要 LLM 或 GPU 账户。
