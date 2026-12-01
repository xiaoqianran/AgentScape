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
