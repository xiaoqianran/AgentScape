# V2 扩展实施记录 · 2026-11-30

基线：PC2 `193e9c5`，在原有规划工作树上开发。扩展路线仍以 [研究蓝图](v2-expansion-research-2026-11-30.md) 和 `V2-EXP-*` 依赖链为准。本记录不替代任务权威状态。

## 本轮增量（已实现并通过专项测试）

### 大世界与视觉 LOD
- 新增 `modules/world/content/alienFrontier.js` 与环境目录条目。默认 seed=73、96×96m、8×8 区块，每区块 8×8 网格。全局 Float32 lattice 为相邻视觉块和完整 trimesh 碰撞/导航代理共同数据源，法线与颜色在共享边界相同。
- 用现有 Rapier/Recast/Three LOD；固定地表 8192 三角面不随摄像机改变，装饰晶石分区实例化、近/中/远 LOD，绝不作为可交互实体或物理障碍。默认 2261 逻辑实例。确定性远景行星和星空。无家具；Studio 引导只创建角色。
- 真实 Studio WebGL Legacy/SwiftShader 预览：`public/previews/worlds/alien-frontier.webp`，960×540、9012 字节，图像标准差 34.4；初次误用主页入口超时，重试正确 /studio/ 入口通过。该结果不代表硬件 WebGPU 性能。
- 资源由环境 dispose 幂等释放实例缓冲及几何/材质，并脱离场景；既有 Runtime 仍为物理和导航所有者。
- 支持公开的内部工厂参数供程序化内容使用；内置环境保存/恢复使用固定定义，尚不支持在 SceneProject 中持久化任意自定义种子/尺寸。

### 离线资产 LOD
- `AssetCompiler.compileVisualLods({bytes,ratios,error})` 显式调用 `StaticVisualLods.js`，复用锁定 Three.js 发行中的 MeshoptSimplifier WASM；未新增 npm 依赖。
- 源 bytes 复制和 SHA-256；最多三档、下降比例、有限误差、锁定拓扑边界；按克隆文档编译，检查三角形模式、节点/材质/primitive 数量、场景 bounds 公差。拒绝骨骼、动画、morph 和非三角形输入；未获得更小三角数和字节数时返回 skipped，不伪造 LOD。
- 原件及当前 asset store 不被替换，输出独立 GLB 和 SHA-256。现阶段是离线视觉衍生 API，不自动注册/发布多档资源，不改变碰撞/关节。几何误差和 bounds 门禁不等于所有真实模型的视觉质量保证；需要继续增加真实资产集、感知质量与拓扑验证。

### 统一环境状态及创作能力
- `WorldTimeline` 继续为 simulation tick 驱动的唯一权威：兼容旧 clear/rain/snow + daylight，新增 fog/storm/dust、可选 wind（m/s）、precipitation、humidity、temperatureC、sunAzimuth/sunElevation（度）。每个 cue 是完整状态，未提供的可选字段不延续上次值。
- `environmentState()` 返回复制，cue/快照/事件深复制；reset/restore/rebase 发布独立状态通知，环境视觉 hook 不获得写入权。Native timeline 暴露只读 getter，SDK 类型同步。
- 荒星环境按 tick 计算最多 768 颗视觉天气粒子，消费风、降水和光照；目前 fog 仅为降低光照的表现档，温湿度为持久化观测参数，不改变热学求解或碰撞/导航。尚未引入 Quarks 或高阶体积大气。

## 验收证据

- 首轮 terrain + environment catalog + SceneProject：34 tests passed。
- 资产 LOD + 原有 asset compiler + glTF 扩展 + terrain：8 tests passed。
- 环境时间轴 + Native/MCP 保存 + Studio 设计契约 + 开放世界实验 + asset LOD：26 tests passed；typecheck 通过。
- `dev/scripts/benchmark-expansion.mjs` 可生成 [CPU 实测报告](v2-expansion-cpu-baseline-2026-11-30.json)。i5-12400F / Node 24.18.0；固定 seed=73、相机路径、20 次热态构建/清理、480 次视觉 CPU 更新、20 次热导航查询、10 次热 GLB 编译。报告明确工作树 dirty。
- 全量首跑发现固定步长桩的 tick 读取兼容问题；已改为从 SimulationSession 显式传入 step context，并补充 tick 传递断言。9 项针对性复测通过。
- 最终 `npm run check` 退出码 0（87.963 秒）：architecture、assets、world viability、typecheck、Vitest、Vite build 全部通过；480 个测试文件通过、1 个跳过，2423 个测试通过、4 个跳过、0 失败。默认 test 命令另排除 generated-cup-runtime-e2e.test.js；不将其计为已通过。构建仍有大 chunk 提示。`planning:validate` 1195 条任务，`git diff --check` 通过。
- 真实 PC2 RTX4060 帧耗时、GPU memory、独立浏览器全套、完整依赖发布版本验证仍未完成，不能将 BASE 标为 DONE。原完整发布门禁保持。

## WorldPartition 增量 · 2026-11-30

