# Rendering

正式渲染能力：createRenderer、后处理、Gaussian Splat 加载、资源释放与 RendererProbe。
保持平铺文件。RendererProbe 服务正式运行诊断；实验 WebGPU probes 已归 apps/observatory/probes/rendering。
World 的 RenderingSystem 负责 World 展示适配，并由 application/createSession.js 装配到 WorldRuntime。modules/rendering 不依赖 World；Generated World 坐标转换由 World 的 RenderingSystem 应用。

任务见 tasks.jsonl。验证：npm run test -- tests/rendering tests/observatory。


## 高保真渲染原则

追求电影级视觉表现、Three.js 自由编程、WebGPU 原生计算与 AI 原生世界交互。优先剔除不可见计算、复用 GPU 资源、按需流式传输；不以隐藏的分辨率或资产采样上限代替性能优化。原生独立代码世界仍保留自己的渲染器控制权。

### Gaussian Splatting

托管世界的 SPZ 默认保留原始点数及 SH 0–3，不再采用固定 50 万点抽样。根据真实 WebGPU device limits 检查最大单存储缓冲区（当前 GSMesh covariance 为每点 32 字节）和 radix workgroup 上限；超出设备能力时明确报错，不暗中降质。该检查不是显存余量或帧率保证。

通过 Spark 的 SPZ 字段回调直接填充最终 position/color/covariance/SH 数组。复用 covariance 的空间进行 scale/quaternion 转换，避免上游每点额外 28 字节临时数组。显式 maxSplats 预览仍支持确定性选点，但不构造未选中的解码数组。下载及解码边界支持 AbortSignal，切换世界取消过期任务。

当前 GSMesh 的顶点位移由 shader 执行，基础 quad 的包围球不是云的包围球，因此关闭该对象错误的 Three.js frustum culling；真正的空间分块、保守可见性与 GPU compaction 是下一阶段任务。当前仍使用同一全局透明排序，未实现分块 GS LOD。

真实 WebGPU 回归入口：启动 Vite 后打开 /dev/experiments/world/gaussian-fidelity-baseline.html，执行页面中的测试或控制台 runGaussianFidelityBaseline()。它生成超过旧上限的确定性 SPZ，验证数据逐项一致、非原点画面实际绘制及相机移动后的显示；用小型合成数据验证功能，不代表复杂生成世界性能。

### GPU Driven Rendering（静态实例）

Mistwood 持久树木采用生产级 GPU 视锥剔除与压缩间接绘制。输入实例的完整矩阵、颜色和保守 AABB 只上传一次；GPU compute 原子压缩可见实例到 storage instanced attributes，GPU 直接写入 indexed/non-indexed indirect draw 参数。所有发生视锥变化的批次合并提交，静止相机复用结果。热路径没有 GPU → CPU 回读。

只优化显式 opt-in 的静态、不透明、非投影阴影批次；使用同一原始材质，临时代理仅在绘制期间存在。WebGL、透明、阴影投射、数据已变更、特殊材质/自定义几何及 XR 等保留原生路径。不会改变世界实体、存档、物理或静帧导出。同步 compute 失败恢复原生实例并记录诊断。显式安全遮挡物可与 Meshlet 共享 Hi-Z；动态实例、跨批次合并和 GS 分块仍是后续目标。

复现：Vite 启动后打开 /dev/experiments/world/gpu-static-instances-baseline.html 并运行测试。对照原生路径的真实像素、GPU 读回的矩阵和颜色集合以及 GPU 队列完成耗时。读回仅用于验收，不在生产热路径。


### Meshlet Rendering 与 Hi-Z（第一版）

静态索引几何按原索引顺序切分为至多 64 个唯一顶点、124 个三角面的几何簇。GPU 逐簇计算保守 AABB 视锥可见性，并写入 Three r187 的多偏移 indexed indirect draw 参数。原顶点、索引顺序、材质、变换和世界数据不变。透明、alpha-test、位移、蒙皮、阴影投射、动态属性及不支持的后端保留原生绘制。

环境可显式提供 gpuMeshletMeshes 与 gpuOccluders；大型生成世界的基础索引网格（至少 20,000 三角面）可通过 rendering.gpuMeshlets=true 启用。Hi-Z 只接受显式指定的安全不透明遮挡物，使用当前帧全分辨率单采样深度，逐级 max reduction（奇数边界和缺失样本视为远平面），扩大候选投影矩形、近裁剪穿越和不完整覆盖均保守保留。仅在托管全分辨率单采样后处理链路启用遮挡剔除；原生 MSAA、XR、反向/对数深度和异常路径保留原生或仅视锥方案。当前每世界几何簇额外 CPU/GPU 名义资源预算为 64 MiB，单网格最多 8192 簇；超限不降质，回退原生。金字塔另按设备 buffer/texture limits 检查。

