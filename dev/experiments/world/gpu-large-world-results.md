# GPU 大规模实例世界基准（2026-12-08）

## 复现

```bash
node dev/experiments/world/gpu-large-world-check.mjs 10000 100000
```

PC2 RTX 4060，实际 NVIDIA Lovelace WebGPU adapter（fallback=false），1920x1080，固定 PBR 场景与现有后处理。10,000 / 100,000 颗独立变换与颜色的球体，每颗112三角形；源几何分别1,120,000 / 11,200,000。局部与宽镜头，固定移动路径。此为程序化实例压力场景，并非千万个唯一网格、完整游戏或默认 Mistwood 世界。

native 为原生实例绘制；legacy 取 d8d527053acdd003dea3eea775b2b5ca872aa02f 的 GPU static instance 模块；adaptive 为当前生产模块加隔离的全包含候选。三个版本采用六种排列顺序，4个预热帧后12个有效样本，每种负载216个计时帧，合计864帧。GPU render 时间戳不包含全部计算提交成本；complete 为提交至队列完成，不含刷新等待，不等于交互 FPS。

严格使用 renderer.setAnimationLoop，在 Three 的节点帧更新之后提交。实验钩子验证实际 backend._draw 的目标与 direct/indirect 路径；Three r187 的 Info.update 不计入 indirect，不能使用 Info.triangles 作为唯一场景绘制门禁。固定镜头读回 indirect command、matrix/color 数据，与 CPU 参考的可见实例集合精确核对；两个GPU路径对比 native 的图像最大差0。局部→宽→原局部的真实硬件切换两档均通过，候选复用原来的有效压缩数据（computePasses 1/0/0），图像最大差0。

## 最终有效硬件结果

表中 P50/P95 是六组各自统计量的中位数，单位ms；配对收益另计算逐轮相对差的中位数。

| 实例 | 镜头 | 固定镜头实际保留实例 | native GPU P50 | legacy GPU P50 | adaptive GPU P50 | native complete P50/P95 | legacy complete P50/P95 | adaptive complete P50/P95 |
| ---: | --- | ---: | ---: | ---: | ---: | --- | --- | --- |
| 10000 | 局部 | 2639 | 2.161 | 2.055 | 2.052 | 5.15/5.95 | 5.00/5.95 | 5.10/5.90 |
| 10000 | 宽 | 10000 | 1.223 | 1.108 | 1.225 | 2.95/5.60 | 2.70/4.35 | 2.95/5.45 |
| 100000 | 局部 | 20260 | 4.703 | 2.541 | 2.356 | 7.00/8.75 | 5.35/6.60 | 5.25/6.15 |
| 100000 | 宽 | 100000 | 3.498 | 3.587 | 3.583 | 6.00/7.10 | 5.80/7.30 | 5.80/6.90 |

100000局部固定镜头源11,200,000三角形，提交2,269,120三角形，减少79.74%。既有 legacy 对 native 的配对 GPU P50改善46.219%，complete P50改善25.378%，P95改善27.658%，6/6胜出。初次未具备逐帧绘制门禁的30.1%结果仅作探索，不用于最终收益结论。

| adaptive 对 legacy | complete P50配对收益 | complete P95配对收益 | 胜出轮数 | 计算提交数 legacy/adaptive |
| --- | ---: | ---: | ---: | ---: |
| 10000局部 | -6.167% | -1.695% | 2/6 | 72/72 |
| 10000宽 | -9.357% | -24.789% | 1/6 | 72/0 |
| 100000局部 | 约0% | +3.968% | 2/6 | 72/72 |
| 100000宽 | +0.847% | +2.247% | 3/6 | 72/0 |

全包含且无HiZ的快速路径通过像素和数据验收，也消除了宽镜头144次计算提交，但不满足稳定收益门槛（沿用5%及P95不退化、至少80%对照胜出）。拒绝生产落地，作为隔离候选保留在 gpu-large-world-candidate.mjs。注意GPU耗时不能单独证明端到端加速，尤其省去计算后仍可能存在原生渲染路径的成本差异。

## 实际生产修复和门禁

GpuStaticInstances.js 检测写入 Float32Array 后的非有限包围盒分量，避免有限的 JS double 在转换为 Float32 后溢出并进入 GPU 剔除。先复现失败，修复后在构造阶段拒绝无效批次，回退原生绘制。最终仅保留该生产守卫和一个回归测试，不保留候选的视锥包含分支。6个专项文件64项测试通过，架构与规划校验通过。

日志（PC2 .tmp）：pstack-large-world.log（早期探索），pstack-large-world-adaptive.log（早期候选），pstack-large-world-frame-gated.log / pstack-large-world-owned-frame.log（发现 indirect 计数门禁不适用），pstack-large-world-draw-gated.log（真实绘制门禁双路对照），pstack-large-world-final.log（最终三路864帧对照，退出0）。当前工作树有并行修改，非冻结发布版本；未执行整仓回归、其他 GPU、真实大型资产流式加载及8小时长稳，未提交推送。

后续优先研究空间分块、可见区更新、GPU buffer 带宽及实例内存复制；对比按区块组织的间接提交与全局原子压缩。在继续优化前，保留实际 draw path、真实可见数量及动态画质门禁。
