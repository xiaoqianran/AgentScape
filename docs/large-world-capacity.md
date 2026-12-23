# 大型世界改造：第一阶段基础与剩余工作

本次交付对象容量和分页基础，不是完整大型世界基础设施验收。World Document/Package v2、超过 64 MiB 的资源往返、资源流送与分块持久化尚未交付。旧包的内存保护没有删除，不能以此版本宣称支持任意规模的完整世界。

## 已实现的行为

- `ObjectStore.size` 直接读取 Map.size，O(1)，不复制对象列表。
- SceneFacade 创建及恢复不再检查世界对象总数；SceneProject v1、StarterProject v1 不再限制 32 个实体。
- `openScene` 将项目实体按 32 个操作分批交给既有 apply，保留单次请求约束和失败清理。
- `scene.observe({offset: 0, limit: 100})` 返回 `agentscape.scene-object-page`：objects、total、offset、nextOffset、revision。limit 为 1–1000，是返回页预算，不是世界总量。
- 分页不调用 store.list、全量关系图、演员列表或 affordance 计算。旧 `observe()` 返回结构和行为保持不变。
- 页码按当前插入顺序解释；并发修改后应重新开始遍历。这不是冻结快照，也不是空间索引。单页遍历 O(offset + limit)，输出分配与页大小相关；对象 state 自身的字节大小尚无独立预算。
- SDK 声明提供独立分页重载；MCP 原有接口保持不变，目前没有暴露新分页参数。

## 文件职责

| 文件 | 变化 |
| --- | --- |
| application/scene/SceneFacade.js | 去除总对象上限；对象分页；打开项目按请求批次处理 |
| application/scene/SceneProject.js | v1 解析允许超过 32 个对象，继续校验重复 ID |
| application/scene/StarterScene.js | Starter 对象数组取消 32 上限 |
| modules/world/runtime/ObjectStore.js | O(1) size 和有界输出 page |
| sdk/engine/src/index.d.ts | 分页请求和独立返回类型 |
| tests/integration/scene-scale.test.js | 逻辑记录规模、分页无全量调用、物理对象保存恢复及失败一致性 |
| dev/experiments/world/003-scene-capacity.mjs | 本机可重复运行的逻辑/物理分离基准 |

## 源码限制审计

| 层级 | 位置及现状 | 处理 |
| --- | --- | --- |
| 持久对象总量 | SceneFacade.maxObjects=32；两个 project schema.max(32) | 本次移除 |
| 单次 API | apply 32；verify/plan 32；请求缓存 256；任务 128 | 保留，与世界规模分开 |
| v1 文本解析 | SceneProject UTF-8 256 KiB；Starter.load 256 KiB | 保留同步 JSON 路径保护；已解析项目对象可超过该文本预算 |
| v1 资源集合 | SceneProject resolver 128 文件、单个 32 MiB、合计 64 MiB，逐个 slice | 待 v2 替代；不得直接解除后无限分配 |
| v1 完整包 | 32 资产、Base64 字符串 45 MiB、累计 64 MiB、JSON 输入 96 MiB | 待 v2 替代；同一资产多实体不受实体数量限制 |
| Studio | bindSceneControls 96 MiB 后 file.text/JSON.parse；下载 stringify/Blob；本地快照同步保存 | 仍为兼容路径，未接入流式服务 |
| 单资源处理 | ProgrammaticAssetBuilder 4 MiB 编译结果和尺寸校验；GeneratedWorldLoader 全量解码/合并几何 | 属于处理预算，不是世界总量；未放宽 |
| 编辑事务 | WorldRuntime.mutate 前后完整 snapshot；最多 100 条历史 | 仍随世界规模增长；需增量 journal/checkpoint |
| 关系图 | SceneGraph.rebuild 两两检查；每次编辑可触发 | 新分页避开；编辑与兼容全量 observe 尚存在瓶颈 |
| 运行资源 | 活跃物理、导航重建、环境自有几何和纹理 | 未实现独立常驻预算，不能用逻辑记录测试代替 |
| artifact 管线 | 已有 IncrementalSha256；MemoryArtifactByteStore.commit 拼接全部字节；IndexedDbArtifactStore.load getAll | 可复用哈希算法，不可把现有存储直接称为流式持久化 |
| MCP | world_observe 的 offset 最高 64、每页最多 50，均未放宽 | 已按页读取对象与相关边；仍按需刷新脏图。[实测与适用范围](../dev/benchmarks/headless-observe-page.md) |

圆明园自身的植被数量/纹理分辨率质量控制是活跃视觉预算，不是世界对象业务限制。本次没有添加任何世界内容专用存储判断，没有更改魔女小屋、城市街区、空白世界或物理注册语义。