复现：打开 /dev/experiments/world/gpu-meshlets-baseline.html。RTX 4060 / NVIDIA Lovelace WebGPU，1920×1080（另含 1919×1079 奇数尺寸），8928 个原始三角面、152 个几何簇，7 组原生与优化画面逐像素对照均为零差异，未捕获 GPU 错误为零。完全遮挡场景 GPU 间接命令保留 3022 三角面（含跨区保守簇）；遮挡物移走/隐藏时恢复 5982 三角面，屏幕外区域仍剔除。8 次交替 GPU 队列完成耗时中位数：原生 12.5 ms，Meshlet+Hi-Z 13.0 ms。小规模测试不构成性能提升证明，因此生成世界默认不自动启用此新路径。

第一版不是完整 Nanite 或原生 mesh shader；多偏移路径仍由 Three 发出逐簇间接命令。以下为后续深化。


### Meshlet Rendering 与 Hi-Z（第二版：稳定索引压缩与统一可见性）

新增 GPU 稳定分块前缀扫描：每 64 簇先计算块内偏移，再扫描块总量，最后由每簇一个工作组并行复制可见索引。保持原三角面、绕序和顶点顺序，单个 Mesh 可压缩到一条 indexed indirect draw，热路径无 GPU→CPU 回读。Three r187 的 INDEX|STORAGE 缓冲区初始化桥集中于 GpuMeshletIndexCompaction；明确检查版本、设备用法、工作组、存储绑定数及预算。自动策略仅针对已 opt-in 的至少 512 簇的批次尝试压缩（经验阈值，并非设备通用最佳值）；小批次保留多偏移路径。环境可用 gpuMeshletCompaction=true/false 显式控制。桥接不可用时保留多偏移，计算失败时保留原始绘制，几何预算不足不降质。

Hi-Z 只在相机矩阵、遮挡物对象及几何引用、属性版本、变换、材质面向、分辨率等深度输入逐项一致时复用；否则重建。共享同一深度结果与静态实例的矩阵/颜色压缩；材料深度测试、阴影或设备不适用时不使用遮挡剔除。未变化的视锥和深度版本可复用间接结果。仍只在已知全分辨率单采样的托管后处理路径使用 Hi-Z。

流式瓦片显式配置 visualTileset 或 visualChunks 的 gpuMeshletBytes（默认 0）后启用。仅首绘完成、正式发布且可写颜色/深度的瓦片可接入；每个无原始首绘任务的帧最多准入一个，新增名义 CPU/GPU 资源同时受逐帧上传上限和独立几何簇预算约束。与基础网格共用最多 64 MiB 名义额外预算；原始流式驻留预算不被挤占。原始几何首绘优先、LOD 切面发布条件不变，淘汰瓦片先释放优化资源再释放原始网格。未指定安全遮挡物时只用视锥剔除，不能从生成几何推测遮挡物。

可选 maxVisualBytes 为流式几何与 Meshlet 的组合名义资源上限（默认 maxResidentBytes + gpuMeshletBytes），先保留原始几何预算，剩余额度用于 Meshlet。平铺和层级 LOD 共用固定首绘预算，GPU 生命周期由 Three.js 管理。当前性能方案与历史证据统一见 [Studio 性能架构与验收](../../docs/verification/studio-startup-performance.md)。

RTX 4060 / WebGPU / 1920×1080 真实对照（另含奇数分辨率）：8928 三角面 + 384 彩色静态实例、293376 三角面 + 4773 簇两个夹具，各 8 组画面最大像素差异为 0，压缩索引逐项完全匹配 CPU 参考，实例矩阵/颜色逐项匹配。大夹具完全遮挡时 79635 三角面，4773 条潜在间接命令变为 1 条。各 12 次交替队列完成耗时（含 CPU 提交与同步）中位数：静止原生 5.8 ms、多偏移 7.8 ms、单命令 6.4 ms；移动原生 4.0 ms、多偏移 6.2 ms、单命令 5.2 ms。本夹具单命令优于上一版，但仍未优于原生；保持环境 opt-in，不将该数据推广为普遍加速。