- `modules/rendering/VisualChunkResidency.js` 是仅管理视觉资源的区块驻留控制器。以稳定 ID、距离优先级和迟滞保留区选择目标，默认 48m 半径、12m 迟滞、24 个驻留区块、256 KiB 实例缓冲预算、2 个异步在途、每次更新最多启动 4 个。预算计入未结束的请求；迟到结果必须销毁。异常资源拒绝、显式 retry、离开范围后重新申请；释放失败时停止继续分配。
- 荒星边境默认延迟创建晶石实例，按摄像机分块加载和卸载；共享几何与材质由环境最终释放，区块仅释放自己持有的实例缓冲。地表 64 个低成本区块及完整碰撞/导航代理始终保留，视觉不改变物理、导航、语义或存档。专有装饰根排除在 StyleSystem 材质事务之外，避免记录已卸载网格；其材质保持环境自有风格。headless 默认无装饰驻留；`streaming:false` 只用于全量对照。普通/创作相机与静态截图接入 RenderingSystem，替换式创作场景不更新后台世界。
- [驻留 CPU 对照](v2-expansion-residency-baseline-2026-11-30.json) 与 `dev/scripts/benchmark-visual-residency.mjs`：固定 152 采样路径（含快速跳转），两组各 21 次创建销毁、20 次热态统计。峰值 64→24 区块、2261→843 逻辑实例、578816→215808 字节预算；创建 P95 12.842→4.194ms、相机 CPU 更新 P95 .017→.129ms、清理 P95 .277→.082ms。缓冲预算只估算实例矩阵 CPU/名义 GPU payload，不包括地表、共享资产、驱动实际显存。
- 故障注入：取消信号被忽略、异步迟到、离开后重新进入同 ID、关闭后回调、超预算、失败重试及释放错误 fail-closed；真实 Rapier/Recast 跨区、同 seed 实例重载、共享资源释放与相机切换通过。65 项专项通过；`npm run check` exit 0，2432 passed / 4 skipped，481 files passed / 1 skipped，构建成功（既有大 chunk 提示）。最终审查补充 StyleSystem 隔离标记后，36 项针对性测试和生产构建再次通过。
- PC2 Playwright 扩展实际浏览器：独立本地端口 15185、Studio WebGPU ready（1016×597 canvas），纪念大厅→荒星→遗迹庭院→荒星四次切换均 ready、canvas=1，荒星实体 1/1；测试未启动 MCP Bridge 39015 和健康服务 8789，11 条连接拒绝错误均来自这两处。独立浏览器上下文不受支持，使用新测试标签页；已关闭该标签页并停止专用 Vite。未测真实 GPU 帧耗时/显存，未跑完整浏览器套件。
- 当前仅本地程序化装饰的实际分区驻留；支持可取消异步 provider 契约并做故障注入，但未接远端 GLB/3D Tiles 下载、解码/上传独立队列、实际 GPU 预算、动态导航 tile rebuild 或地形可视高精度资源流式加载。WORLD/BASE 综合验收仍不标记 DONE，未新增依赖、未提交推送。

## 远程视觉资产流式加载与架构收敛 · 2026-11-30

- 上一阶段本地三笔提交：`4147e41`（规划研究与基准）、`902958b`（静态资产 LOD）、`46403d5`（荒星天气及驻留）。远端 main 已新增 14 笔提交，含生成地形 Meshopt/LOD、独立碰撞、导航文件分块及十万植被 RTX 4060 实测；合并 `731185f` 保留两边成果，不覆盖远端历史。
- 统一 `modules/rendering/spatial/VisualChunkStream.js` 生命周期、预算、并发、取消与释放；`VisualChunkResidency.js` 仅为程序化距离选择适配。生成世界按 bounds/LOD/预算选择，预留两档驻留额度，保持旧可见 level 至新 level 提交。
- `VisualChunkSource.js` 实现 HTTP 逐块有界读取、30 秒超时、可选 SHA-256 与长度强校验、嵌入式 GLB 解码膨胀预检、静态几何范围。共享校验抽取至 `foundation/EmbeddedGLB.js`，AssetInputContracts 保留原导出，不放松跨模块边界。旧清单缺省兼容；生产清单可设置 requireIntegrity。PLY 输入及解码后预算有效，但尚缺等价预检；不宣称覆盖实际 GPU/临时解码峰值。
- `tests/world/generated-remote-visual-chunks.test.js` 实际 loopback HTTP 传输 Meshopt GLB：加载世界时不下载视觉块、切换 LOD、错哈希拒绝、慢连接取消、碰撞与导航保持；另外测试 Content-Length、chunked body 超限、GLB 解码膨胀及外部 URI。31 项集成/资产/渲染专项通过；此前 17 项统一核心专项、20 项生成世界/导航专项及 architecture:validate 通过。
- 合并后完整 `npm run check` 通过（87.291 秒）：2447 个测试通过、4 个跳过、0 失败；488 个测试文件通过、1 个跳过，生产构建成功（既有大 chunk 警告）。默认排除 generated-cup-runtime-e2e.test.js 的规则不变。
- 远端原有 `docs/evidence/visual-chunk-stream-rtx4060.json` 是程序化植被硬件实测，不代表本轮远程 GLB GPU 性能。真实远程 CDN 性能、独立下载/解码/upload 分段队列、3D Tiles、动态导航 Dirty Tile 原子替换、植被和硬件完整验收仍待推进。未新增 npm 依赖；BASE/WORLD 综合门禁保留。