## 下一阶段接口方向（尚未实现）

1. v2 主清单只包含版本、世界元数据、插件声明、实体块描述与资源描述；实体块按稳定 ID 保存变换、状态及引用。资源记录应包含稳定 ID、SHA-256、声明字节数、媒体格式/版本、依赖与位置。内容地址与实体身份分开。
2. 使用可随机访问的目录/文件提供者和逐块读写接口，事务暂存写入后发布根清单；支持取消、清理失败暂存和重新打开。必须先实现磁盘或 IndexedDB 分块后端，再宣称有界内存；清单自身也需要页预算。
3. Portable 模式逐个复制并校验引用资源，按哈希去重；Linked 模式仅写引用并要求宿主提供可验证的资源解析器。远端访问由宿主策略控制，不能任意跟随未验证 URL。
4. 统一服务负责 Inspect → Validate → Prepare → Preview → Commit。Prepare 不改变当前 Runtime 或资源引用；Commit 通过可回滚会话切换发布。未知插件、版本、缺失依赖、错误哈希/尺寸必须给出结构化诊断。
5. 第一版可只接收目录提供者，明确拒绝 ZIP；若增加 ZIP，必须在解压前拒绝路径穿越、大小写冲突、符号链接和危险文件，逐条限制解压字节及压缩比，不做无限展开。
6. 激活控制器使用同一 ObjectStore 的逻辑身份，分离实体存在与视觉/物理激活；资源租约按哈希共享、引用计数、显式卸载、取消、重试与内存统计。不能另造 ECS，也不能默认执行上传脚本。

v1 scene/project-bundle 继续按原格式读取。v2 必须独立版本分派；不能把 Base64 v1 写入器静默改成缺资源的 linked 文件。迁移需通过稳定 ID、变换、状态、哈希的跨进程往返，以及超过 64 MiB、多次开关、坏资源回滚等测试后才算完成。

## 验证与性能

性能原始数据见同目录 `large-world-capacity-results.json`，命令为 `node --expose-gc dev/experiments/world/003-scene-capacity.mjs`。这是单次本机微基准，非统计分位数。逻辑测试直接写入既有 ObjectStore，再通过真实 Facade 查询；不包含 apply 的历史快照、几何、物理或导航成本。物理测试使用未经裁剪的 Runtime、Rapier 和内置杯子。

实测环境：2026-11-06，PC2 Windows 10.0.26300 x64，i5-12400F（12 逻辑核），31.86 GiB 内存，Node v24.18.0，无渲染器。首轮未与仓库构建/测试并发。

| 实体类型 | 数量 | 创建/打开 ms | 首页面查询 ms | 遍历所有页 ms | 创建后 GC 堆 MiB | RSS MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 轻量逻辑记录 | 100 | 0.59 | 0.68 | 2.53 | 25.62 | 100.78 |
| 轻量逻辑记录 | 1,000 | 3.36 | 0.30 | 5.06 | 27.76 | 104.25 |
| 轻量逻辑记录 | 10,000 | 43.47 | 0.28 | 42.59 | 46.60 | 173.97 |
| 真实物理杯子 | 100 | 161.61 | 0.82 | 未单独测量 | 35.45 | 176.83 |
| 真实物理杯子（补充测量） | 1,000 | 46,688.54 | 2.91 | 单页包含全部 | 167.92 | 484.58 |

逻辑查询每页 100；物理查询一次返回全部 100 或 1,000。堆内存是整个进程的绝对值，不能当作单个资源大小。补充测量设置 `SCENE_PHYSICAL_COUNT=1000`，原始数据在 `large-world-capacity-physical-1000.json`；其中短暂并发了一次 4.58 秒的定向测试，不能视为严格独占机器的基准。物理数量从 100 增至 1,000 后打开时间显著恶化，不据此虚构 10,000 物理实体数据，也不把原因单独归结于硬件。

验证结果：

- `npm run check`：345 个测试文件通过，1,719 项通过、2 项跳过，类型检查和构建通过。
- `npm run sdk:verify`：独立安装、Worker、MCP 入口及新进程恢复通过。
- 关键浏览器：asset-import 1 项、starter 2 项、studio 5 项通过。中途服务重启打断了首轮浏览器进程；已单独重跑未完成的全部 Studio 用例，5/5 通过。
- 最后补充“100 实体导出包 → 关闭 → 打开包 → 比较所有实体状态/变换”的断言后，容量文件 5/5 再次通过。生产代码在完整 check 后未变化。
- 构建存在既有大 chunk、浏览器外部化和无效动态导入警告，未修改阈值或屏蔽 CI。