流式实际 HTTP 21 GLB / 135808 三角面、16 MiB 额外预算，正常与故障两次测试共 8 组画面最大像素差异为 0；正常发布后 16 瓦片、2160 簇、约 6.36 MiB 额外名义资源，默认按单瓦片簇数选择多偏移。单叶 HTTP 503 保留父级，13 瓦片完整覆盖，重试仅 1 个请求恢复至 16；原始首绘每帧最多 2、关闭后原始和优化预算归零。两类测试均无 GPU 验证错误。复现：gpu-meshlets-baseline.html 中 runGpuMeshletsBaseline({width:1920,height:1080,segments:256,rings:192,samples:12}) 或 withInstances:true；tileset-forest-baseline.html 中 runTilesetBaseline({samples:1,gpuMeshletBytes:16*1024*1024,faultInjection:true})。

尚未实现真正的 mesh shader、跨 Mesh 合并、法线锥剔除、百万级及千万级实测、时间域渲染。当前额外预算为名义 CPU/GPU 数据量，不是驱动显存实测；小型瓦片的多间接提交仍可进一步优化。

### 自由代码世界的渲染服务与空间预览

createProject(context) 现在可选使用 context.rendering，复用正式的 renderer factory、WebGpuPostFxPipeline、GpuMeshlets 和 Gaussian 加载器。由项目自己决定绘制方式、特效、材质和分辨率；未调用这些服务的工程不受影响。服务工厂所创建对象由会话在关闭或初始化失败时释放，项目仍负责自己创建的资源。独立截图视角仍走原有直接渲染路径。Meshlet 与后处理组合时不要在未经验证的自定义链路打开 Hi-Z。

层级瓦片选择仅在精确相机/投影/视锥/已发布切面变化时重新计算；每帧流送及提交检查仍执行，新增 selection.selections/reused 诊断。不改变完整 REPLACE cut 与误差阈值。

GS 显式 spatialLod={focus:[x,y,z],cellSize:4,nearDistance:12,farStride:4} 在 SPZ 源坐标系以空间格划分近远点，近格保留全部，远格确定性选点，SH 与原始行绑定，仍由一个 GSMesh 统一透明排序。它是固定焦点的可选预览，不是摄像机实时 LOD、GPU 分块流送或质量保持的高斯合并。默认完整质量路径不变。预览全量 CPU 解码名义上限 256 MiB（选中数组与 GPU 资源另计），选点后再检验 GPU 单绑定/dispatch 上限，超限明确报错。

### 动态 Gaussian 驻留预览与百万面 Meshlet 验证

显式设置 spatialLod={dynamic:true,focus:[0,0,0],cellSize:4,nearDistance:12,farStride:4,maxResidentSplats:75000,updateDistance:2} 启用相机驱动动态驻留。完整 SPZ 仍先解码到 CPU；一次构建空间格索引，视点移动超过阈值才重新选择格，近格保留全部、远格确定性选点、源行顺序和 SH 保留。固定 GPU 槽位中重新打包并标记实际存储属性更新，未使用槽透明填充，始终一个全局 GSMesh 排序；初始超限明确拒绝，后续超限保留旧切面并报告 budget-limited，诊断区分实际 focus 和 requestedFocus。托管世界在现有帧入口更新，自由工程可主动调用 loaded.update(camera)。默认完整质量路径不变。

GSMesh 0.0.3 无公开动态存储接口，GaussianMeshStorage 将 Three r187 兼容访问集中于一处，仅识别本视觉对象的输入数组和排序计算绑定；释放 ComputeNode 及其 Storage Buffer。动态预览不支持其他未经验证的后端；不是 HTTP 按块下载，也不保证采样与原始全量画质等价。固定槽位内未激活点仍参与排序，CPU 名义解码上限 256 MiB，索引、选中数组及 GPU 额外占用另计。

RTX 4060 / Chrome 158 / WebGPU 实测：4,096 SH0 点和 100,000 SH3 点各六组视角，动态切面与相同固定选点画面逐像素相同；100,000 点夹具实际活跃 62,502 点、固定容量 75,000 点，Storage Buffer 9,304,848 字节对比全量 12,406,456 字节，减少约 25%，重复移动无增长，释放后相关统计归零，未捕获 GPU 错误 0。统计是 Three 管理的 Storage Buffer 字节，不是驱动总显存。复现：Windows PowerShell 设置 AGENTSCAPE_GPU_BROWSER=chrome、AGENTSCAPE_GS_COUNT=100000、AGENTSCAPE_GS_SH=3，执行 node dev/experiments/world/gaussian-dynamic-check.mjs。

Meshlet compacted proxy 不再克隆注定被 compaction output 替换的源索引；名义额外预算只计算保留的独立属性、索引、簇、间接命令与压缩资源。RTX 4060 960×540 八块静态网格共 1,048,576 三角面、16,976 簇，全部 8 批压缩，8 条间接命令，64,916,864 字节额外名义预算（不提高既有 64 MiB 上限）。三组相机画面最大差异 0，可见面 301,500–304,346；8 次交替队列完成耗时中位数原生 2.0 ms、优化 1.6 ms。合成夹具，非 FPS 或普遍加速保证。复现同一脚本加 --p1，也运行自由 CodeProject 实际 WebGPU/GTAO/Bloom/SMAA 测试。