## Recast 静态导航增量重建 · 2026-11-30

- 基于 origin/main `47fdc21`，复用锁定 Recast 0.44.0 API。新增 `modules/navigation/StaticTileCache.js`，对大场景精确分桶并比较三角顶点坐标序列；脏区含边界缓冲，压缩层复用，独立 Detour 组装成功后按 epoch/revision 发布。小于 64 格或超容量使用既有完整生成器，不兼容网格使用全量重建。首次全量回归暴露 3 项小型室内路径/交互兼容问题（magic-cabin 楼梯和柜内取杯、agent multi-step），将默认启用门槛从 16 提升至 64 格保留旧网格行为，5 个相关文件 33 项复测通过。未引入依赖或私有二进制格式。
- `NavigationSystem` 合并并发构建，dirty/stale 结果不作为当前查询；`LocomotionSystem` 执行前验证 buildVersion、过期路径停止并有界重规划、请求替换/取消/删除后拒绝迟到结果。真实 Recast 专项覆盖移除/移动墙体、相同几何零栅格化、跨区路径与独立完整构建一致、构建取消、动态障碍重同步及跨世界隔离；39 项相关专项通过（含本轮新增角色竞态）。
- [12 轮 CPU 对照](v2-expansion-navigation-baseline-2026-11-30.json)，固定 96m、32,780 三角面：400 格中 10 格重建、390 格复用，移动 P50 159.890→36.363ms、P95 175.227→63.493ms；首次 P50 152.120→110.014ms、不变 P50 158.532→27.517ms。初版 Windows timer 让出任务导致耗时反增，改为 scheduler.yield/setImmediate/MessageChannel 后复测获得提升。
- PC2 Playwright 扩展真实 Chromium 158 浏览器后端模块烟雾（独立端口 15186）：scheduler.yield 可用，48m 场景 100 格首次构建，移动墙后 10 格重建/90 格复用，路径长度 31.24→30m；再次相同几何 0 格重建；资源销毁正常。该测试不是完整 Studio 浏览器套件。
- 最终 `npm run check` 退出码 0（88.487 秒）：2455 tests passed / 4 skipped / 0 failed，489 files passed / 1 skipped，生产构建成功（既有大 chunk 提示）；默认 generated-cup-runtime-e2e.test.js 排除项不变，planning:validate 1195 条及 git diff --check 通过。
- 仍扫描输入并重新装配全部 Detour tiles，当前分批让出主线程而非独立 Worker；尚无原位压缩层替换、WASM 峰值、浏览器长任务和大规模复杂多层地形基线。整体 BASE/WORLD 与发布门禁仍保留。

## 独立浏览器导航 Worker · 2026-11-30

- 基于 origin/main `9522805`。分离 `StaticTileCache.js` 的栅格化与 Detour 装配，新增 `StaticTileWorker.js` / `StaticTileWorkerClient.js`：每个符合条件的世界按需启动一个 Worker，几何合并、分桶、精确比较及脏区压缩层生成卸载到独立线程；使用独立 TypedArray 快照和 transfer list，Worker 仅持有几何比较状态，主线程按成功发布 token 重用未变化的压缩层。保持 64 格门槛、Node/headless 本地路径及原有查询 API，无新依赖。
- 世界 revision 失效、重复构建或 clear/dispose 时取消在途计算；30s 超时、消息异常、错误结果拒绝发布并终止 Worker。实际浏览器 100 格首次、移动 10 格、不变 0 格；在途取消后旧查询保留、重新初始化后完整构建成功。40 项既有导航相关专项和 10 项 Worker/静态增量专项通过（有重叠）；Vite build 通过。SDK 初版 Rolldown 多 chunk/file 冲突修复为单文件 Worker，独立 engine snapshot 构建成功，浏览器直接加载产物得到 100 格、12769 字节。
- 最终 `npm run check` 退出码 0（85.266 秒）：2460 tests passed / 4 skipped / 0 failed，490 files passed / 1 skipped，生产构建成功（既有大 chunk 提示）；默认 generated-cup-runtime-e2e.test.js 排除项不变，planning:validate 1195 条及 git diff --check 通过。
- [8 轮真实 Chromium 对照](v2-expansion-navigation-worker-browser-baseline-2026-11-30.json)：96m、32780 三角面、400 格，局部编辑最大 rAF 间隔 P95 27.6→5.8ms，首次 22.2→5.9ms、不变 22.3→5.7ms；端到端 P50 分别为首次 109.8→171.7ms、编辑 29.6→33.7ms、不变 19.9→40.6ms。两组均无 ≥50ms Long Task 记录。测试为可见独立标签页，非复杂世界 GPU 帧基准；冷启动与消息传输开销真实存在。主线程仍做几何提取、预判和副本复制，以及完整 Detour 组装；WASM 实际峰值、复杂多层世界、GPU 负载综合验收待推进。