关闭后的 RSS 不保证立刻下降，WASM/JS 分配器可能保留内存；闭包仍可持有场景/历史。此基准不是资源无泄漏验收，GPU 内存也未测量。10,000 个完整物理对象尚未验证。超过 64 MiB 的新格式测试尚不存在，因此总任务验收未完成。

### 64 分块静态植被视觉基准

运行 `npm run dev`，在浏览器前台打开 `/dev/experiments/world/large-world-baseline.html`。固定 1920×1080 绘图缓冲区、种子 1 和相机环绕路线。64 个 InstancedMesh 共享几何与材质，共 100,000 个视觉实例。Three.js 按分块包围球进行视锥裁剪。该场景用于隔离渲染负载，未启用物理、导航或分块流送。

每次刷新重新创建场景，预热后记录 120 个帧间隔。页面下方 JSON 包含帧间隔、主线程 render 调用耗时的 P50/P95/P99/max，以及每帧 draw call 的最小和最大值。render 调用耗时不能用于推算 GPU 执行时间。比较时固定浏览器、图形后端、显卡和电源模式，独立刷新三轮并保留各轮 JSON。

2026-11-30 在 PC2 的有界面 Chromium 159、ANGLE D3D11、RTX 4060、Three.js r187 上测得以下基线（提交 f0b1b74）。三轮分别刷新同一标签页，单位 ms，保留一位小数。

| 轮次 | 帧间隔 P50 / P95 / P99 | 主线程 render P95 | draw calls/帧 |
| --- | --- | --- | --- |
| 1 | 5.6 / 5.7 / 5.7 | 0.4 | 44–48 |
| 2 | 5.6 / 5.7 / 5.7 | 0.3 | 44–48 |
| 3 | 5.6 / 5.6 / 5.7 | 0.3 | 44–48 |

同一入口添加 `?mode=stream` 可测近区模式，按相机到区块中心的距离排序，半径 96，每次更新最多启动两个加载。植被位置沿用全量模式的种子序列。报告额外记录常驻区块数、累计构建数和运行中释放数。远处植被会消失，因此对照时应同时看可视距离、常驻数和帧耗时。该入口测量内存中程序化植被的构建与卸载。

`?mode=retain` 使用相同加载半径 96，并把释放半径扩大到 112。缓冲带只保留已加载或正在加载的块，首次经过缓冲带不会触发构建。可与 stream 模式对照累计构建数及峰值常驻数。

生成世界的 v1 runtime/world.json 可通过可选字段 `artifacts.collision.path` 引用独立 GLB/PLY 三角网格，路径相对清单解析。直接调用 `loadGeneratedWorld` 时传 `collision`。代理与视觉地形共用坐标轴和单位变换，只用于创建碰撞体。导航继续读取 `artifacts.navigation`，省略碰撞代理的旧世界继续从环境网格生成碰撞体。GLB 地形、碰撞代理和导航网格均支持 EXT_meshopt_compression。

生成世界可以在清单内声明 `artifacts.visualChunks`。以下片段把近区细节挂到渲染场景，导航和物理仍从各自的网格读取数据。区块支持带顶点颜色的静态 GLB/PLY 几何；网格使用世界坐标。bounds 与原件使用相同坐标系和单位，半径单位为米。Headless 加载清单时不会请求视觉块。

```json
{
  "loadRadius": 96,
  "retainRadius": 112,
  "tiles": [
    { "id": "west-ridge", "path": "tiles/west.glb", "bounds": { "min": [-64, 0, 0], "max": [0, 24, 64] } }
  ]
}
```

运行 `node dev/experiments/asset/build-terrain-lods.mjs INPUT.glb OUTPUT_PARENT` 可为单个静态地形块离线生成三级视觉网格。输出父目录需已存在，每次创建独立子目录，LOD0 逐字节保留原件。LOD1/2 独立从原件生成，目标三角形比例为 50%/25%，锁定开放边界，实际数量、字节和 SHA-256 见 levels.json。初版接受既有嵌入式 GLB 输入预算内的无扩展、无动画、无蒙皮、无变形目标的三角网格；物理代理由清单单独指定。

每个块可选配 `"lods": [{"distance": 32, "path": "tiles/west-lod1.glb"}, {"distance": 64, "path": "tiles/west-lod2.glb"}]`。距离从相机到该块包围盒计算，按米严格递增。新级别加载期间继续显示已有级别；成功后切换并释放旧几何。没有 lods 的单网格清单继续工作。

`artifacts.navigation.tiles` 可列出多个带 path 的 GLB/PLY 文件，各块使用同一世界坐标。打开世界时每批并发读取两个，失败时清理已创建网格。全部读完后交给既有 Recast tile cache 统一建图，相邻地面能跨文件寻路。当前导航常驻，与相机驱动的视觉流送独立。