### HTTP Gaussian pages（显式启用）

构建：node dev/build-gaussian-pages.mjs input.spz new-output-directory 8 4 。生成 agentscape.gaussian-pages v1 manifest.json 和每个占用空间格独立 coarse/fine SPZ，含 AABB、点数、压缩字节数、SHA-256、SH 阶数。两遍离线读取源文件，写入新目录，不覆盖既有输出；默认输入上限 200 万点、单格 262144 点、16384 格，原有 SPZ LOD 树暂拒绝。Spark 重编码可能重新量化属性；不能保证任意输入的 fine 文件与原文件逐位相同。测试夹具验证 SH3 与中心数据保留。

运行：loadGaussianSplatVisual({source:{format:'gaussian-pages',url:'https://host/pages/manifest.json',maxResidentSplats:75000,nearDistance:12,updateDistance:2,hysteresis:2,maxDecodedBytes:134217728,maxEncodedBytes:33554432},renderer})。也可把该 source 传给 loadGeneratedWorld 的 visual 或自由代码 rendering.loadGaussian。托管世界每帧更新；自由代码调用 loaded.update(camera)。状态包含实际切面、requestedFocus、预留字节和下载/解码计数，可用 retryFailed() 显式重试失败块。

初始仅获取所有粗级覆盖，之后依据相机局部位置、近距阈值、滞后和固定点容量升级最近的格；先降级以释放预算，待新细级数据校验/解码后才发布。复用 VisualChunkStream 与 VisualChunkPipeline 的取消、并发和资源账本。全部页面独立校验长度/哈希、点数/SH 阶数及中心范围；manifest 可选 source.sha256。始终单一固定容量 GSMesh，全局透明排序；没有完整源文件预解码。缺失细级保持 coarse，初始 coarse 失败时原有环境回退。此 v1 是二级空间格而非层级树；所有 coarse 仍需常驻 CPU，固定 GPU 槽位仍参与排序，且未实现 HTTP 持久缓存、GPU 增量上传、跨块高斯合并或光学误差控制。默认 SPZ 全量路径不变。

复现：node dev/experiments/world/gaussian-pages-check.mjs（Windows 安装 Chrome）。RTX 4060，两个空间块、8192 全量细级点，初始2048粗级点/14025 SPZ 字节；四次视点跨区，5120有效点、固定6144容量、516520字节 Storage Buffer，四组对同切面参考像素差0。注入一次 HTTP 503，保持粗级可见并显式重试成功。关闭后 stream 解码预留、pipeline 编码预留及 Storage Buffer 统计均为0。不是全量画质等价或真实摄影场景规模测试。

### 动态 Meshlet 优化准入

GpuMeshlets.updateResidency(camera,candidates,{maxBatches:8,maxAdmissions:2}) 是可选 API：根据原生安全静态候选、世界变换、视锥、距离排序，每次最多指定次数准入，离开选中集合的批次释放；同一几何/预算失败不反复构建。未准入的原对象走正常 Three 绘制。既有静态批次 API 不变，使用 residency 的实例由调用者控制所有候选。构建簇仍发生在 CPU，按批次数不是毫秒限流；尚未跨 Mesh 合并，不保证切换帧时延。

复现：设置 AGENTSCAPE_GPU_BROWSER=chrome，node dev/experiments/world/gaussian-dynamic-check.mjs --ten-million。RTX4060，80个独立网格、10,485,760场景三角面，分10区，四个相机位置各8个可见候选，全部8批压缩，64,916,864字节名义额外预算（64MiB上限不变），32次准入/24次淘汰，四个稳态与首帧暖机覆盖对比零像素差，GPU 错误0。稳定驻留后 960×540 交替队列完成中位数1.9/1.5ms；非千万面同时可见或帧率保证。

### 可选时间域抗锯齿

WebGpuPostFxPipeline options.antialias='taa' 使用 Three r187 原生 TRAA，单采样 MRT 写入颜色/速度（启用 GTAO 时还有法线）与深度，按运动矢量重投影、深度拒绝和邻域方差裁剪融合历史；默认 SMAA 不变。内部相机负责抖动，不改变作者相机。显式 resetTemporalHistory()、相机切换、投影/分辨率变化、较大位移/旋转和环境变更重置历史。独立静态截图使用 SMAA，避免污染历史；不支持分屏 viewOffset、XR、反向深度或非透视相机。托管场景 opt-in TAA 暂绕开非 jitter-aware GPU Meshlet/Hi-Z/静态实例优化，保持原生绘制；自由项目自行选择组合。任意自定义顶点变形/透明 GS 等可能没有正确速度矢量，不宣称无拖影。

