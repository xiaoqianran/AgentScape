# AgentScape · 世界创作平台的设计研究与开发路线

研究日期：2026-12-01。基线：已合入 `9eaaf6a` 的创作工作空间。本文件是设计与技术研究，不代表以下功能已经上线。

## 1. 定位：艺术展览馆 × 专业编辑器 × 世界运行时

现有 Spline Home 已从模拟产品转为真实目录、草稿与创作入口。下一步不增加新的一级页面、不增加第二套运行时、不为装饰性动画引入新的框架。形成统一的 AgentScape 品牌：作品是主角，控制面退居背景；想象空间负责叙事，Studio 负责创作与运行，技术状态始终真实。

- 展览态：电影级封面、非对称编辑式排版、强弱节奏、少量环境动效、明确的观看路径。
- 工具态：石墨/夜蓝中性底色、低饱和薰衣草交互强调、精确的字距和面板、键盘可达、状态明晰；与现有 DESIGN.md 的冷色温方向一致。
- 世界态：画布拥有视觉优先权。保留场景树、属性、源码、智能体、任务和时间轴的功能边界；只在需要时呈现工具。
- 禁止：假生成、假连接、假分享、假世界截图、无意义重连、仅为艺术效果增加常驻 Canvas。

## 2. 设计案例：学习原则，不复制作品

