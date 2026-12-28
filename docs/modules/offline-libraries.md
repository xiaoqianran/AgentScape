# AgentScape 原生工程扩展接入记录

对应[50 项调研](../architecture/native-research-50.md)和[原生兼容方案](../architecture/native-module-compatibility.md)。这份记录区分内置导入、复用服务和仅参考设计。目录里计数的是导入路径，多个路径可以属于同一项目。

## 从 Studio 开始

进入「代码世界」，展开「离线模块」，搜索路径或选择「新建轨迹与粒子示例」，点击运行。也能导入[示例目录](../../examples/code-project/extension-orbit)。示例组合了批量粒子、拖尾、BVH 查询、补间和参数受限的 setSpeed 动作。保存世界状态后，重新打开会恢复角度与速度。粒子与拖尾历史从新帧重建。

已有 Three.js 工程可直接在原构建环境安装[独立包](../../sdk/extras/README.md)。原生入口适配器对直接命名导入的四个顶层工厂调用登记清理，包括导入别名。更复杂的所有权关系交给原工程管理。保留原宿主时不要求创建 WorldRuntime、切换应用框架或改用 Studio 的渲染器。

## 渲染版本兼容

默认 Three.js r188。普通 native JS 工程始终与宿主共享唯一 Three 实例。旧 postprocessing 6.39.6 的上游 peer 范围尚不包含 r188，因此目录明确标注仅 r187；不会在 r188 宿主下注入它。要运行旧 native 项目，可从本源码启动 `npm run dev -- --mode three-r187 --port 5175`，或让外部 Engine SDK 宿主使用 r187。保存项目的旧模块快照校验保持不变。独立 HTML 工程若导入内置 postprocessing，可在同一个 opaque iframe 中自动选用整套 r187 Three 和对应 addons；带自定义 Three import map 的工程不自动混装版本。两种宿主各自只有一份活的 Three namespace，世界运行时共享同一份源码。

构建时从独立的 `dev/three-r187/package-lock.json` 正常安装两项旧依赖并生成惰性快照；它不改变主 npm 依赖树，也不采用 --force/--legacy-peer-deps。新代码优先使用宿主 rendering 服务或 Three 官方 API。

### r188 升级验收（PC2，RTX 4060，Chrome）

- 稳定默认宿主严格安装，无 peer 冲突；原 43 个 r187 库快照逐一 hash 比较无变化。惰性库源文件总量约 9.12 → 16.07 MB，运行时只加载所需 profile，两个版本不共享活的 Three 对象。
- Manhattan 将 SSAO 转为共享 GTAO、Bloom、FXAA，原 vignette/defocus film 算法迁至 TSL；原光束 UV 公式转为透明纹理。WebGPU 与强制无 WebGPU 的 WebGL2 fallback 均实际出图，原 SSAO 与 GTAO 并非逐像素等价。
- GPU：owned MRT 释放后剩余对象 0；dynamic Gaussian 4096 splats 6 次移动与静态参考无像素差、storage 258280 → 0；分页和层次 Gaussian 的失败重试与清零通过；Meshlet 8 种视图/遮挡/尺寸变化相对于原始绘制均 0 像素差、索引完全相同。新上游 revision 不自动放开内部 API。
- Packed Core/Extras r187 和 r188 均严格单实例安装。独立 Runtime 的无 Three 空目录安装通过。旧 r187 Native composer 与 r188 Native 官方 composer 及 HTML 的独立 r187 composer 另有浏览器回归。

每周与手动执行 Three.js 兼容 workflow 的 upstream-renderer-canary，不修改主 lock。真实 npm tarball 的已用 addon 路径、核心具名导入与 MRT+GTAO 画布分别验证；无法取得 WebGPU adapter 时明示，仅 WebGL2 检查通过；若 next 标签不存在或 API 缺失，该 canary 标为失败而非假绿，不阻断 PR 的 stable/minimum。

## 发现与导入

- Engine SDK 的 listProjectLibraries()、Studio 工程读取结果的 libraries 和 Studio 离线模块列表共用同一份目录。AI 通过现有 readStudioProject 或 studio_project 的 read 操作取得 specifier、version、hash。
- 可使用静态导入和字符串字面量动态导入。目录还提供 available（当前 native 宿主是否支持）和必要时 requiresThree。只执行被工程请求的模块，动态导入的源码在预检阶段一并准备。使用当前宿主的 three。脚本中未声明的副作用仍由作者负责。工程执行沿用原有信任策略。
- 独立入口共 4 个，分别是 agentscape3d-extras 下的 scope、trail、spatial、particles。CodeProject 工厂和 setup 均提供 onDispose。清理回调同步执行，按逆序调用，一个失败仍继续其余清理。初始化失败保留最初异常。不要重复登记已由 rendering 服务拥有的对象。
- 第三方入口共 12 个，分别为 meshline、three-mesh-bvh、three.quarks、@tweenjs/tween.js、camera-controls、postprocessing、three-custom-shader-material/vanilla、tweakpane、yuka、xstate、@pixiv/three-vrm 和 @pixiv/three-vrm-animation。
- 18 个 Three.js addons 覆盖控件、GLTF、Draco、KTX2、RGBE、Meshopt、IK、动画片段、贴花、几何工具、八叉树、胶囊体、水和天空等。精确路径以[构建清单](../../dev/build-project-libraries.mjs)和 Studio 搜索为准。KTX2 与 Draco 随对应入口带有默认解码资源。外部模型引用的纹理、环境图等仍须自行提供。