复现 Windows PowerShell: 设置 AGENTSCAPE_GPU_BROWSER=chrome，运行 node dev/experiments/world/gaussian-dynamic-check.mjs --temporal。RTX4060，640×360 合成场景 GTAO+Bloom+TAA；32 帧静态积累、12 帧相机/物体运动、大幅相机切换、800×450 resize、显式清空均验证。静态第16/32帧 MAE 约0.056（8bit通道），无稳定资源增长，释放16个后处理渲染目标归零；未捕获 GPU 错误0。此为正确性和生命周期验收，尚非复杂真实场景画质/拖影对照或长时间运行证明。

### 可选跨 Mesh 静态合批

rendering.createStaticMerge(scene,meshes,{maxExtraBytes:33554432,maxBatchMeshes:128}) 或 StaticMeshMerge 构造显式合批；调用 merge.render(camera,draw) 包裹同步绘制。仅同一 MeshBasicMaterial、兼容顶点布局、独立普通叶网格、无阴影/特殊渲染顺序/自定义顶点变形/对象空间环境贴图等可进入。源几何在场景局部坐标变换后创建独立代理，只在绘制期间隐藏源并挂载代理，finally 恢复。原对象、语义、物理和编辑不变，材质不归合批器所有。检测源变换、几何版本、材质、可见性或层级变化时整批回退原生；重新合批由作者决定。回调应是同步绘制，不在其中编辑源对象；不承诺同深度重叠、任意材质、阴影或自定义着色器的等价性。额外预算为保留代理数组的名义 CPU/GPU 字节（临时构建数组另计）；默认不启用。当前未与 Meshlet 合并为单一 GPU 调度系统。

真实 RTX4060 960×540，200个独立网格，两个静态代理；三个视角 drawCalls 201→3（含屏幕呈现），原生与合批像素差0；修改一个源变换后受影响批回退，drawCalls 102，像素差0；源对象与几何身份保留，释放两个代理几何，GPU 错误0。复现：设置 AGENTSCAPE_GPU_BROWSER=chrome，node dev/experiments/world/gaussian-dynamic-check.mjs --static-merge。此为合成场景绘制调用数，不是98.5% FPS提升。

同一 Renderer 反复构建后处理图测试发现 r187 的强引用 RenderObject/MRT 上下文未随 Pass 释放，首次重建出现 656 字节 uniform buffer 增量。新增 OwnedMrtContext 窄兼容桥，仅移除 graph 独有 MRT 标识对应的 RenderObject/RenderContext，不释放作者材质、几何或其他 MRT/直接绘制。RTX4060 实测 20 次构建/释放、160 帧含相机切换和 resize：每次释放后 Render Target 0，纹理1/1024字节（渲染器公共资源），programs 0，Three 管理总资源 76336 字节首末及全部周期一致；未捕获 GPU 错误0。复现 node dev/experiments/world/gaussian-dynamic-check.mjs --temporal-lifecycle（AGENTSCAPE_GPU_BROWSER=chrome）。这是重复生命周期测试，不是 8 小时运行。

### SSGI 屏幕空间全局光照（可选）

options.gi=true 或 gi:{intensity:2,radius:4,sliceCount:2,stepCount:8,thickness:.5,resolutionScale:1} 启用 Three r187 原生 SSGI。未显式指定 AA 时选 TAA；显式 SMAA/FXAA/none 时保留原路径并诊断 requires-taa；要求透视相机及 rg11b10ufloat-renderable feature。MRT 额外输出法线、albedo 与 velocity，间接漫反射乘以接收表面 diffuseColor，启用 AO 时以 SSGI AO 代替 GTAO，不重复遮蔽。Bloom 可处理 GI 合成结果；独立静态截图目前仍走 SMAA/GTAO 回退，不宣称 SSGI 截图等价。离屏光照、多次反弹、动态透明表面及任意自定义 shader 速度不保证正确。

复现 node dev/experiments/world/gaussian-dynamic-check.mjs --ssgi（AGENTSCAPE_GPU_BROWSER=chrome）。RTX4060 640×360 红色发光物体/中性接收面；关闭 AO/Bloom 并比较 GI intensity 0 与 6，48 帧积累后约 1.89 万原中性色像素出现红色间接光照变化（最新 18879 个，平均红绿差增量 69.34/255）。SSGI+Bloom+TAA 合成另行验证；两次释放后 RT 0、uniformBuffers 0、GPU 错误0。不是光照物理精确性或性能提升证明。