## 视觉资产分阶段加载与首次绘制准入 · 2026-11-30

- 基于 origin/main `84e0b35`。保留 VisualChunkStream 作为统一驻留所有者，新增 VisualChunkPipeline 独立下载/解码许可、编码缓冲预算与有界在途任务。旧 concurrency 清单兼容；默认下载 2、解码 1；取消未结束的 provider 保留许可/字节至真实 settle，迟到几何释放，释放失败闭锁。已知长度 HTTP 直接填充最终缓冲；未知长度仍有界读取并校验。
- GeneratedVisualChunks 在真实 Runtime renderer 下先隐藏新解码 mesh，按 active camera 视锥与距离、每帧首绘制数量（默认 2）及估计几何字节（默认 16 MiB）准入。单个合法超预算 chunk 独占一帧，明确计数。旧 LOD 资源保留至新 mesh 的当前 renderer onAfterRender 回调后再释放。headless 附件兼容；诊断 pipeline 和 presentation 分别显示编码预算、阶段、等待首绘制与实际回调。无新增依赖。
- 37 项原相关测试、10 项阶段/取消/远程 HTTP/LOD 专项通过；最终 `npm run check` 退出码 0（84.027 秒），2466 tests passed / 4 skipped / 0 failed，491 files passed / 1 skipped，生产构建通过（既有大 chunk 警告；默认 generated-cup-runtime-e2e.test.js 排除项不变）。
- [真实 WebGPU 对照](v2-expansion-visual-pipeline-browser-baseline-2026-11-30.json)：PC2 Chromium 158，WebGPURenderer backend webgpu 无回退，960×540，12 个同源 HTTP GLB，393216 三角面，8760404 编码字节。每组预热一次，3 轮交替测量；先在视锥外完成解码，再转向。burst 每帧 12 块、1 帧，bounded 每帧 2 块、6 帧全部首绘制；峰值估算几何上传字节 8749440→1458240（-83.33%），三个样本最大 CPU render 调用时长的中位数 4.2→2.3ms，非 GPU fence 时间。下载峰值 4、解码 1、编码峰值 3650172 / 6291456 字节；所有试验正常回收，驻留及编码预算归零。WebGLRenderer/WebGL2 另测 1 轮同样 12→2 块、1→6 帧且释放成功。
- 当前 GLTF/PLY 解码尚未卸载至独立 Worker；首次绘制准入不是独立底层 GPU copy queue，不保证 GPU fence 或驱动显存预算。预算不覆盖解码临时分配及浏览器网络栈；真实 CDN、跨世界内容寻址缓存、3D Tiles 与复杂完整硬件场景仍未验收。Still 捕捉当前可见内容，不保证未加载细节。

## 独立视觉解码 Worker 与内容寻址缓存 · 2026-11-30

- 初始基于 `7dc6940`，实施过程中共享工作区其他任务独立提交推送 `efadf8e`（KayKit 骑士与动画）。最终浏览器复测与回归以该 HEAD 为基础，只暂存本轮文件。提取 GeneratedMeshLoader 复用原 loader；新增 VisualDecodePacket、VisualDecodeClient/Worker、VisualPlyPreflight。支持 Worker 的浏览器默认按 decodeConcurrency 创建 bounded producer，首下载启动预热；实际解码、几何规范化与验证、包围体计算卸载，输入/输出采用 transfer list；取消/超时/错误终止，不发布迟到结果，Node/headless 同契约本地路径。PLY 增加头部、元素、三角/四边形列表及索引前置检查，GLB 增加场景根与 Meshopt 元数据校验。
- VisualContentCache 使用 hash:length 作为 immutable encoded content key，浏览器默认启用、Node 默认关闭。64MiB（resident + 共享在途 reservation）、256 条 LRU、8 并发共享 fetch/32 订阅者；独立消费者副本，单订阅取消隔离，最后一人取消才 abort；资源/哈希错误不缓存，饱和绕过且服从既有每世界队列。未增加依赖、未共享可变 GPU/Three 资源、未持久化。
- 首轮全量 check 在新骑士提交的 Node world:viability 阶段遇到 ERR_INVALID_URL。初步 loader 代理修复后 viability 通过，但第二轮 11 项保存/恢复与 SDK 集成测试暴露同一资产身份问题：内置 agent 被改成外部 GLB，导出错误要求远程资源字节。最终恢复 canonical builtin://agent/source.kind=builtin，将浏览器 GLB 独立为 builtinVisualSources，保留模型文件、标签、动画和 HoldAnchor/碰撞契约；headless 使用原有 factory。资产校验仍扫描骑士及柜子 GLB。25 项相关集成专项通过；真实浏览器加载骑士验证 6 个蒙皮网格、5 个动画片段（Idle、Interact、PickUp、Running_A、Walking_A）。独立 engine snapshot 的 VisualDecodeWorker.js 实际 Chromium HTTP 200，Meshopt 三角返回 position/normal 各 9 个分量和正确包围球。
- 34 项既有相关回归和架构检查通过，17 项专项含真实 HTTP 镜像共用、缓存污染/转移、LRU、取消保留预算、Worker 启动/复用/超时/迟到 packet、真实 Meshopt 与 ASCII/二进制 PLY；实际 Chromium WebGPU 烟雾保留 12→2 首绘制门禁。
- 最终 `npm run check` 退出码 0（88.437 秒）：2477 tests passed / 4 skipped / 0 failed，493 files passed / 1 skipped；资产校验、world viability、类型检查及生产构建通过（既有大 chunk 警告，默认 generated-cup-runtime-e2e.test.js 排除项不变）。独立 SDK snapshot 构建成功并实际 Chromium 验证。
- [实际 WebGPU 五轮](v2-expansion-visual-decode-cache-browser-baseline-2026-11-30.json)，12 GLB、393216 三角面：最大 rAF 间隔 P95 27.8→5.7ms、加载 P50 105.5→172.4ms、主线程解码 60→0，两组无 ≥50ms Long Task。两次不同 URL 世界加载细节 fetch 12→0，12 缓存命中，避免重复请求 8760404 B，单次 161.3→149.9ms；真实 Meshopt/PLY Worker 取消、重新创建、释放通过。Worker 明显减少主线程阻塞，但端到端开销增加；本地同源实验非 CDN/真实完整世界 GPU/WASM 峰值证明。