### 有界远程视觉区块

荒星程序化装饰与生成世界复用同一 `VisualChunkStream`，区别仅在区块选择和资源生成方式。生成世界的每个视觉 level 可提供 `bytes`（或等值 `byteLength`）与小写 64 位十六进制 `sha256`。建议生产清单设置 `requireIntegrity: true`，每个 tile 及其 lod 均须声明长度、哈希；旧清单默认 false，已有声明始终校验，不伪称缺失哈希的来源已通过完整性验证。

- `maxInputBytes` 默认/硬上限 32 MiB，逐块读取 HTTP body；超限立即取消，不退化为不受限的 arrayBuffer。清单长度或未编码 HTTP 长度已知时直接填充最终缓冲，避免完整分块集合与拼接缓冲同时驻留。默认下载超时 30 秒，跨区/关闭会传播取消信号。
- `maxResidentBytes` 默认 256 MiB（硬上限 512 MiB）；`maxChunkBytes` 默认 32 MiB（硬上限 128 MiB），计算为 geometry CPU buffer 与名义 GPU upload payload 之和，不等同于真实 VRAM。默认 `maxTiles=4`，最多 128，且 maxTiles × 2 × maxChunkBytes ≤ maxResidentBytes，为每块新旧 LOD 并存预留空间。
- `downloadConcurrency` 默认 2，最多 8（旧 `concurrency` 仍是默认别名）；`decodeConcurrency` 默认 1，最多 4。`maxEncodedBytes` 默认 min(256 MiB, maxInputBytes × 两阶段并发之和)，至少 maxInputBytes，硬上限 256 MiB。已声明长度按声明预留，未知长度按 maxInputBytes 预留，下载完按实际长度缩减，解码结束才释放。总在途数限制为 min(maxTiles × 2, downloadConcurrency + decodeConcurrency + 2)，同时服从 VisualChunkStream 的几何预算。优先消化已下载输入；取消未结束的任务继续占有许可及预算。加载按距离优先；外圈仅保留已有或在途 level。失败按进入周期记录，不每帧重试。
- GLB 细节块仅允许嵌入式静态三角几何、顶点颜色、Meshopt 及声明支持的几何扩展；拒绝外部 URI、图像/纹理、骨骼、动画、morph、GPU instancing 和解码前检测到的超大缓冲区或展开网格。GLB 进一步检查重复/非法场景根、Meshopt source 范围及 stride/mode。PLY 细节块在解码前限制 64 KiB 头、vertex/face 元素、标量类型、三角/四边形列表、索引及估计展开字节；支持 ASCII 和大小端二进制，拒绝任意其他元素/列表。基础地形、碰撞和导航加载沿用原路径。
- 下载/解码由 `VisualChunkPipeline` 调度，VisualChunkStream 继续独占驻留与场景资源。关闭后不挂载迟到结果，解码忽略取消时释放迟到几何；诊断 `generatedVisualResidency.pipeline` 提供阶段并发、排队、编码字节及峰值。视觉根不参与 StyleSystem 材质事务，不成为物理或导航权威。当前预算不覆盖浏览器网络栈、未知长度拼接、解码临时复制、WASM 堆或驱动实际分配。

真实本地 HTTP Meshopt 往返、LOD 交替、SHA-256 不匹配拒绝、慢连接取消、长度超限和 GLB 解码膨胀故障注入见 `tests/world/generated-remote-visual-chunks.test.js`。阶段重叠、编码预算、忽略取消的迟到输出释放及故障闭锁见 `tests/rendering/visual-chunk-pipeline.test.js`。

### 独立视觉解码 Worker 与内容寻址缓存