### HTTP Gaussian pages v2 层级树

node dev/build-gaussian-hierarchy.mjs input.spz new-output-directory 4 3 4（最小格边长、层数2～5、采样步长2～8）。v2 roots 中每个节点具有唯一 ID、AABB、geometricError、独立 SPZ page 及最多8个子节点，叶节点保留全部源点。解析验证层级深度、节点数、包围盒包含、误差单调性、点数及 SHA-256/字节数/SH 阶数。运行仍使用 source.format='gaussian-pages'，通过 manifest.schemaVersion 自动选择 v1/v2；v2 参数 pixelError（默认4）、maxResidentSplats、maxDecodedBytes、maxEncodedBytes、updateDistance。投影误差以局部空间 AABB 距离与视口/FOV/zoom 估算，适用透视相机；不等同于像素真实辐射误差，也不包含任意非均匀尺度下的光学界。根块常驻，按最大投影几何误差优先细化，预算不足保留父级。完整新切面校验/解码就绪后一次发布，失败保持上一个完整切面，可 retryFailed()。预留根块+旧/新切面，要求 maxDecodedBytes 至少 rootBytes+2*capacity*rowBytes；固定容量全局排序数组另计。普通 SPZ 和 v1 不变。

复现 node dev/experiments/world/gaussian-hierarchy-check.mjs（AGENTSCAPE_GPU_BROWSER=chrome）。真实 RTX4060 + HTTP；8192源点、22页（2根、4中间、16叶），远/中/近 512/2048/8192 活动点，初始仅2页；5次切换同切面对照像素差0，HTTP503保留旧切面并重试，关闭后 decoded/encoded/storage归零。额外完整叶级参考测量前景 RGB MAE/PSNR：根级53.91/255与11.75dB，中间级28.79/255与17.46dB，叶级0差；不同视点/前景范围不可当成等视点质量比较。粗级目前是代表子集，简单抽样造成外观误差，尚未实现协方差/透明度/颜色保真聚合或光学误差阈值控制。

### TAA + Meshlet 实验

prepareTemporalCullCamera 复制作者相机并按实际输出宽高扩大保守裁剪视锥，每侧覆盖整段 Halton 亚像素抖动；角点单测通过。托管世界仅在 options.temporalMeshlets=true 时使用该视锥进行 Meshlet frustum culling，不用 Hi-Z 或实例重排。自由代码可调用 fx.getTemporalCullCamera(camera) 获取保守裁剪相机。默认 TAA 仍用原生路径，避免未验证画面变化。实验 --temporal-meshlets，RTX4060、49152三角面、810 clusters、6批压缩，5组相机位置、GPU错误0。优化与原生 MAE 0.008～0.098/255，原生重复运行基线 0.006～0.031/255，最大通道差103；尚未达到像素等价，不能宣称无损。后续需要验证速度/历史重投影和稳定性。

### 光学聚合实验（离线、显式选择）

node dev/build-gaussian-hierarchy.mjs input.spz new-output-directory 4 3 4 moments 。默认 sample 不变；moments 支持 SH0～SH3 且源点数不超过 250000，超过上限明确拒绝。SH1～SH3 从 SPZ 解码浮点系数按相同 alpha×面积权重聚合，保留源坐标系基底，不随协方差主轴旋转；额外 SH3 浮点缓存最多 45 MB。Spark SPZ 对 SH1 使用 5 bit 桶、SH2/3 使用 4 bit 桶，因此聚合写回存在编码量化，不承诺原始系数逐位无损。粗级按 Morton 空间顺序分组，使用 alpha×平均投影面积近似权重匹配一阶中心、二阶协方差和 DC 颜色；3×3 对称 Jacobi 分解重建 SPZ scale/quaternion，使用光学厚度与平均投影面积估算合并透明度。以组内锚点计算二阶矩避免大坐标抵消；叶级保持原编码流程，测试验证相同叶页 SHA-256 与逐级点数预算。非精确辐射积分，不是方向无关的严格光学误差界；空间分组可能跨越不同表面，远景过度扩张、方向相关遮挡及光学误差控制仍待研究。