## 显式 3D Tiles 与自然生态世界 · 2026-11-30

- 基于 origin/main `dd1b275`。新增 VisualTileset/VisualTileCut：OGC 1.1 显式本地静态 GLB REPLACE、box/sphere、累计仿射变换、SSE、视锥、完整树切面及预算；拒绝不支持的格式/坐标/层级。复用现有下载、解码 Worker、缓存、驻留、首绘制门禁；根先发布、候选整组静默首绘制后原子替换，子节点失败保留旧 cut。新增显式 replaceBaseVisual 仅隐藏代理材质，保存导航 Mesh.visible/几何，关闭恢复；默认保留基础视觉。
- 新内置 mistwood-sanctuary（雾隐森境 · 古林遗迹）：144×144m、144地形块、1201真实树干代理、5684永久树木视觉实例、103680林下候选/98798有效植物。分布/物种/颜色/LOD 确定，通行小径及双支撑石环，草蕨花独立驻留，不伪造传送能力/生长动物行为。默认世界不变；无新依赖。
- 11 项层级、真实 HTTP 子节点失败回退/原子粗化/基础材质替换和 4 项森林专项通过；真实默认 Rapier 树干碰撞、Recast 60m 路径，完全卸载林下视觉后路径及 build 不变，存档重开通过；41 项目录/契约专项、15 项既有视觉相关回归通过。
- [3D Tiles 实际 WebGPU](v2-expansion-tileset-browser-baseline-2026-11-30.json)：PC2 Chromium158，NVIDIA Lovelace adapter，1080p，21 GLB/135808三角面/3359848B，三轮 1→16→1，独立基准中位 96.0/159.8/12.7ms；正式全覆盖代理视觉开关三轮复验 95.5/146.7/12.4ms，1/16/0实际 GLB fetch，峰值17 resident、8 pending、20004616B预留，首绘制≤2/帧，全释放。初始实验机位/SSE 导致合法混合 cut，调整固定对照机位与阈值后验证完整替换。
- [森林实际 WebGPU](v2-expansion-mistwood-browser-baseline-2026-11-30.json)：相同1080p/预热/每组3×180帧，eager→streamed peak 144→24、估算缓冲30034592→5129696B、创建中位247.4→17.4ms、draw calls P95 137→116、rAF P95均约5.7ms；流式 CPU update P95 3.4–3.6ms（eager 0.2ms），CPU submit P95 1.1–1.3ms（eager 1.4–1.7ms），每轮140/116 loads/evicts，释放为0。真实 Studio 就绪/WebGPU/1 Canvas/1 agent，生成 960×540 WebP（27502B、stdev79.8，headless SwiftShader WebGL2）。控制台仅观察到未运行的 MCP bridge/health 和插件连接错误，非渲染错误。
- 最终 `npm run check` 退出码 0（86.606 秒）：2492 tests passed / 4 skipped / 0 failed，495 files passed / 1 skipped；资产校验、world viability、类型检查和生产构建通过（既有大 chunk 警告；默认 generated-cup-runtime-e2e.test.js 排除项不变）；planning:validate 1195 条、git diff --check 通过。
- 保持整体里程碑未完成：不支持隐式/外部 tileset、ADD、地理坐标/旧 binary 容器、纹理 tile；此次同源 HTTP 和实例缓冲估算非 CDN、GPU fence、驱动 VRAM/WASM 峰值或复杂真实外部数据集认证。生态是静态程序化环境和视觉光照响应；无生态反馈。石环不是传送门机制。

