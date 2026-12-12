# Gaussian Splatting 光学保真研究：统一路线与验收

日期：2026-12-11。范围：AgentScape WebGPU/GSMesh 资产生产、LOD 与渲染。不替换现有默认 renderer，不丢弃完整叶级。本文是研究与实现状态，不是所有文献的完整复现。

## 1. 外部技术地图

| 来源 | 可借鉴的核心机制 | 当前决策 |
| --- | --- | --- |
| [Hierarchical 3DGS, SIGGRAPH 2024](https://github.com/graphdeco-inria/hierarchical-3d-gaussians) | 面积加权的高斯矩合并、层级后优化、平滑切换 | moments 已有；新局部辐射拟合为低成本初始化；真实图像梯度后优化未实现 |
| [NanoGS, 2026](https://arxiv.org/abs/2603.16103) / [Python](https://github.com/saliteta/NanoGS) / [Web](https://github.com/RongLiu-Leo/NanoGS) | 稀疏邻接候选、逐次局部合并、几何/外观代价 | pairwise 是独立简化原型，仅 Morton 邻接链、归一化 Gaussian mixture L2 与颜色/SH 差异；不是 NanoGS 的 KNN/MPMM 完整复现 |
| [LODGE, NeurIPS 2025](https://arxiv.org/abs/2505.23158) | 深度感知平滑、重要性剪枝与微调、分块透明度混合 | 作为真实场景后优化和边界混合研究；暂不改变叶级或默认切换 |
| [Mip-Splatting, CVPR 2024](https://github.com/autonomousvision/mip-splatting) / [gsplat API](https://docs.gsplat.studio/main/apis/rasterization.html) | 投影协方差、二维滤波与行列式补偿 | projectedCovariance 与局部双采样频率拟合；非完整 3D 频率训练约束 |
| [LightGaussian, NeurIPS 2024](https://lightgaussian.github.io/) | 多视角显著性、剪枝恢复、伪视角蒸馏、SH 压缩及 VQ | 计划以完整模型为教师生成多视角监督；SH0-3 已保留，真正可微蒸馏、低阶编码和 VQ 未实现 |
| [Octree-GS](https://github.com/city-super/Octree-GS) | 多分辨率训练锚点与自适应 LOD | 现有树形独立 SPZ 块保持；不引入训练锚点架构 |
| [PlayCanvas SplatTransform](https://github.com/playcanvas/splat-transform) / [Streamed SOG](https://github.com/playcanvas/developer-site/blob/main/docs/user-manual/splat-transform/streamed-sog.md) | 有界内存逐级简化、多格式与分块交付 | 评估外部资产适配与百万点生产，暂不新装依赖或替换 WebGPU |
| [3dgs-autolod](https://github.com/samuelm2/3dgs-autolod) | 平面/覆盖率保护、SH 重采样 | 局部方向 RGB+SH 拟合；不直接采用经验 opacity/scale boost |
| [Spark 2.0 LOD](https://github.com/sparkjsdev/spark/blob/main/docs/docs/lod-getting-started.md) | WASM/Worker LOD、RAD 分页 | 本机已依赖 Spark 2.1.0，PackedSplats/ExtSplats 确实具有 createLodSplats；但现有 renderer 是 three-gsmesh WebGPU，Spark API 包含 WebGL 专用资源，RAD 解码/opacity 范围与树语义未桥接，不能直接承诺兼容 |
| [StopThePop, SIGGRAPH 2024](https://github.com/r4dl/StopThePop) | 分层排序、局部逐像素重排减少 popping | 保留单 GSMesh 全局排序；排序器后续独立研究，不能通过单纯合并解决 |
| [3DGS Compression Survey](https://w-m.github.io/3dgs-compression-survey/) | 紧凑化、剪枝、量化、熵编码与评价协议 | 作为研究分类，不混淆点数、磁盘字节、显存、帧时延 |
| [Godot Gaussian Splatting HLOD ADR](https://klausi3d.github.io/godotGS/latest/architecture/adr-hlod-streaming/) | 同预算、固定 ROI、真实模型与栅格上限分析 | 借鉴实验设计，项目文档所报指标不是 AgentScape 指标 |
| [社区 Streamed LOD 工作流讨论](https://www.reddit.com/r/GaussianSplatting/comments/1qwy73w/endtoend_support_for_lods_with_gaussian_splats/) | 预生成多级、空间编辑、发布 | 工程经验，非学术或性能证明 |

## 2. 统一实现结构

- dev/build-gaussian-hierarchy.mjs：统一生成 v2 manifests/SPZ，默认 sample 不变。moments、adaptive、pairwise、radiance、radiance-mid 显式选择。全部候选复用同样空间树、点数预算和完整叶级编码。已有矩聚合支持 SH0～3、25 万源点以内；radiance 系列 CPU 计算限制 32768 源点，单组超过128点保留 moments。
- dev/gaussian-pair-partition.mjs：局部有界优先队列逐对合并；归一化 Gaussian overlap 积分估计形状误差，颜色/SH 差异参与代价；每组容量≤2*stride，过大 stride 或无法完整达到目标时回退固定 Morton 分组。
- dev/gaussian-radiance-fit.mjs：以 moments 初始化，26个方向、2种局部滤波尺度、7×7投影采样；3D 协方差正交投影、面积补偿、深度顺序 alpha 合成、透射率与预乘颜色目标；4种尺度候选与3个透明度候选、带正则的SH最小二乘；只有局部代理误差降低才替换参数。保留中心和旋转；不是可微全局场景优化，不模拟外部遮挡或完整 GPU 色彩转换，也不是严格透射率或光学误差界。radiance-mid 只拟合中间层，根和叶保留成熟路径。
- dev/gaussian-research-fixtures.mjs：同一 SPZ 数据生成器用于旧 HTTP 验收和新统一套件，避免比较不同夹具。
- dev/gaussian-research-suite.mjs / dev/experiments/world/gaussian-research-browser.mjs：同一次运行构建多个候选，真实 WebGPU 渲染，检查 SHA/叶级/拓扑/点数及参考像素哈希；8个场景视角含斜角、上方、近景，分别渲染全部统一层级及两组预算裁剪，最多4页并行解码，固定渲染器与分辨率。每次释放检查 GPU storage 归零。可使用本地 SPZ 和指定 camera JSON。
- dev/gaussian-research-metrics.mjs：完整画面 MAE/PSNR/总绝对误差，完整模型固定前景 MAE/PSNR，固定参考 ROI 的 MAE/PSNR、8×8 分块亮度 SSIM。所有被测视角和统一/预算切面不退化且至少一项改善才允许替换 moments；比较的参考图哈希必须一致。严格不退化门槛可能拒绝平均分更好的候选，这是有意的保守策略。
- 可选 --emit-selected 生成新的经测试选择的 SPZ 目录，最终原子发布至新报告目录，不覆盖已有文件。不修改原资产或运行时默认。离线 optical policy 在每个已测视角选择满足指定 MAE/SSIM 的最小统一层级；达不到则报告最细层仍未达标。不是未测相机或实时 LOD 的误差承诺。

## 3. 运行方式

在 Windows PowerShell 使用已安装 Chrome：

    $env:AGENTSCAPE_GPU_BROWSER='chrome'
    node dev/gaussian-research-suite.mjs --output=.tmp/gs-research --emit-selected

默认六种候选（sample,moments,adaptive,pairwise,radiance,radiance-mid），两个合成 SH3 夹具。报告包含源/叶级/切面哈希、GPU、逐视角逐层指标、点数、压缩字节、构建毫秒、队列平均耗时及准入决策。queueMs 含提交等待和排序，不是纯 GPU 时间或实时 FPS。自定义资产：

    node dev/gaussian-research-suite.mjs --input=scene.spz --views=cameras.json --cell-size=4 --levels=3 --stride=4 --modes=moments,pairwise,radiance-mid --output=.tmp/asset-research --emit-selected

cameras.json 示例（使用实际资产坐标，至少一组 fit 与一组 holdout；标签仅用于分组评价，当前不对场景相机训练）：

    [
      {"id":"front","split":"fit","position":[0,0,10],"target":[0,0,0],"fov":55},
      {"id":"diagonal","split":"holdout","position":[8,4,10],"target":[0,0,0],"fov":55}
    ]

最大 16 视角、分辨率面积不超过1080p、输入≤256MiB，当前 suite 源点上限250000，radiance 候选上限32768。--max-mae=12 --min-ssim=.92 是示例评估策略，可由作者调整。PSNR 无差时为 null（无穷）；不是缺失。默认输出在 .tmp，用户显式指定新目录。支持 SPZ v1～当前 Spark Reader 接受的非 LOD 输入，其他格式需经过外部转换。未自动下载第三方摄影数据，也未擅自安装 CUDA/训练环境。

## 4. 后续全局研究清单

| 层 | 方向 | 优先级 | 现状 |
| --- | --- | --- | --- |
| 资产 | 大规模多格式解析与数据去重、浮点和协方差校验 | P1 | SPZ 校验已有；SOG/RAD/PLY 桥接待做 |
| 资产 | 分块内存预算、磁盘中间结果、Worker/并行化 | P1 | 有界离线原型；百万点/千万点生产待做 |
| 压缩 | 重要性贡献驱动的裁剪与预算分配 | P1 | alpha-area 代理；全场景贡献与训练后剪枝待做 |
| 压缩 | 稀疏渐进合并、局部外观/几何误差 | P1 | pairwise/adaptive 原型；需真实数据与KNN比较 |
| 辐射 | 方向投影、采样频率、薄面和透明度拟合 | P1 | radiance 原型与 hybrid 准入 |
| 辐射 | 全局前向渲染残差、可微透射和遮挡、各向异性协方差优化 | P1 | 待接 gsplat 或原生可微实验后端 |
| 辐射 | SH 多视角蒸馏、量化感知优化、VQ | P1 | 浮点SH拟合，编码量化后 GPU 门槛；训练待做 |
| 层级 | 光学误差剖面、预算自适应、未测视角不确定性 | P1 | 离线实测策略，运行时仍是几何误差 |
| 层级 | 混合前沿、跨块边界和透明度过渡 | P1 | 原子完整切面、混合切面静态验收；无平滑过渡证明 |
| 运行时 | 可见性驱动预取、取消、缓存和滞后 | P1 | 现有 HTTP 资源流送/预算；未来按实际轨迹测量 |
| GPU | 真正减少排序工作量、紧致存储、分层逐像素排序 | P1 | 单 GSMesh 固定容量；StopThePop 路线未实现 |
| 渲染 | 稳定抗混叠、动态光照、TAA 速度与 GS 透明度 | P1 | 现有非 GS 专项，GS/TAA 拖影仍需验收 |
| 验收 | 静态多视角、独立相机、混合切面、相机轨迹与跳变 | P1 | 静态批量套件与原 HTTP 回归；时间域指标待做 |
| 验收 | 真实摄影资产、多规模、VRAM/FPS/网络与视觉联合 Pareto | P1 | 两个合成夹具；真实百万点未验证 |

## 5. 研究原则

保留历史负结果；不要把论文宣称或其他项目性能当作当前实现。局部代理只负责提出候选，真实渲染负责准入。优先复用现有 SPZ/流送/资源管理，不增加不必要的生产依赖。训练路线需要摄影数据或完整模型教师监督、明确授权数据和独立测试视角。不要以固定点数、固定画质或单一 FPS 指标代替实际综合验收。

## 6. 本轮 RTX 4060 实测结果

第一轮五候选、两个 SH3 合成夹具、8 视角 × 3 个统一深度；sphere 选择 moments，layered 的完整 radiance 平均误差明显降低但 close:0 有一项退化，严格门槛拒绝。pairwise 在 sphere 某些远景更好但其它视角退化，也未采用。

第二轮 layered 的 radiance-mid 通过 40 个同源同预算逐项比较（8 视角 × 3 统一深度及 2 预算）。所有测试视角不退化，完整叶级像素差 0。真实混合切面包括 1280 点根+中级与 5120 点中+叶级。固定前景 MAE≤12、参考 ROI SSIM≥0.92 时，moments 的 8 个测试视角均需8192点；radiance-mid 的 7 个视角仅需2048点，近景仍需8192点。构建时间约 0.17 / 6.52 秒，不能宣称实时构建速度提升。

报告目录（本地临时、未提交二进制）：.tmp/gs-global-research-20261211、.tmp/gs-global-mixed-20261211。后者包含实际通过准入的 layered-selected/manifest.json 及 22 个 SPZ 页。合成夹具测试不代表任意真实场景；光学策略只对已测视角和切面有效。

整仓 Vitest：557 文件通过、1 文件跳过，2946 测试通过、4 跳过、0 失败；170 渲染专项通过，TypeScript 与架构检查通过。最终 CLI 扩展后的光学门槛 2 项专项重新通过。radiance-mid 真实 HTTP 8 次切换同切面零差、503 恢复、CPU/GPU 资源释放为0；显式本地 SPZ + cameras.json 路径使用合成文件验收通过。实际摄影资产与百万点未验收。

## 7. 运行时与百万级工程化（2026-12-11）

### 新入口及边界

- dev/convert-gaussian-asset.mjs：标准 binary_little_endian/binary_big_endian、vertex-only float Gaussian PLY（SH0～3），以及传统 32B .splat（SH0）转 SPZ。显式校验属性、长度、数值、四元数及范围，默认拒绝尺度/DC/SH 饱和，--allow-clipping 才允许并报告各类次数。SPZ 编码量化始终存在；不支持压缩 PLY、SOG、RAD、KSPLAT 或 SH4。输入≤512MiB；不直接扩大运行时格式依赖。
- dev/build-gaussian-scalable.mjs：平衡空间 KD 划分（最多8个子节点）、叶页原行顺序、分批编码并立即落盘、底向上按子页合并（moments/pairwise/sample）。完整源点分配一次且不丢弃叶级。父级是渐进压缩后的子页合并，不等同直接使用原始全量点拟合；不同空间分区可能改变全量透明度等深排序。叶级重新 SPZ 编码，保留点数与字段，不能承诺原始输入逐字节一致。分批叶页和局部合并分配有硬行数限制；全局位置/索引、输入压缩流与运行时 GC 仍占内存，不是 RSS 硬上限。极端尺寸/深度/节点数/页数仍拒绝，最多4194304源点。叶页全批次分配相同哈希单测通过。建成完整目录后原子 rename，不覆盖已有输出。
- GaussianOpticalProfile.js：评估套件 --emit-selected 将经过比较的资产配置嵌入新 manifest.opticalProfile。逐候选切面校验完整树覆盖、点数、页SHA256、唯一ID和指标范围，匹配相机位置/方向/上方向、FOV/near/far、实际视口及 zoom=1。只对 identity 对象、普通透视相机、已测视角返回 measured-match；未测、变换/投影改变、预算不足明确报告并回退几何 LOD。来源仍是离线报告，并非运行中重新测量；场景中额外遮挡、背景、色调映射、驱动变化均可能影响实际画质，不能把 matched 当作任意场景严格证明。默认 opticalLod=false。用户可提供 manifest SHA-256 验证资产整体完整性。
- GaussianHierarchyCut.js：可选 hysteresisRatio（0～0.5）保留原已细化前沿，visibilityPriority 依据视向对中心空间误差排序加权，不剔除空间覆盖，budgetPriority='cost-aware' 以追加点数平方根对误差优先级折价；是有界几何启发式，不是可微的光度重要性估计。默认不变。
- GaussianHierarchyLod.js：gpuResidency='compact' 只为当前切面分配数据与排序槽，当点数变化且旧排序完成后重建单个全局 GSMesh；非重建切面复用输入。切换成本与依赖兼容性仍需考虑；默认 fixed。prefetchBytes/cacheBytes 默认为0，按根+旧/新必需切面后的剩余解码预算预取下一层、保留最近加载的额外页；不抢占必需页面。不把未使用的预取计作画质收益。status() 报告实际分配槽、重建次数、预取计划字节、缓存保留字节、当前完整 cut IDs、实测光学状态。
- GaussianCutTransition.js：transitionFrames=0 默认禁用。大于1时，仅在旧+新去重并集<=capacity且所有新页已验证解码后启用，单 GSMesh 全局排序，光学厚度权重渐变（共享页原样）。预算不足原子切换；新选择打断时先完成已驻留切面，避免缺页。四步渐变的实测最大帧变化高于直接切换，暂为实验选项，不推荐默认。只验证端点与所测序列，不保证透明场景中间帧无重影。

命令：

    node dev/convert-gaussian-asset.mjs input.ply output.spz
    node dev/build-gaussian-scalable.mjs input.spz new-pages 8192 4 moments
    node dev/gaussian-scalable-check.mjs new-pages cameras.json report.json --capacity=131072

运行时（所有新策略均显式可选）：

    const loaded=await rendering.loadGaussian({source:{
      format:'gaussian-pages',url,sha256:manifestSha256,maxResidentSplats:131072,
      maxDecodedBytes:128*1024*1024,maxEncodedBytes:32*1024*1024,
      gpuResidency:'compact',opticalLod:{maxMAE:12,minSSIM:.92,maxFullMAE:2},
      hysteresisRatio:.15,prefetchBytes:2*1024*1024,cacheBytes:4*1024*1024,
      visibilityPriority:false,budgetPriority:'error',transitionFrames:0
    },renderer});
    scene.add(loaded.object);
    // 每次绘制前：loaded.update(camera); renderer.render(scene,camera)

### 真机资产和数据

Niantic Labs 官方 SPZ 示例 [racoonfamily.spz](https://github.com/nianticlabs/spz/blob/main/samples/racoonfamily.spz) 和 [hornedlizard.spz](https://github.com/nianticlabs/spz/blob/main/samples/hornedlizard.spz)。下载仅用于本地研究，未向仓库提交或重新分发原始资产。源 SHA256 分别 2e068d893730955c09aee324ff170c559f71c0e8758c1b14c3811a5969333cfe / a076ca6aeb9f1a8fe52526f4a7c381fe8fffec60c0d7eb64b45532189b64bc6a。两份均为 SH3，点数932560和786233。dev/experiments/world/build-composite-scan.mjs 将第二份 x 平移512后合成1718793点测试资产，明确不是单次摄影百万点模型。

| 实际资产 | 源点 | 节点/叶 | 构建耗时 | 根点 | 预算/实驻留 | GPU Storage |
| --- | ---: | --- | ---: | ---: | --- | ---: |
| racoonfamily | 932560 | 201/128 | 15.07s | 14572 | 131072/123860 | 15366584 B |
| 两扫描复合 | 1718793 | 329/256 | 31.36s | 26858 | 262144/248426 | 30820720 B |

实际 RTX4060、320×180、每资产2个视角，以完整重新编码叶级画面为参考。两资产所有测试视角同切面静态参考零像素差、GPU错误0、关闭后encoded/decoded/storage归零。实际相对完整叶级的前景MAE/SSIM：racoon 21.42/.473、12.00/.784；复合23.61/.484、9.55/.759（SSIM为参考ROI）。预算限制下画质仍不合格，不能宣称无损缩减或完整重建质量。复合构建完成时进程RSS约1.07GiB；名义批量内存不等于实际RSS。单扫描构建名义峰值叶批123856、合并58288点；复合127568、107432点。构建报告在对应输出目录，真实GPU JSON在 .tmp/gs-racoon-gpu.json 与 .tmp/gs-two-scans-gpu.json。

紧致模式 SH3 8192点合成夹具：512/2048/8192 活动槽的 Three GPU Storage 63560/254120/1016360 B，8次视点同切面零差，HTTP503恢复通过。启用256KiB预取+256KiB缓存及4步渐变后同轨迹请求60→48，峰值计划预取/保留缓存各212992B，2次渐变成功、5次超并集预算原子切换；四步最大帧MAE .1056/.0984 大于直接切换 .0903/.0849，未证明更平滑。光学profile真实640×360匹配两相机选择2048点，固定前景 MAE6.873/10.286，与离线报告完全一致；偏移0.2单位相机明确 unmeasured-view。全部关闭资源归零。

### 尚未解决的研究问题

本轮并未实现真实场景全局可微训练、SH蒸馏/向量量化训练、SOG/RAD导入、跨任意相机的光度误差模型、逐像素分层排序或GS+TAA透明运动矢量与长时间时域稳定性。真实扫描的低预算外观损失证明这些问题仍有实际研究价值。实验性渐变/成本优先不作为默认，只有实测可证的效果才报告。默认渲染、v1 streaming、普通SPZ及已有样本构建器保持原路径。

最后对照：12步光学厚度渐变共13张画面，两个固定相机处的最大帧MAE .08771/.08259，低于直接切换 .09028/.08494，改善仅约3%，中间帧仍可能重影；保持实验选项。复合场景 visibilityPriority+cost-aware 对照同248426点预算，前景MAE23.61/9.55退化至27.51/11.68，HTTP请求51→57，未推广。优先使用默认 error。Windows 输出目录临时占用 EPERM 增加有界重试，先关闭实验浏览器与HTTP服务器再发布；不覆盖已存在目录。

Windows 实际目录发布：多次原子 rename 仍 EPERM，最终 manifest-last-copy 路径真实验收通过（22页、2个光学配置视角、完整完成标记）。该路径先独占创建目标目录、复制页及报告、最后发布 manifest 和完成标记，失败清理本次目标；非原子目录移动，异常断电可能留下未完成目录，消费者应核查完成标记及页SHA。整仓2957通过4跳过0失败；随后最终诊断/发布修改后的渲染专项183通过，最后发布fallback专项5通过，TypeScript和架构通过。MCP TCP 39015可连接，不代表全MCP端到端回归。