- `decodeWorker` 默认 true。浏览器支持 Worker 时，每个生成世界的视觉流按 decodeConcurrency 上限创建独立模块 Worker（默认 1，最多 4）；首个下载任务启动时按需预启动一个 Worker，避免无视觉请求的世界占用 Worker。GLB/Meshopt/PLY 的前置校验、原有 loader、几何合并、坐标变换、有限数值/索引检查及包围体计算在 Worker 内完成。通过 Transferable ArrayBuffer 转移独占输入副本和输出几何缓冲；主线程校验 packet 的类型、长度、属性名称和字节预算并包装 BufferGeometry，不再次扫描所有顶点。无需 Worker 的 Node/headless 或显式关闭时使用同一 packet 解码契约。共享 GeneratedMeshLoader 不改变基础地形/物理/导航装载。
- 在途取消或世界关闭终止对应 Worker 并拒绝迟到结果；30 秒超时、Worker 异常、消息/packet 错误均拒绝发布且终止 producer，不偷偷切换为主线程大规模解码。后续请求可创建新 Worker；空闲 Worker 随视觉流关闭。diagnostics.decoder 记录执行模式、worker 数、在途数、启动/终止和实测 decode/round-trip 时间。SDK 发布产物包含独立 VisualDecodeWorker.js。
- `contentCache` 默认浏览器开启，Node/headless 默认关闭（可显式启用）。仅缓存声明合法 SHA-256 与长度且已完整校验的 URL 原始字节，以 hash:length 为键；同 realm 的不同世界和不同镜像 URL 可复用。64 MiB 总预算含已缓存和共享在途预留、256 条 LRU、最多 8 个共享下载、每下载最多 32 个订阅者；饱和时保留原本每世界限制并绕过缓存，不新增无限队列。每个消费者得到独立字节副本，Worker 转移或修改不能影响其他订阅者。单订阅取消不影响其他订阅者，最后一个离开才中止共享网络请求，原预留直到真实 settle。失败或错误哈希不入缓存，本地 data 与缺少长度/哈希的来源仍独立读取校验。不共享可变几何/GPU 对象，不写 IndexedDB/磁盘，不跨标签页/进程/用户账户复用；共享诊断 `generatedVisualResidency.contentCache` 为当前 realm 全局统计而非单世界预算。
- 实测：运行 `node dev/experiments/world/create-visual-pipeline-fixture.mjs`，在可见浏览器打开 `/dev/experiments/world/visual-decode-cache-baseline.html`，执行 `window.runVisualDecodeCacheBaseline()`。PC2 Chromium 158 / WebGPU，12 GLB、393216 三角面、8760404 B，缓存关闭的五轮主线程/Worker 交替对照（每组一次预热）。最大 rAF 间隔 P95 27.8→5.7ms，加载 P50 105.5→172.4ms；主线程解码数 60→0，两组都没有 ≥50ms Long Task。额外两世界使用不同 URL 查询串，12→0 次细节 fetch、12 命中、避免重复请求 8760404 B；冷/热单次加载 161.3→149.9ms（含新 Worker 启动，非统计速度保证）。真实 Meshopt 与 PLY Worker、在途取消重试、首绘制及回收通过。原始数据 `planning/v2-expansion-visual-decode-cache-browser-baseline-2026-11-30.json`。
- 这是同源本地 HTTP、空视锥预解码与实际 WebGPU 首绘制实验；rAF 间隔衡量事件循环，不是 GPU 执行时间。Worker 提高响应性但该样本端到端较慢；未声明真实 CDN 带宽收益、GPU fence/显存、Worker/WASM 实际内存峰值或全部复杂场景验收。缓存只保留编码内容，重新打开世界仍独立解码。

### 渲染帧首次绘制准入

渲染 Runtime 传入实际 renderer 与当前活动 camera；新解码 mesh 先作为隐藏 resident，首次绘制时按视锥、距离、`maxFirstDrawsPerFrame`（默认 2，最多 16）及 `maxFirstDrawBytesPerFrame`（默认 16 MiB，最多 128 MiB）准入。估算上传量为几何属性和索引缓冲的去重 CPU 字节量。单个超字节门槛的合法 chunk 可独占一帧，避免永久饥饿，显式记录 oversizeFrames。只有当前 renderer 的 onAfterRender 确认首次绘制；新 LOD 先以禁用颜色与深度写入的方式进行首次绘制，旧 LOD 持续呈现；收到当前 renderer 绘制回调后，下一次更新才原子切换并释放旧级别。已绘制 mesh 不重复占用准入许可。相机转向预解码的场景仍限流；无 renderer 的直接调用保留旧附件语义。diagnostics 的 `presentation` 区分 resident 与 awaitingFirstDraw，ready 表示 CPU 驻留而非 GPU 完成。Still 仍捕捉当前可见内容，不保证补齐所有未加载细节。

Three.js 仍负责实际缓冲创建、shader 与驱动提交；这是首绘制准入而非独立底层 GPU copy queue 或 fence 完成证明。GPU reset、纹理上传、驱动显存和实际 GPU 执行时长未纳入预算。持久化/跨标签页缓存、完整地理空间 3D Tiles 数据集、远程 CDN 性能、复杂真实世界 GPU/WASM 峰值仍待推进；下文显式本地静态 3D Tiles 与森林硬件基准已验收。

