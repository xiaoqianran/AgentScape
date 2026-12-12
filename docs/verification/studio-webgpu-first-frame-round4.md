# Studio 第四轮：原生 WebGPU 首帧与纹理准备

硬件：PC2 RTX 4060（8 GiB），NVIDIA 621.24；可见窗口 Chromium 通过 WebGPU adapter.info 核验 nvidia / lovelace / 非 fallback。每次启动独立浏览器进程，GPU 驱动持久缓存与桌面负载未隔离。样本数量小，不能作为稳定分位数。

## 实测原始摘要

| 构建 | 模式 | 世界 | 样本 | workspace ms | 首帧提交 ms | 提交后队列完成 ms | 首帧前最长 longtask ms | 异步管线请求数 | 预上传纹理数 | 让出次数 |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| round3 | off | woodland-workshop | 0 | 1725.5 | 1529.1 | 1146.4 | 279 | 0 | — | — |
| round3 | off | woodland-workshop | 1 | 1427.8 | 1248 | 925.7 | 191 | 0 | — | — |
| round3 | off | grand-urban-block | 0 | 1808.6 | 1364.7 | 872.4 | 291 | 0 | — | — |
| round3 | off | grand-urban-block | 1 | 1816.8 | 1500 | 847.4 | 292 | 0 | — | — |
| round4 | off | woodland-workshop | 0 | 758.5 | 1190.1 | 1240.2 | 353 | 0 | — | — |
| round4 | off | woodland-workshop | 1 | 858.6 | 1302.9 | 1100.2 | 306 | 0 | — | — |
| round4 | off | grand-urban-block | 0 | 1045.4 | 1504.1 | 1491.9 | 446 | 0 | — | — |
| round4 | off | grand-urban-block | 1 | 1203.3 | 4864.6 | N/A | 3693 | 0 | — | — |
| round4 | 1 | woodland-workshop | 0 | 1367.4 | 2323 | 521.9 | 99 | 9 | — | — |
| round4 | 1 | woodland-workshop | 1 | 1385.6 | 2537 | 692.6 | 170 | 9 | — | — |
| round4 | 1 | grand-urban-block | 0 | 1388.9 | 2188 | 482.7 | 137 | 12 | — | — |
| round4 | 1 | grand-urban-block | 1 | 1637.9 | 2424 | 684 | 148 | 12 | — | — |
| round4-final | upload | woodland-workshop | 0 | 899.5 | 1256.6 | 1032.5 | 219 | 0 | 0 | 0 |
| round4-final | upload | grand-urban-block | 0 | 1026.3 | 1332.7 | 1053.5 | 241 | 0 | 3 | 2 |
| round4-final | all | woodland-workshop | 0 | 867.4 | 1380.5 | 529.8 | 79 | 9 | 0 | 0 |
| round4-final | all | grand-urban-block | 0 | 923.3 | 1414 | 494.8 | 71 | 12 | 3 | 2 |

- round3 为基线 9646a296；round4 为首帧门控与 shader 实验；round4-final 增加纹理准备、实验期暂停模拟及冻结写入。各构建的 off/1 与 upload/all 样本并非随机交叉，不能直接将全部差异归因于单一优化。
- 旧版首帧可早于 workspace-ready；默认新版等待工作区恢复完成才绘制，同时保留物理模拟与数据恢复。该改变消除过早绘制，不能保证所有场景首帧延迟下降。
- Shader 实验使用 Three.js 的 PassNode.compileAsync 预编译真实 PostFX beauty pass（不保证所有后处理及阴影管线均已编译），直接路径使用 renderer.compileAsync。原生测试异步管线请求实际发生；预编译减小部分主线程长任务，却可能增加首帧总等待。因此默认关闭。
- upload 模式按共享纹理去重、跳过动态纹理/渲染目标/压缩纹理，使用公开 initTexture，默认累计准备预算 32 MiB、每批目标 8 MiB 或 4 ms。单个不可分割纹理可能超过批预算；预算是合作式而非硬实时限制。实际城市场景 3 张纹理、估算 16 MiB、两次让出；不是实测显存增量。
- all 模式的两个单次样本最长启动 longtask 79/71 ms，实际提交后队列等待约 530/495 ms。实验默认不启用；尚未建立足够样本和严格画面等价验证。城市默认路径有 4864.6 ms 异常值，保留，不删除。
- 首帧指标是应用 render 返回后的提交标记，队列完成通过 onSubmittedWorkDone 独立观察，不等于屏幕实际呈现时间或纯 GPU 执行耗时。GPU API 调用次数不是独立 Shader 数量。
- 未修改分辨率、后处理参数、几何精度或物理算法；实验期间独占 renderer、暂停模拟并冻结世界写入。GPU 驱动跨会话缓存、独立几何分批上传、完整大型世界流式加载和公网性能仍未实现/验证。

## 复现

使用本地生产构建，PowerShell 设置 AGENTSCAPE_GPU_RUNS 和可选 AGENTSCAPE_GPU_WORLDS，然后运行：

node dev/benchmarks/webgpu-first-frame.mjs <baseline-dist>@off <candidate-dist>@off <candidate-dist>@1 <candidate-dist>@upload <candidate-dist>@all

实际入口可使用 renderer=webgpu&gpuWarmup=1、upload 或 all；不带 gpuWarmup 为默认。基准拒绝非 NVIDIA 或 fallback adapter。

## 验收范围

7 个定向单测文件 116 项通过，TypeScript、架构校验和生产构建通过。未执行全量回归。8/8 定向 Playwright 浏览器回归通过（48.2 s），覆盖首课、保存、代码世界入口、三类 Headless 入口、Canvas 复用及首帧顺序。
