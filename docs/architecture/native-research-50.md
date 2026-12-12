# AgentScape 原生 Three.js 扩展调研 · 50 个项目逐项记录

2026-12-12 · [决策汇总](native-research-decisions.md) · [先前兼容方案](native-module-compatibility.md)

研究问题是普通 Three.js 工程引入一项能力后，谁拥有循环、数据、资源和编辑权限，Studio 又怎样让同一个工程可重开、可调试。按项目计数，同一项目多份材料仅算一次。每行项目名链接到本次阅读的官方文档、仓库说明、示例或源码，后附检索位置。最后一列为本项目建议和待验证场景。

阅读深度为围绕所列机制的定向阅读。cannon-es 与 Yjs 直接阅读实现文件。其他条目以一手文档和示例为主。文档版本以链接为准，如 A-Frame 1.7.0、Unity 6000.0、PixiJS 8.x。浮动分支及 latest 页面可能变化。未做安装、运行对比或许可证准入评估，不能据此声称兼容某版本或获得性能提升。


## 宿主循环与资源所有权

| 编号 | 项目与阅读位置 | 观察到的机制 | AgentScape 可借鉴之处与验证边界 |
| --- | --- | --- | --- |
| 01 | [Three.js](https://threejs.org/manual/pages/cleanup.html) · Cleanup · ResourceTracker | 从场景摘除节点和释放几何体、材质、纹理是两件事。示例跟踪资源后统一释放。 | 给模块记录自建资源与借入资源。两个实例共用贴图时，卸载其中一个后另一个要能继续绘制，不能递归销毁整棵宿主树。 |
| 02 | [React-Three-Fiber](https://r3f.docs.pmnd.rs/api/hooks) · Hooks · useFrame | 组件在绘制前收到秒级时间差，卸载自动退订。某些渲染优先级会交出自动绘制权。 | 适配器只订阅更新，避免为排序接管绘制。挂卸两次后，每次宿主帧只能更新一个活实例。 |
| 03 | [Threlte](https://threlte.xyz/docs/reference/core/use-task) · useTask · autoInvalidate | 任务默认会请求下一帧，可以关闭自动刷新并自行决定何时刷新。 | 把“数据已变”和“还需要下一帧”分开。静止轨迹仍要老化，最后一点消失后按需画布应重新休眠。 |
| 04 | [TresJS](https://docs.tresjs.org/api/composables/use-loop) · useLoop · Priority | 同一画布内回调按优先级执行，同级按注册顺序。文档用相机跟随目标说明先后关系。 | 文档标明在目标移动后采样、在绘制前更新。反转组件挂载顺序，检查轨迹是否落后一帧。 |
| 05 | [A-Frame](https://aframe.io/docs/1.7.0/core/component.html) · Component · remove / pause | 暂停用来停掉动态行为，移除组件或实体脱离场景时调用 remove 撤回改动。 | 区分暂停、恢复和销毁。隐藏再显示不丢状态，移除后事件监听归零，不能将所有不可见对象判为已销毁。 |

## 引擎调度、缓存与实例

| 编号 | 项目与阅读位置 | 观察到的机制 | AgentScape 可借鉴之处与验证边界 |
| --- | --- | --- | --- |
| 06 | [Babylon.js](https://doc.babylonjs.com/features/featuresDeepDive/scene/optimize_your_scene) · Optimize your scene · freeze | 材质冻结会阻止着色器跟随变化更新，世界矩阵和活动网格也有冻结接口。 | 只对明确静态且归自己管理的数据启用缓存。修改材质或移动父对象后要能使缓存失效，禁止整场静态化。 |
| 07 | [PlayCanvas](https://developer.playcanvas.com/user-manual/scripting/script-lifecycle/) · Script lifecycle · postInitialize | 同一实体的脚本按列表顺序执行，初始化后还有独立阶段，并提供销毁事件。 | 将创建资源与跨对象连接分开。先创建后绑定，模拟对象 B 创建失败，确认 A 没有遗留订阅。 |
| 08 | [Godot](https://docs.godotengine.org/en/stable/tutorials/scripting/resources.html) · Resources · PackedScene | 多次实例化场景可以共用图像、网格等资源。 | 共享资产与可变实例状态分开。两份角色共用网格，单独改色时按需复制对应材质，避免复制整套纹理。 |
| 09 | [Bevy](https://docs.rs/bevy/latest/bevy/app/struct.App.html) · App · add_systems | 系统可以挂到 Startup 或 Update 等调度阶段。 | 只在主动启用的世界中提供阶段挂点。独立模块接受直接调用，不能要求原生项目先启动另一个 App。 |
| 10 | [Unity](https://docs.unity3d.com/6000.0/Documentation/Manual/PrefabInstanceOverrides.html) · Prefab instance overrides | 实例可以保留与原始资产的联系，同时覆盖部分属性和组件。 | Studio 先保存原件引用与显式差异。上游更新后保留用户改过的字段，字段消失时报告失效覆盖，不回写源模型。 |

## 模块交付、依赖与重载

| 编号 | 项目与阅读位置 | 观察到的机制 | AgentScape 可借鉴之处与验证边界 |
| --- | --- | --- | --- |
| 11 | [Vite](https://vite.dev/config/shared-options.html) · resolve.dedupe | 在提升依赖或链接本地包时，可强制指定依赖从工程根解析到同一副本。 | 分别测试本地链接和安装包。核对宿主与扩展拿到同一构造器，不能只看版本号。这个选项也不能替代 Studio 自身的解析。 |
| 12 | [Rollup](https://rollupjs.org/configuration-options/) · Configuration · external | 外部依赖可以按导入名或解析后的标识判断。 | 构建时将 three 及支持的子路径留给宿主。检查最终依赖图，防止根路径正确但子入口又捆入另一份实现。 |
| 13 | [esbuild](https://esbuild.github.io/api/#external) · API · Build / entryPoints | 构建接口将入口、打包选项和输出目录分开，可从显式入口产生独立产物。 | 复杂依赖保留本地预打包路径，保留源目录。用带第三方依赖的入口验收产物，另查 CSS 和资源 URL，不能从 JS 打包成功推断整站可用。 |
| 14 | [SystemJS](https://github.com/systemjs/systemjs) · Import maps / registry deletion | 导入映射可解析裸包名，跟踪和删除注册记录可支持重载。其注册表与浏览器原生 ESM 加载器有互通限制。 | 先复用 Studio 链接器实现有限映射。用两个项目加载同名不同版本，验证不串版本，避免再装一套全局加载器。 |
| 15 | [single-spa](https://single-spa.js.org/docs/building-applications/) · Building applications · lifecycle | 初始化、挂载、卸载界面和卸载应用分开，卸载应用阶段可选。 | 分离模块代码缓存与场景实例。重复打开同一预览时允许复用字节，每次必须新建实例并解绑旧画布。 |

## 空间、物理与智能体

| 编号 | 项目与阅读位置 | 观察到的机制 | AgentScape 可借鉴之处与验证边界 |
| --- | --- | --- | --- |
| 16 | [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) · Local space / refit | 直接查询需要转换到几何局部空间。顶点位置变化后可以更新包围层次，其他结构变化可能要重建。 | 查询入口标清坐标系。分别测父节点变换、顶点移动与拓扑替换，不能一律复用旧索引。 |
| 17 | [Rapier](https://rapier.rs/docs/user_guides/javascript/scene_queries/) · Scene queries · query filter | 射线与形状投射可限制距离、过滤碰撞体。 | 提供过滤条件和排除自身选项。视线检测用射线，有体积的移动检测用形状。用窄门验证两种结果可以合理不同。 |
| 18 | [recast-navigation-js](https://github.com/isaac-mason/recast-navigation-js) · Building a NavMesh in a Web Worker | 示例由应用创建 Worker，利用导航网格导入导出在两端传递结果。 | 先明确网格快照与版本，再决定是否启用后台构建。构建中修改地面，旧版本结果必须丢弃。 |
| 19 | [Yuka](https://github.com/Mugen87/yuka) · Feature list · Perception / Steering | 将感知与短期记忆、路径搜索、转向、目标驱动行为分成不同能力。 | 给模型开放可见对象、可达路径与速度意图。用“看得到但不可达”的展品测试，避免把感知直接当作行动许可。 |
| 20 | [cannon-es](https://raw.githubusercontent.com/pmndrs/cannon-es/master/src/world/World.ts) · World.ts · fixedStep / step | 便捷入口计算经过时间，步进接口有累计时间和单次最大子步数。 | 接入已有模拟时钟时只传一个权威时间源。切后台再返回应限制追赶量，并记录积压处理方式，不能由物理和宿主各补一次。 |

## 粒子、拖尾与渲染扩展

| 编号 | 项目与阅读位置 | 观察到的机制 | AgentScape 可借鉴之处与验证边界 |
| --- | --- | --- | --- |
| 21 | [three.quarks](https://github.com/Alchemist0823/three.quarks) · BatchedRenderer · addSystem | 示例把粒子系统注册到批量渲染器，宿主传入时间差更新。WebGPU 提供独立入口。 | 先让多个发射器共享批次，再测切换材质带来的绘制成本。普通导入不应创建 GPU 设备，后端选择由宿主决定。 |
| 22 | [postprocessing](https://github.com/pmndrs/postprocessing) · EffectPass | Composer 调度多个处理阶段，EffectPass 可以合并屏幕效果，并保留各自的混合方式。 | 提供能插进现有处理链的效果。验收前后检查清屏、色调映射和最终输出次数，不能在链末偷偷再绘制全场。 |
| 23 | [three-meshline](https://github.com/spite/THREE.MeshLine) · MeshLine · setPoints / advance | 点数不变时可复用缓冲，推进轨迹时丢弃最早的点。 | 把历史采样与宽度、材质分开。固定容量下记录缓冲身份，再以不同帧率测试寿命。固定点数本身不等于固定时长。 |
| 24 | [three-gpu-pathtracer](https://github.com/gkjohnson/three-gpu-pathtracer) · Basic Renderer · renderSample | 示例接收现有渲染器、设置场景与相机，随后逐次执行采样。 | 将渐进预览设成显式动作，设置采样预算。相机改变时旧积累应失效，退出预览时恢复宿主输出。 |
| 25 | [three-custom-shader-material](https://github.com/FarazzShaikh/THREE-CustomShaderMaterial) · Shader outputs · csm_Position | 分别提供继续参与投影的顶点位置和直接对应裁剪空间的位置输出。 | 材质扩展文档要写清插入阶段与坐标系。用透视相机和已变换父节点验证没有二次投影。 |

## 动画、相机与角色

| 编号 | 项目与阅读位置 | 观察到的机制 | AgentScape 可借鉴之处与验证边界 |
| --- | --- | --- | --- |
| 26 | [Tween.js](https://github.com/tweenjs/tween.js) · Group / update | 单个补间可手动传时间更新，多组补间可以交给独立 Group。 | 每场景单独分组，时间戳与秒级时间差显式换算。暂停左画布，右画布仍正常播放。 |
| 27 | [GSAP](https://gsap.com/docs/v3/GSAP/gsap.context()/) · gsap.context · revert | 上下文收集其范围内创建的动画和滚动触发器，可以整体撤回或停止。 | 编辑器预览分别提供停止与还原。预览期间出现新人工编辑时检查版本，避免旧快照覆盖人工结果。 |
| 28 | [Theatre.js](https://www.theatrejs.com/docs/latest/manual/objects) · Sheet Object · onValuesChange | 同名对象可复用，属性有类型与初值，订阅值变化可拿到取消订阅函数。 | 时间轴仅绑定声明过的属性，身份加工程和实例范围。切换工程后旧轨道不能继续写同名对象。 |
| 29 | [camera-controls](https://github.com/yomotsu/camera-controls) · update / rest / sleep | 更新返回是否发生变化。阻尼下降到阈值和完全停止是两个事件。 | 界面恢复交互与停止绘制可选不同条件。拖动结束后既要显示最后一帧，也要避免阻尼造成永久刷新。 |
| 30 | [three-vrm](https://github.com/pixiv/three-vrm) · VRMLoaderPlugin | 在已有 GLTFLoader 注册解析插件，结果通过加载结果的 userData 取得。 | 特殊角色格式优先采用可选加载插件。用同一加载器依次读普通 GLB 与角色，确认普通资产路径不依赖角色组件。 |

## 资产处理与瓦片流送

| 编号 | 项目与阅读位置 | 观察到的机制 | AgentScape 可借鉴之处与验证边界 |
| --- | --- | --- | --- |
| 31 | [glTF-Transform](https://github.com/donmccurdy/glTF-Transform) · WebIO / NodeIO · transform | 读写端与文档处理分开，裁剪、去重、重采样和压缩可组合。 | 资产优化生成衍生文件并保存步骤。以动画、节点身份和材质引用回归，文件变小不能单独算成功。 |
| 32 | [meshoptimizer](https://github.com/zeux/meshoptimizer) · Vertex cache / vertex fetch | 索引顺序与顶点读取布局分步优化，顶点复用收益与硬件有关。 | 离线处理记录重映射。若交互标记依赖三角面序号，必须验证命中仍落在原部件，另测设备耗时。 |
| 33 | [Draco](https://github.com/google/draco) · Versioned decoders | 项目建议使用带版本的解码器地址，减少缓存与分发时间差引起的不一致。 | 将解码器脚本和 WASM 一同锁定。断网重开既测资产也测解码依赖，缺件时定位具体版本。 |
| 34 | [KTX-Software](https://github.com/KhronosGroup/KTX-Software) · Basis Universal · ETC1S / UASTC | KTX2 可封装不同压缩表示，按设备支持转码，部分格式还能附加通用压缩。 | 分开记录传输大小、转码等待和显存占用。两台设备可以选不同目标格式，仍要验证颜色和透明度。 |
| 35 | [3D-Tiles-Renderer](https://github.com/NASA-AMMOS/3DTilesRendererJS/blob/master/USAGE.md) · USAGE · setCamera / setResolutionFromRenderer | 显式提供相机、渲染分辨率，并在宿主循环更新瓦片。 | 分区细节选择读取实际视口。分屏、缩放和高像素比测试要检查请求量，模块不得反向修改 renderer 尺寸。 |

## 大场景与跨宿主更新

| 编号 | 项目与阅读位置 | 观察到的机制 | AgentScape 可借鉴之处与验证边界 |
| --- | --- | --- | --- |
| 36 | [Potree](https://github.com/potree/potree) · Convert Point Clouds | 先用转换工具把 LAS 等输入生成可供查看器读取的目录，再指定生成数据路径。 | 大点云预处理独立于打开场景。复制工程时检查整个依赖目录，缺一块也能指出相对路径。 |
| 37 | [Spark](https://github.com/sparkjsdev/spark) · SparkRenderer / SplatMesh | 示例将负责绘制的对象和承载高斯数据的对象分别加入 Three.js 场景。 | 将数据实例与每个视图的绘制服务分开。删除单个对象不能让其余对象失去绘制服务，须另验排序和透明遮挡。 |
| 38 | [iTowns](https://github.com/iTowns/itowns) · README · data protocols | WMS、WMTS、MVT、3D Tiles 等可用于底图、高程、矢量和三维显示，另提供样式能力。 | 将数据源、坐标转换和样式分开。先用同一地标检查底图与高程对齐，暂缓把整套地理协议写入核心。 |
| 39 | [deck.gl](https://deck.gl/docs/developer-guide/custom-layers/layer-lifecycle) · Layer lifecycle · changeFlags / finalizeState | 通过图层 ID 匹配前后状态，变化标记辅助判断更新，旧图层失配时释放状态。 | 以稳定实例 ID 复用资源，用变化类别选择更新范围。改颜色不重建几何，移除后相同 ID 的新对象不得拿到旧句柄。 |
| 40 | [PixiJS](https://pixijs.com/8.x/guides/components/ticker) · Ticker · priority | 监听器可设置优先级，较高数值先运行。 | 与 TresJS 的数值顺序有差异。适配层暴露“目标更新后”等语义，不把同一数字直接传给不同宿主。 |

## 音频、参数界面与诊断

| 编号 | 项目与阅读位置 | 观察到的机制 | AgentScape 可借鉴之处与验证边界 |
| --- | --- | --- | --- |
| 41 | [Howler](https://github.com/goldfire/howler.js) · Sound ID · play / stop | 同一声音组的每次播放返回标识，可控制单次播放或整组。 | 分开音频资源与发声实例。两个对象同时播放同一段音频，关闭一方只停止对应实例。 |
| 42 | [Tone.js](https://github.com/Tonejs/Tone.js) · AudioContext time | 触发接口可指定未来音频时间，调度依赖音频上下文的时间轴。 | 节奏事件交给音频时钟，逻辑暂停时明确哪些声音仍继续。人为卡住一帧，检查恢复时是否重复触发。 |
| 43 | [Tweakpane](https://tweakpane.github.io/docs/blades/) · Blades · addBlade | 可以创建不直接绑定业务对象的滑块与列表等控件。 | 将编辑草稿和提交分离。拖动期间可预览，提交失败恢复最近一次确认值，不允许控件绕开命令直接改世界。 |
| 44 | [Leva](https://github.com/pmndrs/leva) · useControls | 示例用包含字符串和数字初值的对象声明一组控件，并读取返回值。 | 模型只声明参数即可获得基础面板。初值不能表达单位、范围和权限，这些要显式补充，React 依赖留在可选适配器。 |
| 45 | [Spector.js](https://github.com/BabylonJS/Spector.js) · captureCanvas / onCapture | 可指定画布捕获并处理 JSON 结果，文档也演示离屏画布。 | 诊断命令明确目标画布和帧。比较开启模块前后绘制调用，默认关闭捕获，避免把诊断成本混进基线。 |

## 状态、协作、AI 工具与验证

| 编号 | 项目与阅读位置 | 观察到的机制 | AgentScape 可借鉴之处与验证边界 |
| --- | --- | --- | --- |
| 46 | [XState](https://github.com/statelyai/xstate) · createMachine / createActor | 状态机描述和启动的执行实例分开，可通过订阅观察实例状态。 | 复用项目已有状态机入口，给 AI 查询快照与可执行动作。用同一描述创建两台设备，启动一台不改变另一台。 |
| 47 | [Yjs](https://raw.githubusercontent.com/yjs/yjs/main/src/utils/UndoManager.js) · UndoManager.js · trackedOrigins | 按事务来源筛选进入历史的修改，另有合并编辑的时间窗口。 | 区分作者、AI、远端同步和回放。测试多人交错编辑时本地撤销范围，不能把时间接近当成同一意图。 |
| 48 | [Excalidraw](https://docs.excalidraw.com/docs/@excalidraw/excalidraw/api/props/excalidraw-api) · updateScene · captureUpdate | 可选择立即记入撤销或延后合并，后者适用于多步异步操作。 | AI 连续预览和最终提交分别处理。十次拖动形成一次可撤销编辑，取消不得产生空历史。延后记录本身不提供失败回滚。 |
| 49 | [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) · TypeScript SDK · registerTool | 工具注册带输入模式，服务端还区分资源和提示模板。 | 将模块手册与只读描述作为资源，将有副作用操作作为受校验工具。参数合法后仍要核对目标会话和动作结果。 |
| 50 | [Playwright](https://playwright.dev/docs/trace-viewer) · Trace Viewer · Actions | 追踪可保存截图和页面快照，按操作查看定位器、耗时和前后页面。 | 把页面行为、场景对象快照和帧证据按操作关联。Canvas 元素存在不能证明目标画面正确，要另存固定视角图像和对象状态。 |
