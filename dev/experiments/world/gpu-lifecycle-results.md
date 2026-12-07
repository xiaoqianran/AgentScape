# GPU 生命周期与固定画质基线

## 复现

```powershell
node dev/experiments/world/gpu-lifecycle-check.mjs 100 60
```

参数分别为世界循环次数和持续渲染秒数。脚本独立生产构建并启动仅监听 localhost 的临时 HTTP 服务，使用完整 Chromium 可执行文件，Windows 指定 D3D11 ANGLE 并禁止软件回退。要求 WebGPU 的 NVIDIA adapter，拒绝 fallback adapter；适用于本轮 PC2 的硬件基准，不作为所有厂商的通用测试。

## 2026-12-08（PC2 本地工作树实测）

- RTX 4060，8188 MiB，驱动 621.24；浏览器 adapter: nvidia / lovelace / fallback=false。
- 基于本地开发工作树（运行期间观察到 HEAD fe1a956f），包含未提交的其他开发改动，非冻结发布候选。
- 原始日志：`.tmp/pstack-gpu-100.log`，SHA256: `1d72a553c8100919ca6dc0d7b3e7bb0ab08557bd00aff5a30f8b204cd8b47d36`。
- 测试失败的旧 dev-server 尝试未纳入成绩；默认 Playwright headless shell 的 SwiftShader 路径未纳入硬件成绩。
- 100 次新建世界、加载真实 GLB、物理步进和渲染后关闭；100 次 GPU device lost reason=destroyed，所有循环关闭后 canvas、对象、事件订阅、共享资产引用和资产缓存字节归零。
- 固定小型 Mistwood，chunks=4 / undergrowth=8 / volumetricLighting=true；固定相机；12 帧预热 / 24 GPU 时间样本；53 draw calls / 55713 triangles。启用 GTAO、Bloom、体积云、阴影体积光、SMAA。保留原有分辨率相关 AO 采样策略。

| 输出分辨率 | GPU P50 (ms) | GPU P95 (ms) | 提交至完成 P95 (ms) | Renderer accounted bytes |
| --- | ---: | ---: | ---: | ---: |
| 1920x1080 | 4.591 | 4.624 | 9.2 | 161397877 |
| 2560x1440 | 7.055 | 7.091 | 11.1 | 260309557 |
| 3840x2160 | 9.992 | 10.496 | 13.9 | 536687797 |

4K 连续运行：60.0077 秒，3585 帧，约 59.74 帧/秒。0/10/20/30/40/50/60 秒七次采样的 renderer accounted bytes 均为 536687797，健康状态 ready，分辨率、工作负载及后处理列表不变；最终 device 销毁、资源归零。脚本退出码 0。

## 证据边界

这是短时硬件稳定性与固定画质性能基线，不是优化前后对照、8 小时长期稳定性证明或 GPU 驱动级显存泄漏证明。Renderer accounted bytes 不等于设备 VRAM；本机存在其他浏览器和开发工作，不能把系统总显存变化归因于本测试。后续应保持镜头、工作负载、采样方法及质量配置一致，对照多轮基线再接受性能改进。

## 工程回归

- 四项渲染生命周期故障反例先失败后通过；相关 4 个测试文件共 55 项通过。
- 整仓架构、资产、世界可行性与类型检查通过。全量 Vitest 2828 项通过、1 项失败、4 项跳过；耗时 143.47 秒。失败项为其他并行开发中的 headless NPC 多角色资产争用用例，非超时；在当前工作树独立复跑该用例通过，不能据此宣称原始整仓运行全绿。
- 独立 Vite 生产构建成功，仍存在既有大型 chunk 警告。
- 日志：`.tmp/pstack-gpu-check.log`、`.tmp/pstack-gpu-npc-isolated.log`、`.tmp/pstack-gpu-build.log`。本轮没有提交或推送。