| 案例 | 核心启发 | AgentScape 应用 |
| --- | --- | --- |
| [Lusion](https://lusion.co/) · [Porsche: Dream Machine](https://lusion.co/projects/porsche_dream_machine/) | 概念、3D、运动和合成先确立叙事；精选作品主导首页 | 一个主视觉、少量精选作品、单一主 CTA，作品详情采用分幕叙事 |
| [Bruno Simon · 2025](https://bruno-simon.com/) | 真实可探索作品与明确控制指引、质量切换、无服务器时的局部降级 | 实际世界的预览/体验入口、操作提示、独立运行，不把所有导航做成 3D 游戏 |
| [Active Theory](https://activetheory.net/) · [CSSDA 2023 获奖项目](https://www.cssdesignawards.com/blog/2023-website-of-the-year-winners/394/) | 沉浸的媒体与技术表达 | 研究光线和转场，不能照搬专有代码；本次官网文本仅返回 JS 提示，未声称完成其动态体验验收 |
| [Cosmos](https://www.cosmos.so/) | 以作品、收藏和视觉关联组织灵感 | 灵感以构思集、主题、图片与关联内容组织；暂不建设社交推荐流 |
| [Linear · 2026 设计精修](https://linear.app/now/behind-the-latest-design-refresh) | 降低辅助导航视觉权重，位置栏与当前视图操作分层 | Studio 的产品导航、项目状态、当前视图工具分离；减少边框、弱化不活动区域 |
| [Spline V2](https://spline.design/blog/spline-v2) · [编辑器 UI](https://docs.spline.design/basics/understanding-splines-ui) | Agent / Objects / Assets、Preview / Edit / Code，WebGPU、MCP 与源码协同 | 保留同一 Runtime，在探索、编辑和源码之间切换，不产生第二个场景所有者 |
| [PlayCanvas 编辑器](https://developer.playcanvas.com/user-manual/editor/interface/) | Hierarchy、Viewport、Inspector、Assets、Toolbar 分工清晰 | 选中对象驱动属性面板；快捷键与工具栏一致 |
| [SuperSplat](https://developer.playcanvas.com/user-manual/supersplat/) | 本地编辑与显式发布分离；可调相机、后处理、预览、时间线 | 重视资源可见性、封面和当前场景；本机默认可运行，外部服务可选 |
| [Alain Matte · Lydia and the Mist Rider](https://alainmatte.artstation.com/projects/Qxnd3E) | 环境构图、建筑、空间布局和叙事一致性 | 世界设定图、主视图、空间草图与局部特写一起形成视觉手册 |
| [Tomasz Hausmann · The Forgotten Road](https://www.artstation.com/artwork/NqXObP) | 前景到远景引导、晨雾、材质细节与环境叙事 | 林间工坊、魔女花园的氛围和构图原则 |
| [Isa Raaijmakers · Mountain Side Village](https://isaraaijmakers.artstation.com/projects/rAVRqL) | 山体与云层之间的尺度对比，村落成为视觉锚点 | 森林文明、浮岛与远景的层次设计 |

以上作品作为人工参考链接，未下载、复制、训练或加入产品图片。作品与资产的使用许可须单独核实。原创素材应有自己的世界设定与构图，不复制艺术家的具体作品。

## 3. 源码研究：9 个公开仓库、17 个文件

通过 GitHub tree API 定位文件，再读取公开源文件。记录 tree 响应的短标识，用于复核研究快照（不是声称这些均为 commit ID）。不安装外部依赖、不运行外部仓库脚本、不复制源代码入项目。

| 仓库（tree 短标识） | 已阅读文件 | 可迁移机制 |
| --- | --- | --- |
| [brunosimon/folio-2025](https://github.com/brunosimon/folio-2025) `70764a9` | `sources/Game/PreRenderer.js`, `sources/Game/ResourcesLoader.js` | 资源加载器复用、纹理压缩支持、预热；借鉴生命周期而非移植游戏循环 |
| [playcanvas/editor](https://github.com/playcanvas/editor) `fc607a2` | `src/common/thumbnail-renderers/thumbnail-renderer.ts`, `model-thumbnail-renderer.ts`, `src/editor/assets/assets-thumbnail-regen.ts` | render target 复用，包围盒构图，材质依赖触发缩略图刷新，帧级请求合并 |
| [playcanvas/supersplat](https://github.com/playcanvas/supersplat) `ba3678e` | `src/render.ts`, `src/ui/scene-panel.ts`, `src/ui/timeline-panel.ts` | 等待真实 postrender，AbortSignal/超时，独立输出缓冲区、finally 恢复；时间轴按可用宽度计算刻度 |
| [mrdoob/three.js](https://github.com/mrdoob/three.js) `736aceb` | `editor/js/Viewport.js`, `Sidebar.Properties.js`, `History.js` | gizmo 操作完成时提交命令，条件化属性页，撤销/重做通知和连续编辑合并 |
| [pmndrs/drei](https://github.com/pmndrs/drei) `bf6f4ad` | `src/core/Stage.tsx`, `Bounds.tsx` | 按包围盒与视口计算展示相机；环境光、阴影和材质展示预设 |
| [BabylonJS/Babylon.js](https://github.com/BabylonJS/Babylon.js) `fc02a0d` | `packages/dev/core/src/Misc/screenshotTools.pure.ts` | 非当前相机走 render target，像素读取后释放，恢复相机与渲染状态 |
| [microsoft/vscode](https://github.com/microsoft/vscode) `8a54d5a` | `src/vs/platform/remote/common/remoteAgentConnection.ts` | 显式连接生命周期、等待重连与重连中事件、取消、永久失败 |
| [bvaughn/react-resizable-panels](https://github.com/bvaughn/react-resizable-panels) `afcd60a` | `lib/flex/hooks/useDefaultLayout.ts` | 布局持久化及区分用户交互与程序更新；可见分隔符与键盘可调 |
| [radix-ui/primitives](https://github.com/radix-ui/primitives) `eb3a2b7` | `packages/react/dialog/src/dialog.tsx` | modal 焦点约束、关闭后的焦点归还、外部点击处理；继续优先使用原生 dialog |

采用策略：先使用现有组件与 Three.js API；不引入 PlayCanvas/Babylon 引擎，不将场景迁移至 R3F，不移植 VS Code 工作台，不为单个转场引入动画库。独立库仅在明确测试与维护收益时评估，复制代码前核查其许可证与第三方资源权利。

## 4. 现有 AgentScape 代码落点

- `apps/spline-home/src/product/{ProductApp.jsx,product.css,concepts.js}`：工作区、真实世界卡、原创构思和程序化图形。下一轮替换低保真构思插画，保留路由和目录。
- `DESIGN.md`、`apps/shared/design/tokens.css`、`apps/studio/ui/chrome/`：共享语义 token、产品与编辑器视觉层次。避免复制三套调色板。
- `apps/studio/react/{shell,scene,inspect,world,worlds}`：已具备真实编辑器、场景树、属性和世界图鉴。沿用编辑状态、原有命令队列和 undo/redo。
- `dev/generate-world-previews.mjs`：已有批量真实浏览器截图与 sharp WebP 转码、原子发布；无需新增后台渲染服务。
- `application/native-scene/SceneObserver.js`：已有共享 renderer 的重绘与同步 canvas 拷贝，供 AI 观察；目前编码 JPEG/Base64 且限定 1024，不能直接当高清封面存储协议。
- `modules/rendering/captureStill.js`、`modules/world/runtime/systems/RenderingSystem.js`：已有独立 WebGL 高分辨率导出。当前明确排除 NodeMaterial、部分生成视觉和 authoring 场景；不能直接当通用 WebGPU/GS 封面机制，也不应自动为每个项目创建新 context。
- `apps/studio/code-project/StudioCodeProjects.js`：有项目 ID、revision、runningRevision、runtimeId、独占执行事务与保存；可用于隔离封面过期和跨世界写入。
- `apps/studio/persistence/AuthoringWorldStore.js`：已有草稿元数据持久化；封面用独立小型 IndexedDB 缓存（或经过迁移测试的现有元数据扩展），不把大 Base64 放入项目 JSON。
- `sdk/studio/cli.mjs`：单宿主静态/动态世界服务器，未实现完整 capability API。
- `apps/studio/config/capabilityEntry.js`、`bootstrap/createStudioRuntime.js`、`bootstrap/createStudioAgent.js`、`bridge/StudioLiveBridgeClient.js`、`agent/RemoteAgentClient.js`、`code-project/SharedWorldRepository.js`：已有状态归一化、自动 MCP 与请求入口，但独立宿主仍可能无条件请求不存在的服务。

## 5. 艺术方向：Celestial Editorial / 星域叙事

不是把所有页面染成紫色。品牌保持低饱和中性色，艺术作品可以有独立颜色；只有交互强调色统一。首页不依赖 Canvas，作品图像由本地静态文件提供，加载失败保留文字和渐变占位。Studio 保留克制工具感。

第一套原创主题：五个世界，每个 1 张广角主封面 + 2 张叙事细节，共建议 15 张。先出五张主图再决定是否扩展，避免一开始生产大量低价值素材。

| 世界 | 美术设定 | 镜头与视觉焦点 |
| --- | --- | --- |
| 宇宙孤独 | 靛蓝、星尘、苍白行星光、黑曜岩、微小旅人 | 24mm 广角，宏大行星环与渺小人物；留出安静负空间 |
| 森林文明 | 苔绿、晨雾、温暖木质建筑、古树 | 分层树冠、河流/栈桥引导线，前中远景与生活痕迹 |
| 魔女花园 | 暖金、灰紫、青绿植物、玻璃与铜 | 温室拱门、炼金实验台；点状光源与冷暖反差 |
| 永不沉睡的城市 | 黎明琥珀、雾蓝、湿润街面 | 街巷透视，人群与交通形成节奏；细节不抢主焦点 |
| 世界尽头的门 | 深海蓝、银白、古遗迹与漂浮结构 | 环形空间门与尺度对比，清晰轮廓，不靠满屏 bloom |

作品素材与运行截图物理隔离：
- `public/imagination/<slug>/` 建议存原创主图、详情图和轻量 WebP；原始生成记录可放在既有素材归档系统，仅保留可发布版本。
- `public/previews/worlds/` 和 `public/previews/code-worlds/` 继续真实渲染，不用概念图替代。
- 建议图片记录：id、用途、来源/许可证、生成模型与提示词（原创生成时）、尺寸、替代文本、版本。布局使用 aspect-ratio、srcset/sizes、lazy；首屏主图 eager，其他按需。
- 推荐预算：主图 1920×1080、卡片 640/960 宽，实际压缩后主图尽量 ≤ 350 KB、卡片 ≤ 120 KB；复杂场景可在人工视觉评审后放宽，不以压缩阈值牺牲作品。

## 6. P0 — 独立宿主能力与服务状态（稳定性优先）

建立同源宿主声明（例如一个版本化 JSON endpoint），表明模式及可用/已配置服务。完整服务依旧使用现有 capability API，旧静态部署保留有界兼容路径；不能通过 404 当成健康。

- 独立宿主默认不自动探测未配置的 Agent Host、共享世界仓库、MCP；如果已显式启用 MCP（参数/设置）仍允许按需连接。
- 服务状态区分：未配置、连接中、就绪、重连等待、不可用、关闭。不使用 navigator.onLine 作为唯一依据。
- 一个连接管理入口、同一服务最多一个进行中请求；失败指数退避加随机抖动、上限、可取消；用户明确关闭或宿主销毁即停止。已连接后的恢复与初次未配置的服务分开处理。
- UI 文案体现真实能力，未配置不等于错误；局部禁用依赖该服务的动作，不影响本机编辑/保存/执行。
- 不将 token、绝对世界路径暴露给浏览器状态。保留 loopback Host 校验、现有信任与显式执行要求。

验收：单独启动 runtime 后打开首页、图鉴、Studio，无默认探测错误；启用服务后正确连接，停止服务出现可解释状态；重连成功；切换页面/关闭不泄漏计时器；完整开发模式原功能通过。

## 7. P0 — 动态世界自动封面（通用捕获而非第二个 Renderer）

统一逻辑服务 PreviewService，底层使用已有渲染入口。不要创建独立常驻渲染器。

1. 成功运行或保存后发出捕获请求（首次有效帧、资源准备好）；手动更新允许指定当前视角。源代码修改未运行、失败运行或普通列表浏览不触发。
2. 依据世界 ID、runtimeId、已提交版本做合并与所有权检查；旧任务被取消，结果只允许写回请求对应的世界/版本。
3. 复用场景当前真实帧，通过同步拷贝或适配实际 WebGL/WebGPU render target；先验证本机支持。需要独立构图时使用克隆相机与已有渲染通道，finally 恢复状态，不推进模拟时钟，不改变用户相机与选中状态。
4. 等待有界 frame-ready（不能只 sleep），隐藏标签页/画布过小/取消时跳过；保留上一张有效封面。
5. 浏览器 Canvas/WebP 编码，建议 1280×720，质量 0.82；返回 Blob，限制尺寸和容量；不在实时渲染循环做编码。明确 PNG fallback MIME。Object URL 必须回收。
6. IndexedDB 原子更新 `{worldId,revision,blob,width,height,updatedAt}`。需确认写入的 revision/runtimeId 仍匹配，避免多标签页覆盖较新的封面。失败不删除旧封面，不改变世界存档。
7. 首页、Studio 世界馆、Examples 共用封面解析策略：真实动态缓存优先、已发布静态封面其次、无有效封面时直接图标。不能把概念图当截图。

内置封面仍走 `npm run generate:world-previews -- --force <worldId>`，代码示例加 `--code`。人物资产、环境、灯光更新时显式重刷受影响的世界；可后续接入依赖清单与 CI 检查，但不强制每次开发运行都截图。

验收：原生 WebGL、托管 WebGPU、GS、保存的 authoring 世界（针对各自支持路径），非空、正确版本、真实场景；失败/超时/跨世界切换保留旧封面；50 次捕获只有原运行时 Canvas，不泄漏对象 URL 和 render target；截图不推进世界时间；首次/重复读取无封面 404。GPU/内存须以实测判定，不能用 canvas 数量代替 VRAM 测量。

## 8. P1 — Studio 精修：一个世界，三种工作方式

复用现有 world / code project / authoring 状态，做视图与控制的组织，不改变执行权限。

- 顶部：品牌/路径、项目名、保存状态与运行状态；右侧主要操作、连接入口。工具不要与产品导航混在一起。
- 左侧：场景树 / 资源 / 智能体，根据工作任务切换；保留搜索、分组和选择同步。
- 中间：唯一真实 Canvas；聚焦对象、切换相机、编辑/探索/源码切换；源码视图不再拥有独立场景。
- 右侧：统一对象 Inspector，按类型呈现位置、材质、物理、语义动作等真实可编辑属性；未实现能力不显示伪控件。
- 底部：按需打开既有时间轴、执行过程、日志；任务与时间进度都来自实际状态。
- 面板分隔符可拖拽和键盘操作，保存折叠/宽度偏好；编辑中布局变化不触发重建世界。小屏以折叠/抽屉为主。
- 视觉 token：共享基础色、文字、描边、间距、圆角、焦点；主题差异通过语义变量而非复制所有 CSS。减少重描边、无意义玻璃卡、重复按钮。功能密集区使用 13–14 px 正文与 32–40 px 控件，移动端保证可触达。

验收：现有真实场景操作/命令/撤销重做/源码/保存/智能体路径无回归；360/768/1440/1920 宽布局；键盘操作、焦点恢复、减少动画；同一世界切换工作模式不重建 WebGL/WebGPU context；真实 Ego Lite 截图逐页视觉 QA。

## 9. P1 — 艺术素材与产品呈现

使用原创主图替换五个程序化概念图，细化首页 hero、精选世界、灵感详情、作品与错误空态；保留真实目录与 IndexedDB 数据。详情支持主图、世界观、空间草图/细节图与创建草稿入口，不增加假的评分、收藏人数或生成按钮。静态站可用，不强制启动 GPU 或 MCP。

验收：五张主图有独立艺术方向；素材来源可追溯；图片断网/缺失优雅降级；首页无多余 Canvas、无跨站热链、无重型引擎下载；四种屏幕宽度通过；保留 prototype=1 兼容测试。

## 10. 执行顺序与控制范围

1. P0 宿主声明与连接行为 + 测试。
2. P0 通用动态封面 + 本机缓存 + 真实 renderer 验证。
3. P1 共享 token、Studio 工具组织与面板视觉精修。
4. P1 五张原创主题主图并接入 Imagination；经视觉评审再补 10 张细节。
5. 汇总：全量单测、架构、typecheck、构建、SDK 包边界；PC2 Ego Lite 真浏览器检查；PC2/CNB/GitHub 同步。

每阶段单独验收、简体中文 Conventional Commit；不为全站视觉重构而阻塞运行时修复。外部开源项目仅用于设计和实现机制研究。此轮未修改产品代码、未生成或引入外部美术素材、未验证外部网站实时动效或进行外部项目本地部署。