## 工程往返与兼容边界

首次打开需要已安装的本地模块库，或可获取 Studio 对应的按需静态文件。执行后保存世界状态才把已解析的模块作为带版本和 SHA-256 的 JS 文件放入 agentscape-libs/。先保存再导出 ZIP 可保留这些副本。重开时复用工程副本并校验当前目录的版本与摘要，无需访问 npm。这里的离线重开指宿主已启动，未提供离线安装 Studio 的服务。

- 根目录 package.json 的 dependencies、devDependencies 和 npm 锁的 packages 参与已用模块的版本检查。锁优先。特殊协议、工作区软链接、复杂宿主优先走本地构建。版本冲突、文件重名或摘要不符会停止新工程激活，不自动覆盖。跨版本迁移先保留原件并在副本中重新验证依赖。
- 浏览器不会自行安装未知包。磁盘工程继续用原构建链或 dev/build-code-project.mjs 处理实际安装的依赖。内存工程只能额外引用白名单。主文件及源码大小限制仍生效，多个大型解码器经深层重复导入可能触及链接体积限制。
- 当前 WebGL 粒子适配在构建时将 three.quarks 的八个 GLSL 片段展开，保留上游署名，避免加载时改写宿主 ShaderChunk。升级粒子版本需重新核对生成逻辑。显式调用其原生全局注册函数仍会修改全局表。
- 新依赖只装在开发仓库，单独安装 extras 不引入完整 Engine。特殊格式、输入映射、镜头和插件的资源释放由使用方登记。保留宿主 controls 和 Composer 时，避免再建同类控制器或重复绘制。Studio 普通入口转换仍受[语法边界](native-semantics.md)限制。

## 50 项研究的落点

| 编号 | 本次处理方式 |
| --- | --- |
| 01、02、03、04 | 宿主 Three.js 共享，沿用已有 Fiber 接入。Threlte 和 TresJS 可从原循环调用独立包，未安装两套新前端框架，未做其框架专项测试。 |
| 05、06、07、08、09、10 | 借用分阶段初始化、显式释放、共享资源与实例分离。保留原有 Studio Prefab，不加载其他完整引擎，未移植冻结系统或 ECS。 |
| 11、12、13、14、15 | 保留 Vite 与 Rolldown。实现外部 three、有限包名解析、依赖快照和实例清理。避免多套编译器和模块注册表。 |
| 16、17、18、19、20 | 直接接 BVH 和 Yuka。原有 Rapier、Recast 和 SimulationSession 继续掌握物理、导航与步进。未再装 cannon-es。 |
| 21、22、23、24、25 | 接入 three.quarks、postprocessing、MeshLine 维护分支 meshline 和原生材质扩展。路径追踪需要单独设备与累积预算，保留为宿主选择。 |
| 26、27、28、29、30 | 接入 Tween、Camera Controls、VRM 与 VRM 动画。GSAP 上下文和 Theatre 对象绑定的需求由显式清理、已有动作参数和时间轴承担，未内置两套编辑器。 |
| 31、32、33、34、35 | 保留原 glTF Transform 管线。加入 Meshopt 解码、Draco 与 KTX2 加载入口。3D Tiles 专用分区仍交给宿主，未把地图服务设为通用工程依赖。 |
| 36、37、38、39、40 | 复用现有 Spark 与 Gaussian 预览路径。Potree、iTowns、deck.gl、PixiJS 仅参考驻留、图层与调度边界，未嵌入其他查看器。 |
| 41、42、43、44、45 | 保留 AudioSystem 及音频时钟，加入 Tweakpane。保留原 Studio 属性面板。未引入 Howler、Tone、Leva 或默认注入 GPU 捕获工具。 |
| 46、47、48、49、50 | XState 可按需导入。复用现有编辑历史、共享世界、MCP 桥接和 Playwright。没有把 Yjs 协议或 Excalidraw 画布引入场景存档。 |

## 复查

根目录 npm ci 在 postinstall 生成模块目录。禁用安装脚本或更改扩展后手动运行 npm run libraries:build。生成的 library-cache 与 sdk/extras/quarks.js 不提交，Engine 构建会携带所需目录。

- [集成测试](../../tests/integration/project-libraries.test.js) 覆盖全部入口、三维坐标、重复清理、版本冲突、失败回滚清理、原生目录与 ZIP、50 次粒子挂卸。挂卸计数不代表显存基准。
- [浏览器测试](../../tests/browser/project-libraries.spec.js) 覆盖 Studio、多个第三方库联用、离线恢复和动作。可选真实解码测试需要设置 AGENTSCAPE_DECODER_FIXTURES，目录中放入 [Draco cube](https://github.com/google/draco/blob/main/testdata/cube_att.obj.edgebreaker.cl10.2.2.drc) 改名为 as-cube.drc 和 [Three.js ETC1S](https://github.com/mrdoob/three.js/blob/dev/examples/textures/ktx2/2d_etc1s.ktx2) 改名为 as-etc1s.ktx2。这两份样本不随项目发布。
