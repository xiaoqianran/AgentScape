# WebGPU 后处理 Hillclimb 实测

## 复现

从仓库根目录运行（PC2 NVIDIA 硬件，不接受软件回退）：

```bash
node dev/experiments/world/postfx-hillclimb.mjs profile
node dev/experiments/world/postfx-hillclimb.mjs cloud
node dev/experiments/world/postfx-hillclimb.mjs gtao-load
node dev/experiments/world/postfx-hillclimb.mjs gtao-gather
```

候选由当前生产源码在独立临时目录生成，生产代码不会被覆盖。profile 为消融定位；其余模式固定原生 4K、48m 精简 Mistwood、53 draws、55713 triangles、GTAO auto 0.5 双边/24 samples、20 云步、32 光柱步、Bloom、SMAA。12 帧预热，每组24个实际GPU样本，五对 AB/BA 交替。三个镜头读取最终 RGB 8-bit，A/B/A 复测。门禁：实际 NVIDIA 非 fallback、全部质量参数与负载不变、健康正常、样本齐全、基线图像重复一致、RGB 最大差不超过1、P50 配对中位收益至少5%、至少4/5组胜出且 P95 配对中位不退化。候选拒绝不等于测量失败；工具从不自动修改生产 shader。

## 2026-12-08 实测

PC2 RTX4060，WebGPU NVIDIA Lovelace，工作树基线 c9bfc7f8（另有既存开发改动）。首次消融使用完整 Chromium 硬件启动参数，后续 A/B 明确记录 adapter vendor/fallback；旧消融日志没有记录 adapter 自身字段。新入口 profile 另有 adapter 检查。

| 4K消融 | GPU P50 ms | GPU P95 ms |
| --- | ---: | ---: |
| 完整 | 10.621 | 11.205 |
| 无GTAO | 7.018 | 7.196 |
| 无体积云 | 6.666 | 7.244 |
| 无光柱 | 10.069 | 10.498 |
| 无Bloom | 10.203 | 10.420 |
| 无SMAA | 9.998 | 10.241 |
| 完整复测 | 10.822 | 11.208 |

消融差值不可相加，不改变正式质量配置。

| 候选 | P50配对中位收益 | P95配对中位收益 | 胜出 | RGB最大差 | 决定 |
| --- | ---: | ---: | ---: | ---: | --- |
| 云恒定光散射望远镜求和 | -0.891% | -0.589% | 2/5 | 1 | 拒绝 |
| GTAO整数texel读取 | +0.135% | +4.498% | 4/5 | 0 | 拒绝 |
| GTAO独立绑定硬件gather | +0.114% | -2.654% | 3/5 | 0 | 拒绝 |
| GTAO整数读取，新工具复验 | +0.299% | +0.451% | 4/5 | 0 | 拒绝 |

初次 gather 候选发生 GPUValidationError（unresolved nodeUniform20_sampler），渲染健康 degraded；其时间戳无效，禁止计入提速。将 gather 的 referenceNode 独立并禁合并后，实际三组图像一致，仍无稳定收益。未修改 Three.js/node_modules。

原始日志（PC2 .tmp）：pstack-hillclimb-profile.log、pstack-cloud-hillclimb.log、pstack-gtao-hillclimb.log、pstack-gather-diagnostic.log、pstack-gather-isolated.log、pstack-hillclimb-permanent.log。新工具复验退出0，明确 DECISION accepted=false/valid=true。

## 下一步

局部算术、纹理读取微调未达门槛，转向更高杠杆的算法与数据流：低分辨率深度guide复用、云噪声计算与空间跳空、实际大世界GPU预算、移动相机时域一致性。必须独立验证连续镜头、遮挡、实际负载及内存；不能由小场景和静态RGB对照推导所有场景画质等价。未完成8小时长稳、独立冻结发布候选或全量工程验收。本轮只新增实验工具、门禁测试和记录，无生产 shader 改动。

## 算法级候选与动态画质（2026-12-08，d8d52705）

```bash
node dev/experiments/world/postfx-hillclimb.mjs gtao-guide
node dev/experiments/world/postfx-hillclimb.mjs cloud-skip
```

- GTAO guide：R32F 单通道、1920x1080，在独立 pass 复用前景 2x2 深度。原始 4K AO 双边权重/24 samples 不变。额外 1 draw 和 1 全屏三角形计入完整 GPU 时间，纹理理论大小 8294400 bytes (7.91 MiB)。固定原生 AO 旁路与奇数尺寸取整在候选实现中处理，但未专项实测。
- 云层跳过：MaterialX 3D Perlin 的两个单位轴梯度、quintic 权重和 .982 scale 可用保守 1.5 绝对值界；次级噪声贡献界 .181 包含舍入余量。仅在平滑阈值确定饱和时略过次级噪声，保持原始20步与深度裁剪。不将该界外推到任意第三方噪声实现或极端坐标。
- 动态质量：8个确定性镜头位姿、6cm移动薄板、台阶和接触几何，按 A/B/A-repeat 路径连续改变姿态并保持各自图与 AO 节点身份。实际最终 RGB 和全分辨率 AO visibility 8-bit 读回，不仅是 native AO 纹理。每组比较 66355200 像素（每种输出），首轮 guide 的 AO 边缘样本累计368506；8帧RGB/AO最大差、MAE、边缘MAE均0，A-repeat全0。新永久工具对所有非 profile 候选要求完整16条动态比较记录、基线严格重复、RGB/AO最大差<=1及AO边缘非空，不能以自报quality绕过。
- 这是离散连续姿态的 A/B 对照，不是长期时域滤波或原有 GTAO 闪烁完全解决的证明。

| 实验 | P50配对中位收益 | P95配对中位收益 | P50胜出 | 判定 |
| --- | ---: | ---: | ---: | --- |
| R32F guide 首测 | -0.648% | -5.783% | 2/5 | 拒绝 |
| 云次级噪声保守跳过首测 | +1.294% | -3.052% | 3/5 | 拒绝 |
| R32F guide 永久入口复测 | -0.320% | +1.649% | 1/5 | 拒绝 |
| 云次级噪声保守跳过永久入口复测 | +0.786% | -1.282% | 4/5 | 拒绝 |

首测静态RGB均逐像素一致；两次永久入口均退出0，valid=true/quality=true/dynamicQuality=true/accepted=false。维持 P50>=5%、P95不退化、至少4/5胜出的原性能标准。20对有效性能测试（每对2组、每组24 GPU样本），另有 guide 动态专测。首次临时 runner 因未发布 window 函数超时，无测量，不计入结果。

PC2 原始日志：.tmp/pstack-guide-hillclimb.log、.tmp/pstack-guide-motion.log、.tmp/pstack-cloud-skip.log、.tmp/pstack-permanent-gtao-guide.log、.tmp/pstack-permanent-cloud-skip.log。新增候选生成器与动态探针，扩展原 runner/browser/policy 和门禁测试；4文件65专项测试全部通过，架构与规划校验通过。生产渲染3文件零差异，git diff --check退出0。未执行整仓测试、8小时长稳、其他GPU或全部环境验收，未提交推送。下一步转向默认复杂世界的可见几何、实例/流式调度和实际GPU负载，不继续为已被否决的微调增加生产复杂度。