复现 AGENTSCAPE_GPU_BROWSER=chrome，node dev/experiments/world/gaussian-hierarchy-check.mjs 和加 --moments 的同一脚本。RTX4060 8192源点、三层22页，根/中/叶512/2048/8192点不变；相同完整叶级前景掩码（根200像素、中667像素）MAE sample 53.91/28.79 → moments 6.89/3.16（8bit RGB），PSNR 11.75/17.46 → 28.58/33.99 dB。包含各自预测前景并集的 MAE 53.91/28.79 → 15.28/4.20，显示仍有额外覆盖；叶级像素零差，5视点同切面对照零差，503恢复、CPU/GPU释放归零。合成场景单次对照，不能推广为所有资产的画质提升，也不表示真实光学阈值控制。

SH3 扩展复现：node dev/experiments/world/gaussian-hierarchy-check.mjs --sh3 及 --sh3 --moments。RTX4060 同一8192源点、22页夹具，以完整叶级固定前景掩码比较，正向根级 MAE 56.665→8.963、PSNR 11.42→27.09 dB；反向根级 53.972→7.943、11.68→27.32 dB；正向中间级 31.291→4.180、16.91→32.72 dB；反向中间级 28.878→4.031、17.34→32.75 dB。粗级点数512/2048不变，叶级8192点零像素差，8次视角切换同切面对照零差，HTTP503故障恢复通过，关闭后 decoded/encoded/storage 归零，GPU错误0。并集掩码仍存在额外覆盖误差，非真实摄影场景的普遍质量保证。SH1～3 单测验证加权系数、SPZ量化和叶级哈希。当前仍采用 Morton 分组，不包含自适应颜色/SH聚类、光学误差阈值或百万点验证。

### 自适应特征聚类与光学准入实验（未提升为推荐算法）

离线构建器支持显式 adaptive 参数；sample 默认与 moments 均保持不变。adaptive 在 Morton 排序后每 8 组局部窗口内，对相邻组进行有界交换（4轮，每组对最多8次交换，每侧最多16候选），按 alpha×面积权重减少空间、RGB、透明度、协方差尺度/形状及SH联合方差。每组点数不变，窗口内加权空间方差不得超过初始值约2%；没有全局N×K矩阵。仍受25万源点与SH0～3约束。参数为启发式，不是辐射积分或光学误差界。

真实 RTX4060 640×360 SH3 8192源点两种合成夹具的固定完整叶级前景 MAE：球形正向根/中级 moments 8.96/4.18，adaptive 10.41/6.40；反向 7.94/4.03 → 10.43/6.88。双层薄面正向 32.11/23.69 → 34.97/27.78，反向 32.65/22.93 → 35.66/26.67。第一版最大方差递归划分更差，已移除。说明特征分组纯度和几何紧凑性不足以保证光学外观，不能将 adaptive 作为更优算法推荐。两种夹具均完成8次HTTP切换、503恢复、同切面零差和资源释放归零；叶级哈希、输出点数、确定性、分配完整性测试通过。

新增离线报告门槛：实验命令 node dev/experiments/world/gaussian-hierarchy-check.mjs --sh3 --layered --moments --report=.tmp/moments.json 与 --adaptive --report=.tmp/adaptive.json（AGENTSCAPE_GPU_BROWSER=chrome），再运行 node dev/gaussian-optical-gate.mjs .tmp/moments.json .tmp/adaptive.json。校验源SHA、叶级SHA集合、树拓扑和点数、相机参数、参考前景像素数、真实后端及释放/重试证据，要求所有测试视角的固定前景MAE及归一化前景并集总绝对误差不退化，并至少一项改善，否则保留 moments。门槛只对这组报告的测试视角负责，不是任意相机的质量证明，不直接改写资产或运行时LOD。下一步研究方向相关投影面积、透射率与遮挡的聚合模型，真实摄影资产与光学误差阈值尚未实现。

### 全局 GS 光学研究

完整论文、项目路线、候选算法、实测准入与自定义资产运行命令见 [Gaussian Splatting 光学保真研究](../../docs/modules/gaussian-research.md)。默认 sample、现有运行时几何切面和叶级数据保持不变。

新增 balanced scalable builder、PLY/splat 转换、opticalProfile、compact GPU residency、预算预取/滞后与实验渐变，详见上述研究文档第7节。默认路径不变。

## Explicit WebGLBackend reversed depth (opt-in candidate)

The GPU comparison probe used standalone Three r187 WebGLRenderer. The production webgl2 mode instead constructs WebGPURenderer with forceWebGL=true. In the installed r187 source common Renderer.js and WebGPURenderer.js support reversedDepthBuffer. WebGLBackend.js's init checks EXT_clip_control, disables the public renderer flag if unavailable, and sets clip control only for supported reverse. WebGPUBackend also knows reversed depth, but is intentionally excluded from this candidate.