## 下一批工作（未完成）

| 里程碑 | 剩余关键能力 |
|---|---|
| V2-EXP-BASE | Ego Lite 实际硬件渲染性能/冷启动基线、第三方稳定版本/许可与依赖 POC |
| V2-EXP-WORLD | 远程 GLB 驻留、独立下载/解码队列、渲染首绘制准入、分块导航/增量重建/导航 Worker 已实现；独立解码 Worker 与 realm-local 内容寻址缓存已实现；显式本地 3D Tiles 与程序化森林已实现；继续真实 CDN 与 GPU/WASM 峰值验收、真实外部 tileset 兼容、资产衍生持久化（跨标签页缓存按需） |
| V2-EXP-CREATIVE | 可选 Quarks/大气、Prefab、关键帧编辑与轨道、专业 Studio 工作区、跨渲染后端性能验证 |
| V2-EXP-ACTOR | 感知范围/遮挡、角色控制、NPC/Crowd、传送门和本地多角色仲裁 |
| V2-EXP-BENCH | 复用现有开放世界实验，运行多类真实 Creator/Explorer/Evaluator episode、恢复和负例 |
| V2-EXP-RELEASE | 原 V2-PR-09、完整发布与硬件浏览器验收 |
| V2-EXP-ADVANCED | 科学电路、车辆、软体、多人、XR 等按需求独立设计 |

不降低任何整体里程碑验收标准。未安装新依赖、未发布版本；实际功能验收范围与报告一致。

## 多智能体正确性第一阶段

- 基于 6090bdd 和本地未提交的多智能体实现快照，在独立工作树修复；原工作区未改动。
- Agent 数量上限在异步实例化后的同步发布边界重新校验，失败清理本次资源。
- 定向感知直接查询目标，区分距离、视场、遮挡与不可用；附近感知报告检查数量和截断状态。物理射线仅证明物理视线，不代表渲染可见性。
- 同一 actor 同时只能持有一项交互预约，预约绑定 actor/target 身份；释放幂等，异步操作验证预约有效性。接入拾取、关节、放置、物理操控与常见底层交互入口。
- 角色避障使用统一 tick 快照、稳定执行顺序、身体缩放及垂直重叠过滤。64 个角色上限下采用有界扫描。
- 专项回归 36/36；npm run check 通过：仓库架构、资产、世界可用性、类型、499 个测试文件（2509 通过、4 跳过、0 失败）、Vite 构建。默认测试命令排除 generated-cup-runtime-e2e.test.js，构建仍有既有大 chunk 警告。
- 本阶段未覆盖独立浏览器多角色硬件验收、真实人群导航性能、附近感知共享空间索引、所有 Native/affordance 入口与多智能体历史事务并发；不将 V2-EXP-ACTOR 标为 DONE。

## 多智能体空间查询与显式传送门 · 第二阶段

- 保留单角色原有直接查询路径，SpatialSystem 提供短生命周期共享中心点快照；大批量查询选择跨度最大的轴排序，以二分缩小候选范围，随后执行精确三维距离判断。不维护跨 Tick 陈旧缓存。observeAgents 限 16 角色与总 512 条返回预算，每个角色独立视场及射线验证。
- [CPU 感知基准](v2-expansion-perception-batch-baseline-2026-11-30.json)：i5-12400F / Node 24.18.0，2016 对象 / 16 角色，5 次预热、15 轮交替测量；逐角色 P50 66.986ms、P95 106.251ms，批量 P50 6.069ms、P95 7.265ms，结果一致。射线为无命中测试桩，非完整物理/GPU 加速证据。
- 真实 Rapier/Recast 两角色相向运动抵达目标且无明显身体重叠；真实物理墙遮挡及删除后可见性恢复通过。暂不宣称多人拥挤场景或浏览器硬件性能已验收。
- 新增 WorldPortalSystem：有界显式定向环境链接；入口距离、射线、角色空手及空闲、当前 NavMesh 出口、支撑射线和实际身体碰撞验证。Runtime 事务发布位姿并重置 kinematic next pose；成功回执明确 movement=portal / walked=false。断开岛屿普通导航不可达、双向传送、占用出口、离网、超距、预约冲突、撤销重做及下一物理 Tick 验收通过。
- 雾隐森境现有北侧石环与中央空地加入双向门及独立视觉标志，不增加物理障碍；真实默认尺度森林双向穿越通过。listPortals、traversePortal、observeAgents 经 SkillRegistry 接入。传送门回执独立判定物理验证状态。尚无 Studio 专属交互面板、公共 Scene SDK 或远程 Headless MCP allowlist/模板接入；不自动把传送门加入 Recast 路线，也不支持跨 Runtime 迁移或持物穿越。
- 专项 31/31；完整 npm run check exit 0，502 个测试文件通过、2518 tests passed、4 skipped（原生成 E2E 仍排除）、Vite build 成功（既有大 chunk 提示）。随后补充回执分类及技能调用覆盖，37 项针对性复测和类型检查再次通过。未降低里程碑门禁。

