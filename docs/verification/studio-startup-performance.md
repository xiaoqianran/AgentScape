# Studio 性能架构与验收

## 生产架构

- 启动：路由按需加载；目录页不创建世界，非世界工作台使用同一 CPU Runtime；真正进入编辑器或显式需要 GPU 时才激活既有 viewport。世界恢复完成后允许首帧提交。
- 传输：人物模型按需加载、无损压缩、动作库精简、内容哈希缓存。Rapier/Recast 使用经过字节校验的预压缩 WASM，失败回退官方原始二进制，不依赖 CDN 自动压缩。
- 渲染：Three.js 负责几何、纹理、管线与 GPU 生命周期；保留原生 WebGPU/PostFX、既有 Meshlet、LOD 和高保真设置，不建立平行 GPU 内存管理器。
- 流式加载：下载、解码、驻留和首绘各自有明确的现有预算。固定首绘数量/字节预算由平铺和层级 LOD 共享；原有覆盖在替换就绪前保持。组合 maxVisualBytes 先保障原始几何，再限制可选 Meshlet。账本是名义资源量，不是驱动显存。
- 实验：不再在产品中保留没有稳定收益的 Shader/纹理预热模式、自适应首绘控制器和未接入的独立 Buffer 上传池；旧实验 URL/配置不再是受支持能力，历史数据及代码通过固定 Git 版本复现。没有更换 Three.js 私有 attribute 管理。

## 已测得的证据（历史版本）

| 指标 | 实测 | 范围 |
|---|---|---|
| 首个世界冷传输 | 23.483 → 2.942 MiB | PC2 本地生产预览，单轮；非公网延迟 |
| 人物动作库 | 6,671,104 → 1,037,984 bytes | 四个保留动作 636 条通道关键帧哈希一致 |
| 人物模型 | 14,359,044 → 10,664,028 bytes | 28 张 PNG 解码像素及 182 非纹理块一致 |
| Rapier + Recast WASM | 3,422,200 → 1,307,466 bytes | 官方二进制预压缩、真实 Starter 不请求原始文件 |
| 非世界工作台 | 默认冷启动零 GPU context/adapter 请求 | Build、Agent、Assets；特殊 GPU 资产兼容回退 |
| 百万几何 | 1,572,864 三角形，固定预算提交中位 102.4 ms | RTX 4060，合成 12 页；六组最终像素一致、淘汰账本归零 |
| Shader + 纹理预热 | 最长任务 404 → 99 ms；首帧提交 1399.1 → 1698.1 ms | 城市三对交叉，取舍未支持默认启用，已退役 |
| 自适应首绘 | 百万几何提交 102.4 → 116.1 ms | 未获得稳定收益，已退役 |
| 独立 Buffer 实验 | 32 MiB 写入 36.7 → 28.4 ms，最长单次 12.3 → 1.8 ms | 隔离 GPU 读回一致，未接入生产，已退役 |

完整原始表格、测量边界、命令和历史验证结果保留在不可变版本 8363881d：

- [启动路由及人物按需加载](https://github.com/xiaoqianran/AgentScape/blob/8363881d70300c24eb58c42fc2502bca72be2f45/docs/verification/studio-startup-performance.md)
- [并行初始化、无损纹理、独立 WASM](https://github.com/xiaoqianran/AgentScape/blob/8363881d70300c24eb58c42fc2502bca72be2f45/docs/verification/studio-startup-performance-round2.md)
- [延迟 GPU 与预压缩交付](https://github.com/xiaoqianran/AgentScape/blob/8363881d70300c24eb58c42fc2502bca72be2f45/docs/verification/studio-startup-performance-round3.md)
- [原生 GPU 首帧与预热](https://github.com/xiaoqianran/AgentScape/blob/8363881d70300c24eb58c42fc2502bca72be2f45/docs/verification/studio-webgpu-first-frame-round4.md)
- [几何首绘与 Shader 交叉实验](https://github.com/xiaoqianran/AgentScape/blob/8363881d70300c24eb58c42fc2502bca72be2f45/docs/verification/studio-geometry-streaming-round5.md)
- [独立 Buffer 与百万三角形实验](https://github.com/xiaoqianran/AgentScape/blob/8363881d70300c24eb58c42fc2502bca72be2f45/docs/verification/studio-gpu-buffer-round6.md)

## 最小验收协议

日常修改先复用现有测试：单元测试验证边界与失败回收；集成测试验证世界事务、LOD 完整性与资源释放；浏览器只覆盖实际路由和共享生命周期。避免为每个参数、每次测量或未投产实验新增测试文件，不以测试数量为目标，也不删除独有的行为覆盖。

发布前运行一次 npm run check；确实修改 UI/生命周期时运行受影响的既有浏览器用例。性能基准只在相关路径改动时手动执行，不作为每次提交的重复测试。对比固定场景、相同硬件和实际指标；没有收益的候选不进入产品。资源账本与 GPU 队列等待不得冒充真实显存或屏幕呈现时间。

- 网络/启动：node dev/benchmarks/studio-route-startup.mjs <baseline-dist> <candidate-dist>
- 原生首帧：node dev/benchmarks/webgpu-first-frame.mjs <dist>（可选 AGENTSCAPE_GPU_RUNS / AGENTSCAPE_GPU_WORLDS）
- 原生几何：node dev/benchmarks/visual-stream-native.mjs（默认一次百万三角形，验证非空像素与淘汰；必要时设置 AGENTSCAPE_GPU_RUNS）

不承诺未测量的公网 CDN、驱动显存、任意大型世界或跨会话 shader 缓存性能。只有实际工作负载出现可测瓶颈，且简单方案不能解决时，才引入新的抽象。

## 收敛验收

- npm run check 全部通过：573 测试文件通过、1 跳过；3038 项通过、5 跳过、0 失败。标准集合排除外部生成杯子 E2E。
- 相关浏览器 13/13 通过，未执行全部 Playwright 集合。三类非世界冷启动、共享视口激活、按需人物、真实物理与保存恢复正常。
- 原生 RTX 4060 一次固定预算百万三角形验证：12 页全部首绘、6 帧提交、淘汰后账本 0，最终像素与历史 SHA-256 一致，无 GPU 错误。提交 279 ms、队列完成 286.1 ms；单次耗时高于历史中位数，不能据此宣布提速或稳定回退。本轮目标是精简与保持行为，不进行额外重复性能寻优。