复现实验：`node dev/experiments/world/create-visual-pipeline-fixture.mjs`，在可见浏览器标签页打开 `/dev/experiments/world/visual-pipeline-baseline.html`，执行 `window.runVisualPipelineBaseline()`。12 个不同位置真实 GLB、每块 32768 三角面，总计 393216。先在视锥外完成解码，再转向场景，对比一帧全部准入与每帧 2 块；先各预热一轮，再交替记录。 PC2 Chromium 158 实际 WebGPU 三轮：单帧首绘制 12→2 块，估算几何上传峰值 8749440→1458240 B，1→6 帧完整呈现；每轮最大 CPU render 调用时长的中位数 4.2→2.3 ms。编码峰值 3650172 B（预算 6291456 B），下载/解码实际峰值 4/1，全部回收。WebGL2 另测一轮同样满足数量门禁及回收。原始数据 `planning/v2-expansion-visual-pipeline-browser-baseline-2026-11-30.json`。同源本地 HTTP 有缓存影响；不代表 CDN 下载或实际 GPU 执行时间。

### 显式 3D Tiles 1.1 与完整替换组

生成世界 manifest v1 新增互斥的 `artifacts.visualTileset`（与 `artifacts.visualChunks` 只能选一个）。例如：

```json
{
  "schemaVersion": 1,
  "id": "local-terrain",
  "artifacts": {
    "environment": {"path": "proxy.glb"},
    "collision": {"path": "proxy.glb"},
    "visualTileset": {
      "path": "tileset.json",
      "format": "json",
      "replaceBaseVisual": true,
      "targetScreenSpaceError": 20,
      "loadRadius": 1200,
      "retainRadius": 1400,
      "maxTiles": 16,
      "maxChunkBytes": 2097152,
      "maxResidentBytes": 67108864,
      "maxFirstDrawsPerFrame": 2
    }
  }
}
```