## 具身感知与传送门公共接口 · 第三阶段

- SceneFacade 完整观察与 editorView 暴露 portals，observeAgents 采用统一的 Zod 预算验证。Scene Job action=portal 共用事务和物理回执；等待异步导航期间取消不会提交位姿，取消不会批量停止其他角色的动作，已完成的提交不被迟到取消改写。
- Engine SDK 类型声明、可信原生 Three.js host 和 Code Project factory 支持显式 portals。MCP scene_perception 复用 Scene 查询和现有所有权/项目绑定；scene_interact 支持 portal Job，未开放任意坐标瞬移。现代及旧 MCP 目录均为 52 项；HTTP 实测批量感知、传送、幂等和会话隔离通过。默认远程纪念大厅没有门。
- Studio 普通世界与代码世界共用 PortalPanel、EditorCommandQueue、ActionController；入口导航、方向选择、穿越、取消和验证反馈均通过已有接口。PC2 playwright-extension 真实浏览器进入默认雾隐森境：WebGPU ready、1 Canvas；初始选择远端入口被 PORTAL_OUT_OF_REACH 拒绝；中央空地→石环后距原入口 44.72m，石环入口距离 0.08m；返回后距石环入口 44.70m；两次都显示物理状态已验证。鼠标点击等待超时，实际验收使用 DOM 事件触发真实 Studio 控件；本地未启动 MCP 自动连接和 health 服务，存在相应连接拒绝控制台消息；不宣称全部浏览器测试无误。
- 6 文件专项 49/49，新增协议工具后修正 2 个旧目录计数断言并重新全量执行。最终 npm run check exit 0，502 个测试文件通过、2521 tests passed、4 skipped（默认排除生成 E2E），架构/资产/真实世界/类型/Vite build 通过，既有大 chunk 警告。未安装新依赖，未修改原 main 工作区。
- Prefab、动画轨道、自动跨门寻路、持物穿越、跨 Runtime、多角色真实拥挤场景及发布验收仍待实施；不降低 V2-EXP-ACTOR 或 CREATIVE 门禁。

## Prefab 受管场景组合 · 第四阶段

- 新增 ScenePrefab v1 引用型文档：最多 32 个受管成员，局部位姿、稳定成员 ID、builtin 或 content-addressed asset 引用；捕获默认以首成员位置为原点，拒绝活动交互/持有/休眠对象及不支持的资产引用。
- 实例化预检全部成员、资产准入、重复/冲突 ID、覆盖、坐标和世界版本；统一根变换与成员局部变换组合；复用 WorldRuntime.mutate、SceneGraph batch、CommandHistory、RequestWindow。任何成员失败回滚整组物理与场景状态，成功只产生一条历史及一次 revision。不同实例独立，不复制旧运行状态、验证回执和执行中的任务。此为事务回滚原子性，不承诺每个异步成员创建期间渲染或事件观察完全隔离。
- SceneFacade.prefab、Engine SDK、scene_prefab MCP（支持 HTTP headless 和已授权 Studio live bridge；工具总数 53）共享相同入口。Studio 普通世界与 Code Project 面板可捕获、导入/下载 JSON、按坐标实例化，整组撤销重做。模板不嵌入二进制资产；跨世界时目标资产必须已安装，远程 headless 复用既有 published asset attach 机制。不存在隐藏的模板全局数据库。
- 专项验证覆盖局部变换组合、冲突及过期版本、幂等、第二成员故障完整回滚（含物理和 revision）、不同世界实例独立、ScenePackage 保存恢复、生成资产依赖；真实 HTTP MCP、所有权隔离、Studio bridge、历史操作通过。早期 HTTP 测试使用 headless 模板未注册的 chair，改为已注册 table，未放宽生产资产约束。
- PC2 真实浏览器 WebGPU 雾隐森境，DOM 事件操作 Studio：捕获 agent_01 并在 X=3 实例化；再次捕获 2 个角色并在 X=6 实例化，场景 4 个角色；切换编辑后整组撤销 4→2，重做 2→4，均保持 1 Canvas、WebGPU ready。控制台存在未启动本地 MCP auto-register 与 health 服务连接拒绝，未见 Prefab 运行异常。未实测 GUI 文件下载/上传、浏览器存档恢复及 Code Project 面板实际交互，存档恢复有真实 Runtime 回归。
- 最终 npm run check exit 0：504 个测试文件通过、2528 tests passed、4 skipped，架构/资产/真实世界/类型/Vite build 均通过，既有大 chunk 提示。未新增第三方依赖，未覆盖 main 的未提交修改。
- 当前模板是显式复制，不是长期链接的 Prefab 实例树；嵌套模板、版本升级 diff/冲突、原生 Three.js 节点图捕获、模板资源包自包含、关键帧/NPC/自动跨门导航仍待后续设计和验收，不降低 V2-EXP-CREATIVE 门禁。