Trusted programmatic host options only:

    createRenderer({mode:'webgl2',reversedDepthBuffer:true})
    new RenderingSystem({container,scene,rendererMode:'webgl2',rendererReversedDepth:true})
    createSession(container,{rendererMode:'webgl2',rendererReversedDepth:true})

The existing renderer factory passes the official flag only when explicitly requested. No UI setting or scene serialization changes, no legacy renderer switch, renderer dependency, or new renderer instance. Unspecified option leaves default AUTO/WebGPU/WebGLBackend and legacy behavior unchanged. Invalid modes (including auto, webgpu, webgl-legacy) are rejected for this opt-in rather than opportunistically changing backends. The initialized actual backend must be WebGLBackend. RendererProbe exposes depthBuffer {requested,active,fallback} only on this opt-in; it reads the backend's actual flag after initialization. No extension means standard depth on the same renderer, not an advertised reverse mode.

WebGpuPostFxPipeline.supportsWebGpuPostFx is WebGPU-only, so production WebGLBackend keeps its existing direct path (no hidden SSAO/FXAA/TSL depth effects activated). Existing GPU static instance/meshlet and Hi-Z paths are WebGPU-only and guard reversed or log depth; they are untouched. GPU renderer and all XR paths stay unchanged by default; opt-in is currently for controlled non-XR use only. Native Three shadow paths handle reverse; existing isolated legacy still capture honors the live renderer's actual reversed mode (otherwise errors explicitly if the still context cannot support it). Still clone and original light shadow are preserved. Custom depth shaders, offscreen compositors, XR, different adapters and full dynamic world acceptance are separate gates, not promised supported here.

Software browser acceptance (PC2 Chromium ANGLE SwiftShader Vulkan, r187): default, real requested+supported, and actual backend fallback with EXT_clip_control explicitly suppressed. All three retained WebGPURenderer/WebGLBackend. Reverse sets renderer and perspective camera flags true; fallback flags false and diagnostics explicitly report active=standard. Real 320x240 lit image and shadow change passes: 0.7474% pixels change when shadow disabled in all three; active reverse differs from baseline in one of 76,800 pixels >2 RGB, fallback exactly matches. Center picking distance 5.18992376070933m before and after draw (same object, numeric epsilon), 1920x1440 isolated still nonblank, live shadow object and camera projection preserved. 91 test assertions across renderer factory, RenderingSystem, WebGPU PostFX, static GPU instances and meshlets pass (no physical GPU). No screenshot comparison alone is a simulator/performance claim.

Run the software proof using the existing dependencies and installed Chromium:

    node tests/fixtures/render-adapters/verify-webgl-depth.mjs

Set CHROMIUM_PATH when needed. The optional production stress screenshot-only probe requires the exact frozen files from the Life common export (scene.json SHA 7962f60b… and scene.glb SHA 4786fb75…) under .tmp/life-render-stress, and an approved exclusive idle RTX4060 window:

    node tests/fixtures/render-adapters/verify-webgl-depth-stress.mjs --live .tmp/production-depth-evidence

The fixture uses actual RenderingSystem with explicit webgl2, same near/far and 5 camera poses. No FPS benchmark. It records runtime renderer, capability, actual camera flag, depth bits and screenshots across individual/global/tiled for default, reverse and forced-extension fallback, plus image parity. Hardware-specific results may differ. No production default or user project changed.

**Physical GPU production-path acceptance (PC2, 2026-12-25):** RTX4060/ANGLE D3D11, r187, actual production RenderingSystem/WebGPURenderer WebGLBackend, 1280x720, canvas depth 24 bits and same frozen source near .05/far700, 4900 mesh nodes/72000 source triangles. 45 screenshots (default/reverse/forced-backend-extension fallback × individual/global/tiled × five camera poses). Every mode stayed on WebGLBackend; no renderer switch. Default max batch-vs-own-individual color mismatch (>2 RGB) 16.1401318% (fails predeclared .5% gate). Reverse max .0019063% (all 10 comparisons pass), minimum batch foreground IoU .99999047, and reverse individual silhouette IoU vs default=1.0 at all five poses. Renderer actual flag and perspective camera reversed flag both true only when supported. All 15 forced-extension-fallback PNG byte hashes equal the corresponding default PNGs, validating actual fallback behavior rather than a UI flag. This production baseline differs from earlier standalone WebGLRenderer probe (5.0333%); do not conflate them. Browser and Vite closed; GPU returned from 5%/1047MiB to 4%/1047MiB. No performance ranking or timing-loop tests. Receipt: tests/fixtures/render-adapters/webgl-depth-stress-20261225.json; raw PNGs and original result in PC2 temporary as-life-prod-depth-20261225.