- 这是 [OGC 3D Tiles 1.1](https://docs.ogc.org/cs/22-025r4/22-025r4.html) 的严格本地静态几何子集，不是通用 Cesium/ECEF renderer。单一显式树，根与每个节点必须有一个直接指向 HTTP(S) GLB 的 content.uri；继承 REPLACE、box/sphere、正行列式有限仿射 transform、米制局部 z-up。按父子矩阵累积，先 GLTFLoader 节点变换，再 glTF y-up→z-up、tile transform、运行时 z-up→y-up；基础网格仍按自己清单的坐标及单位转换。几何误差乘以保守缩放上界。声明的瓦片空间覆盖关系由源数据作者负责。
- JSON 限 4 MiB，16384 节点、16 层深、每节点最多 16 子节点，局部范围绝对值上限 1000000 m；GLB 延续既有静态几何、编码/解码字节门禁。拒绝 region/ECEF、隐式瓦片、外部 tileset 子树、ADD、多个 contents、b3dm/i3dm/pnts、纹理和复杂动画；只下载渐进候选 cut 所需的中间层与目标节点。相对 URI 基于提供的 tileset URL 解析（重定向改变目录时需要正确的绝对 URI）。`requireIntegrity:true` 时，tileset 自身需在 manifest 声明 bytes/sha256，每个 content.extras 需声明 bytes/sha256，复用原始内容缓存。
- `VisualTileCut` 用透视/正交投影、像素视口高度、保守视空间深度、视锥及 SSE（默认 4px，1–256px）选择完整树切面；按误差优先替换整个兄弟组，带滞回，最大 maxTiles。每个世界仍只有一个 VisualChunkStream 与同一阶段流水线；旧 active 和候选 cut 并存服从原预算 maxTiles×2×maxChunkBytes。根先发布；每个局部候选兄弟组全部 CPU 驻留且真实 renderer 首绘制确认后独立原子更新 active cut。候选以 colorWrite=false/depthWrite=false 预提交（不可见颜色/深度），必要时强制提交视锥外兄弟，避免只加载半组；每帧仍有数量/字节准入。失败或换视角时保留有效旧 cut，取消非保留请求。离开范围/关闭回收资源；headless 以 CPU 驻留为发布边界。
- `replaceBaseVisual` 默认 false，仅当瓦片覆盖整个基础代理时设 true：根发布前保留 base，发布后只隐藏 base 材质而不修改 Mesh.visible、碰撞或导航几何，卸载/关闭恢复。视觉瓦片不参与语义、物理、导航权威。诊断 hierarchy.active/candidate/published 可区分实际呈现与准备中。
- 历史全局 cut 版本实测（以下请求数与耗时不适用于本轮渐进实现）：`node dev/experiments/world/create-visual-tileset-fixture.mjs`，在可见浏览器打开 `/dev/experiments/world/tileset-forest-baseline.html`，执行 `window.runTilesetBaseline()`。PC2 Chromium 158，NVIDIA Lovelace WebGPU 1920×1080，三级 21 GLB、135808 三角面、3359848 B。三轮从 1→16→1 完整切换，初版独立隐藏 base 的中位耗时 96.0/159.8/12.7ms；正式全覆盖 base 替换开关复测三轮 95.5/146.7/12.4ms；每轮请求 1/16/0，最大同时驻留 17，最大估算几何预留 20004616 B，最大在途 8、每帧新绘制≤2，释放后预算归零。真实 HTTP 子瓦片失败保留旧父，故障解除并离开失败候选可重试。原始数据 `planning/v2-expansion-tileset-browser-baseline-2026-11-30.json`（含 fullCoverRetest）。不是 CDN 或 GPU fence 基准，未验收大地坐标/纹理数据集。

### 雾隐森境 · 古林遗迹

`mistwood-sanctuary` 是新增原生内置环境（默认仍为 suzhou-garden），144×144 米、12×12 区块，seed 2718，复用荒星的共享 Float32 地形格网/插值；相邻区块位置、法线、颜色一致。永久实例化树干与针叶/阔叶树冠，1201 树、5684 永久视觉实例；树干有持久圆柱 proxy，石环有两个支撑 proxy，地形 1 个 trimesh。导航使用同一组 nativeEnvironmentColliders，不依赖视角；草、蕨、花和高处石环为纯视觉细节，石环不是传送交互。小径与空地通过确定性分布生成，默认 103680 候选中 98798 株有效林下植物。

- `VisualChunkResidency` 复用统一 stream：每个 cell 按需生成相同种子/位置/颜色的实例，近景分种草/蕨/花、26m 粗模、68m 空模型，LOD 滞回；默认 radius 48m、retention 10m、最多 24 区块、8MiB 林下实例预留、每更新最多 2 个区块开始。按两级矩阵/颜色的 CPU+名义 GPU 字节估算（每株 304 B），共享几何、永久树木、地形及驱动内存不计入该预算。树干永久可见，避免卸载视觉造成隐形树干碰撞。天气状态调节光照，不模拟植物生长、动物、生态反馈或真实气候。固定目录环境以 ID 便携保存，非默认自定义种子参数尚无存档契约。
- 测试：地形边界、确定性、矩阵复现、逐 batch 释放、默认真实 Rapier 树干 raycast、Recast 60m 路径、全部林下视觉卸载后导航路径和 build 不变；SceneFacade 保存重开无预置家具。Studio 实际 WebGPU 进入就绪、单 canvas；生成 `public/previews/worlds/mistwood-sanctuary.webp`（960×540、27502 B，SwiftShader WebGL2 预览，像素标准差 79.8）。实机 Studio 控制台有未启动 MCP/health 端口和浏览器插件的连接失败，未观察到渲染错误。
- 硬件基准：同页执行 `window.runForestBaseline()`。1080p 实际 WebGPU，预热一轮、三轮交替，每轮 180 帧同一相机路径。eager/streamed 最大驻留 144→24，实例缓冲估算峰值 30034592→5129696 B（-82.9%），创建耗时中位 247.4→17.4ms（-93.0%），各轮 draw calls P95 137→116；CPU 更新 P95 0.2→3.4–3.6ms，CPU render 调用 P95 1.4–1.7→1.1–1.3ms；浏览器 rAF 间隔 P95 5.7→5.6–5.7ms。每轮 140 loads/116 evicts，关闭归零。原始数据 `planning/v2-expansion-mistwood-browser-baseline-2026-11-30.json`。不等同 GPU execution 或实际显存；没有为了提速隐藏具有物理碰撞的树干。

### 静态导航增量重建

RecastNavigationBackend 对符合容量限制的大场景默认尝试增量静态层构建（`incrementalMinTiles=64`；Infinity 可关闭）。`StaticTileCache.js` 使用固定网格、行走半径加三格边界缓冲与精确三角顶点序列比较；几何加入、删除、移动及跨边界变化均计入脏区。网格范围、角色配置不兼容时完整重建；小场景或超出计划容量（1024 格、400 万三角形引用等）沿用旧完整生成器。

未修改 Recast/Detour 私有序列化布局。使用 Recast 0.44.0 公开底层接口，仅对脏区重新体素化、生成并压缩高度场层；其他层复用已提交的字节。新 TileCache/NavMesh 在独立阶段完整装配，查询对象验证成功且 world revision/build epoch 仍匹配时才替换活动缓存。取消和失败释放候选，旧缓存仅供诊断；运行时 dirty 时禁止把旧路径当作当前结果。导航仍是常驻资源，不受视觉区块卸载影响。动态障碍物保持查询时同步。

当前装配仍会重新创建全部 Detour tiles，输入合并、空间分桶及精确比较仍扫描当前几何；不宣称为常数时间的原位更新。支持 Worker 的浏览器在满足大场景门槛时默认将合并、分桶、脏区比较和栅格化卸载至独立模块 Worker（`staticWorker:false` 禁用）。Worker 持有几何比较快照，按上次成功发布的 token 复用比较状态，只传输脏区压缩层；主线程仍独占 Detour 查询、障碍物及候选装配。输入传输独立副本，不剥离调用者缓冲。新编辑取消在途 Worker、下一次重建重新初始化；旧缓存保留但 dirty 时不得执行旧路线。Worker 错误或 30 秒超时终止且拒绝发布，不悄悄退化为大规模同步计算。小场景、不支持 Worker 的环境、显式关闭或精确规划不满足容量时保留已有本地路径，使用 scheduler.yield、Node setImmediate 或 MessageChannel 分批让出任务。压缩层限制 64 MiB，候选及活动缓存可能短时并存；主线程仍有几何提取、范围预判、快照复制、装配与查询成本，尚未测量实际 WASM 峰值。

实测 `node dev/scripts/benchmark-navigation-tiles.mjs planning/v2-expansion-navigation-baseline-2026-11-30.json`：PC2 i5-12400F/Node 24.18.0，96×96m、32,780 三角面，12 组交替对照。移动墙后 10/400 格重建、390 格复用；P50 159.890→36.363ms、P95 175.227→63.493ms。不变几何 P50 158.532→27.517ms，首次构建 P50 152.120→110.014ms。初版 setTimeout(0) 让出任务导致移动 P50 213.242ms（旧版 158.666ms）；优化调度后才获得最终结果。数据是 CPU 端到端合成场景实验，不代表浏览器或全部地形性能。

PC2 可见 Chromium 158 独立标签页 8 轮交替对照（`dev/experiments/world/navigation-worker-baseline.html` / `window.runNavigationWorkerBaseline()`）：96m、32,780 三角面、400 格，局部编辑最大 rAF 间隔 P95 27.6→5.8ms；首次构建 22.2→5.9ms，不变几何 22.3→5.7ms。端到端 P50 首次 109.8→171.7ms（含 Worker 冷启）、编辑 29.6→33.7ms、不变 19.9→40.6ms；两组均未记录 ≥50ms Long Task。该实验衡量空白页事件循环响应，不代表复杂 GPU 帧耗时。取消实际在途请求后旧查询保留，重试全量构建成功。SDK 单文件 Worker 产物实际 Chromium 返回 100 格压缩层。原始报告 `planning/v2-expansion-navigation-worker-browser-baseline-2026-11-30.json`。

`NavigationSystem` 将 build revision 与 world revision 绑定，合并并发构建，并且 LocomotionSystem 在执行前检查 route 版本。旧路径失效时停止移动、在既有预算内重规划；取消、替换及销毁时阻止迟到请求启动或覆盖新动作。真实 Recast 及竞态回归见 `tests/world/navigation-static-tiles.test.js` 和 `tests/world/locomotion-system.test.js`。


### 高保真虚拟几何：渐进式完整覆盖

默认层级目标屏幕空间误差从 16px 收紧为 4px，显式配置仍优先。按实际 drawing buffer 高度及投影矩阵计算 SSE；透视相机使用包围盒最小视空间深度，避免广角画面边缘的径向距离低估；正交相机不使用距离衰减。层级包围盒包含后代，解码后验证实际顶点没有越出声明的内容边界（旋转导致的保守 AABB 超界时使用精确顶点验证）。

目标 cut、正在加载的下一阶段 cut 和已发布 cut 相互分离。先发布根，再逐层替换完整兄弟组；每个独立子树可自行原子发布，失败子树保持旧父级，其他分支继续升级。向远处移动可直接合并到目标祖先。保留双 cut 预算，先提交可用的合并以释放 slot；不能提前使用未提交合并腾出的 slot。新解码资源按当前视锥优先首绘，已知失败组不继续强制首绘同组资源。

诊断新增 hierarchy.target、publishedTransitions、visibleError、targetVisibleError、qualityPending、qualityLimited；误差为可见 tile 的元数据推导估计，非图像测量。预算不足或叶子本身仍有误差时明确报告 qualityLimited，不能承诺始终满足 4px。层级源应提供完整覆盖的 REPLACE 子组；逻辑 cut 完整不等于验证网格无裂缝。逐层加载可能增加中间层请求，以换取更早的局部细节发布。

真实 GPU 验收：node dev/experiments/world/create-visual-tileset-fixture.mjs 生成 21 个 GLB；打开 /dev/experiments/world/tileset-forest-baseline.html 后，调用 runTilesetBaseline({samples:1}) 及 runTilesetBaseline({samples:1,faultInjection:true})。逐帧检查完整叶域覆盖、首次绘制和内存预算、真实 HTTP/Worker 解码、GPU 队列完成、单叶 503 后其他子树继续细化及恢复缓存。实验采用明确的 20px 配置复现既有 fixture。