## 世界时间轴与关键帧 · 第五阶段

- WorldTimeline 继续拥有世界固定 60 Hz simulation tick、离散天气/声音 cue 和快照；WorldKeyframes 只作为其有界轨道传输与采样模块，不新增定时渲染循环。最多 32 轨、每轨 128 帧、总计 1024 帧、最长 216000 tick（60 Hz 下 1 小时）。严格递增且首帧 0；轨道 ID 与目标不重复。
- 环境完整状态轨道支持线性、smoothstep、阶跃，天气枚举在边界离散切换，日光/风场/降水/湿度/温度/太阳高度数值插值，太阳方位走最短圆弧；可选字段只在双端存在时插值。与旧环境 cue 明确互斥，声音 cue 保留。无环境视觉适配器的世界仍可观察语义状态。
- visualTransform 只针对活跃受管、无物理注册、无热学状态、非 Agent 且没有自身骨骼/GLB 动画的 visual asset，位置和统一缩放插值、四元数 slerp。物理刚体和 native host 不受关键帧写入；删除/停用自动移除目标轨道，撤销恢复。跳转只是采样，不回放或倒退物理时间。
- replace/seek/play/pause 共用 Scene 生命周期、请求窗口、世界 revision 与 history transaction；自动采样不为每帧创建历史记录，不在 Runtime mutation 中推进；失败恢复前一次视觉/环境采样，回滚失败隔离世界。轨道状态可随现有 SceneSerializer/ScenePackage 保存和恢复；旧 v1 时间轴不含轨道时保持兼容。
- SceneFacade.keyframes、SDK 类型、MCP scene_keyframes（工具总数 54）和 Studio live bridge 共享契约；headless play 后显式 step 1–600 ticks，实际推进固定步长世界模拟、非新历史编辑，末帧自动停止。Studio 普通/代码世界共用 KeyframePanel：JSON 草稿、天气样例、选中对象轨道样例、轨道标记、播放头和显式 seek，编辑保存提供 revision 防止覆盖陈旧草稿；轨道状态事件刷新，只有面板可见且播放时每 200ms 读取本地状态。
- 专项真实 Runtime 回归 6 项（含故障注入、轨道与物理权限、保存精确续播），HTTP MCP 及 live bridge 所有权和幂等通过。PC2 playwright-extension 打开雾隐森境 10 秒 smooth 天气示例，后台标签页 rAF 停止，使用 chrome-devtools bringToFront 恢复正常前台模拟：第 412 tick 约 6.87s、fog/daylight 59%；第 600 tick 正确停在 10.00s、clear/daylight 100%，WebGPU ready、1 Canvas。浏览器未验收视觉对象轨道或存档重开及 Code Project 面板；真实 Runtime 测试已覆盖视觉对象和保存恢复。浏览器 seek 追加尝试时页面面板不可用，未计为通过；真实 SDK/MCP seek 测试通过。辅助服务连接错误仍存在。
- 最终 npm run check exit 0：506 个测试文件通过，2535 tests passed、4 skipped，类型检查和 Vite build 通过，既有 chunk 大小告警。无新增第三方依赖，未覆盖主工作区。摄像机轨道、物理/骨骼动画创作、轨道拖拽编辑、多渲染后端专项测试、NPC/Benchmark 等仍未达到 CREATIVE 全部门禁。

## NPC 自主行为基础 · 第六阶段

- 新增 WorldNpcSystem，沿用世界 60 Hz 固定步长、现有 Recast/Rapier 导航与角色碰撞。支持 patrol、watch、follow，短期感知记忆、冷却和有限重试。每 tick 最多 4 次新决策，最多 8 个自主导航任务在途；轮转公平调度，不另设动画循环或依赖 LLM。
- 自主导航具有独立动作所有权；手动导航优先，角色删除、停用、场景恢复与 Runtime 销毁清除旧动作，避免迟到回执污染。
- 场景持久化保存 NPC 策略、巡逻游标、冷却、记忆与结果；恢复时重新规划尚未完成的路段，不承诺物理模拟逐帧一致。配置操作纳入世界事务与撤销/重做。
- SceneFacade / SDK / Studio Bridge / HTTP MCP 统一提供 npc 接口。MCP scene_npc 支持 status/set/remove/step，变更及推进需要 requestId，沿用身份隔离、预期版本与幂等保护。
- 新增 9 项专项测试全部通过，覆盖真实物理巡逻/跟随、保存恢复、感知记忆、手动接管、调度容量、迟到回执、非法状态及 HTTP 权限隔离。全量 npm run check 退出码 0（约 142 秒），架构、资产、世界可用性、类型、测试与生产构建通过；构建存在非阻塞的模块外部化与大 chunk 警告。新增第三方依赖 0。
- 当前 watch/follow 采用全向物理视线与有限距离查询，尚未模拟自然视锥/转头；尚未实现多角色任务分配、共享目标、跨门户自主规划、Studio 专用交互面板及浏览器 WebGPU 多角色压力验收。
