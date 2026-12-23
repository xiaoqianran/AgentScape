# 山间音乐庄园：联合渲染与视图分区基线

沿林道、庄园外场、庭院到有钢琴与楼梯的两层排练厅，再返回。使用正式 `createRenderer` 和 `VisualChunkResidency`，复用排练阁楼的实景几何与钢琴，包含三个已有 GLB 类型。64 个区域、1,536 棵程序树、384 个 GLB 实例是**创作总量**，不是每帧可见的物体数。

## 运行

- 一键采样：`node dev/benchmarks/music-estate.mjs`。使用完整 Chromium 的无头模式；对照 WebGL2 / 原生 WebGPU，以及全量常驻 / 流送，每格两次打开与释放，各走同样的 144 帧，逐帧核验距离相机最近的视觉区块已附着。顺序为 WebGL2 全量 → WebGL2 流送 → WebGPU 全量 → WebGPU 流送。若设备不提供所请求的 WebGPU，不把 WebGL 或软件渲染写成原生结果。
- 浏览器：启动仓库 Vite 后打开 `/examples/music-estate/`，选择后端与驻留方式，点「运行基线」。像素尺寸固定 1920×1080，DPR 1；请保持标签页可见。
- 可用 `ESTATE_BACKEND=webgl2|webgpu`、`ESTATE_RESIDENCY=all|stream` 单独采样，`HEADLESS=0` 可在有桌面的设备上验证。

## 指标与边界

- `assetsReadyMs` 包含同源 no-store 读取、解码和场景构建；`firstDrawMs` 是开始打开世界至首个完成的 GPU 提交，`settledFirstDrawMs` 再包含起点视图逐帧填充。相同 renderer 内第二次打开不是进程冷启动。四组共用一个浏览器进程、不同上下文，首绘受着色器和驱动缓存影响，不能用该数决定冷启动提升。
- `frameIntervalMs` 是 rAF 间隔（受显示刷新/调度影响），`cpuRenderSubmitMs` 是 JS 渲染提交，`visualStreamUpdateMs` 是查询及视图更新；GPU 时间戳仅稀疏采样 renderer 总绘制，不是每个 Pass 或逐帧 GPU P95。unsupported/stale/error 分开保留。不可读取设备显存；`RendererProbe` 是 renderer 记账，`reservedInstanceBytes` 只是本测试树实例矩阵的预算。
- 流送只改变视觉资源驻留；两组使用同一主体建筑、相同资产和相同摄像机轨迹，流送会省略远处树木与道具。**未验证画质等价**，不把丢细节当作等画质优化。GLB 源模型按每次打开共用与解码，此入口测空间选择、克隆、提交、释放，不测远程分块下载。没有模拟碰撞、寻路或延续动作；钢琴在此只是可见模型，演奏另见[排练阁楼](../rehearsal-loft/index.html)。
- 两次关闭都要求视觉层归属归零、加载和释放计数相等，并记录 renderer 清理后几何/纹理计数；非零引擎缓存不等于泄漏，两个循环相等也不是长时稳定性证明。

[PC2 实测原始结果](../../docs/evidence/music-estate-rtx4060-2026-12-23.json) · [下一代引擎路线](../../planning/engine-evolution-2026-12-23.md)

远景树木代理另见 [HLOD 对照实验](HLOD.md)。
