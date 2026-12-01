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

只优化显式 opt-in 的静态、不透明、非投影阴影批次；使用同一原始材质，临时代理仅在绘制期间存在。WebGL、透明、阴影投射、数据已变更、特殊材质/自定义几何及 XR 等保留原生路径。不会改变世界实体、存档、物理或静帧导出。同步 compute 失败恢复原生实例并记录诊断。GPU 遮挡剔除、动态实例、跨批次合并和 GS 分块仍是后续目标。

复现：Vite 启动后打开 /dev/experiments/world/gpu-static-instances-baseline.html 并运行测试。对照原生路径的真实像素、GPU 读回的矩阵和颜色集合以及 GPU 队列完成耗时。读回仅用于验收，不在生产热路径。


### Meshlet Rendering 与 Hi-Z（第一版）

静态索引几何按原索引顺序切分为至多 64 个唯一顶点、124 个三角面的几何簇。GPU 逐簇计算保守 AABB 视锥可见性，并写入 Three r187 的多偏移 indexed indirect draw 参数。原顶点、索引顺序、材质、变换和世界数据不变。透明、alpha-test、位移、蒙皮、阴影投射、动态属性及不支持的后端保留原生绘制。

环境可显式提供 gpuMeshletMeshes 与 gpuOccluders；大型生成世界的基础索引网格（至少 20,000 三角面）可通过 rendering.gpuMeshlets=true 启用。Hi-Z 只接受显式指定的安全不透明遮挡物，使用当前帧全分辨率单采样深度，逐级 max reduction（奇数边界和缺失样本视为远平面），扩大候选投影矩形、近裁剪穿越和不完整覆盖均保守保留。仅在托管全分辨率单采样后处理链路启用遮挡剔除；原生 MSAA、XR、反向/对数深度和异常路径保留原生或仅视锥方案。当前每世界几何簇额外 CPU/GPU 名义资源预算为 64 MiB，单网格最多 8192 簇；超限不降质，回退原生。金字塔另按设备 buffer/texture limits 检查。

复现：打开 /dev/experiments/world/gpu-meshlets-baseline.html。RTX 4060 / NVIDIA Lovelace WebGPU，1920×1080（另含 1919×1079 奇数尺寸），8928 个原始三角面、152 个几何簇，7 组原生与优化画面逐像素对照均为零差异，未捕获 GPU 错误为零。完全遮挡场景 GPU 间接命令保留 3022 三角面（含跨区保守簇）；遮挡物移走/隐藏时恢复 5982 三角面，屏幕外区域仍剔除。8 次交替 GPU 队列完成耗时中位数：原生 12.5 ms，Meshlet+Hi-Z 13.0 ms。小规模测试不构成性能提升证明，因此生成世界默认不自动启用此新路径。

这不是完整 Nanite、原生 mesh shader 或 GPU 单次紧凑索引绘制。当前多偏移仍由 Three 发出逐簇间接命令，深度预绘制有成本；大规模场景性能、实例遮挡接入、3D Tiles 发布预算/几何簇整合、跨批次合并仍需验证和演进。
