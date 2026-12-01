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

RTX 4060 / WebGPU / 1920×1080 真实对照（另含奇数分辨率）：8928 三角面 + 384 彩色静态实例、293376 三角面 + 4773 簇两个夹具，各 8 组画面最大像素差异为 0，压缩索引逐项完全匹配 CPU 参考，实例矩阵/颜色逐项匹配。大夹具完全遮挡时 79635 三角面，4773 条潜在间接命令变为 1 条。各 12 次交替队列完成耗时（含 CPU 提交与同步）中位数：静止原生 5.8 ms、多偏移 7.8 ms、单命令 6.4 ms；移动原生 4.0 ms、多偏移 6.2 ms、单命令 5.2 ms。本夹具单命令优于上一版，但仍未优于原生；保持环境 opt-in，不将该数据推广为普遍加速。

流式实际 HTTP 21 GLB / 135808 三角面、16 MiB 额外预算，正常与故障两次测试共 8 组画面最大像素差异为 0；正常发布后 16 瓦片、2160 簇、约 6.36 MiB 额外名义资源，默认按单瓦片簇数选择多偏移。单叶 HTTP 503 保留父级，13 瓦片完整覆盖，重试仅 1 个请求恢复至 16；原始首绘每帧最多 2、关闭后原始和优化预算归零。两类测试均无 GPU 验证错误。复现：gpu-meshlets-baseline.html 中 runGpuMeshletsBaseline({width:1920,height:1080,segments:256,rings:192,samples:12}) 或 withInstances:true；tileset-forest-baseline.html 中 runTilesetBaseline({samples:1,gpuMeshletBytes:16*1024*1024,faultInjection:true})。

尚未实现真正的 mesh shader、跨 Mesh 合并、法线锥剔除、百万级及千万级实测、时间域渲染。当前额外预算为名义 CPU/GPU 数据量，不是驱动显存实测；小型瓦片的多间接提交仍可进一步优化。
