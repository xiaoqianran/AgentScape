# AgentScape-Bench V0.1

最小可执行空间智能评测：三个固定任务、一套真实 MCP 工具、一套独立 Runtime 判分。无外部模型、在线资产生成或长期服务依赖。

## 万级混合对象：GLB、刚体及 RTX 渲染

[运行方法、测量边界和 PC2 结果](../../docs/evidence/mixed-world-2026-12-24.md)。
单测原生 Group 不能代替 GLB 解码、物理沉降或实际渲染。本探针分开测量这些成本，并额外测量同一浏览器帧内的组合成本。

## 运行

## 联合引擎记分板

从干净提交和同一台机器运行（已安装项目依赖和 Playwright Chromium）。命令自行构建临时生产包、串行运行工作负载、关闭浏览器和临时服务，再删除临时目录；运行前停止其他压测。不要把两种负载相加为一个延时或分数。

~~~sh
npm run libraries:build
node dev/benchmarks/engine-scoreboard.mjs --out .tmp/engine-scoreboard.json
node dev/benchmarks/engine-scoreboard.mjs --backend webgl2
node dev/benchmarks/engine-scoreboard.mjs --depot-only
~~~

[PC2 RTX4060 基线及原始记分板](../../docs/evidence/engine-scoreboard-rtx4060-2026-12-23.md)。输出路径不得已存在。默认测试 WebGL2、WebGPU 的流送模式，并在首个成功的后端运行同路线的全驻留对照。明确缺失的 WebGPU 后端单独标为 unavailable；GPU 时间戳不支持、错误或无样本时使用报告的状态和空统计，不从 CPU 提交时间推测 GPU。CPU-only 模式不测试渲染。记录提交、工作区状态、设备、Node/浏览器版本及实际渲染适配器；源代码及 GLB 的 SHA-256 用于确认输入未变。全驻留/流送不代表截图等价或设备显存测量。

| 工作负载 | 计时 | 验收 |
| --- | --- | --- |
| 山间音乐庄园，生产 Chromium，1920×1080 | 渲染器初始化、3 个 GLB 请求与解码和场景组装、首次同步渲染与流送稳定；每次 144 帧的 rAF、CPU 提交和流送更新，另计有真实时间戳时的 GPU 样本；调用、三角面和资源驻留/释放 | 每个后端与策略分别打开、沿固定 7 个路点往返、关闭两次；最近的树丛块一直在，退出释放；树丛种子 `(cellIndex + 1) * 1979`，两次覆盖一致 |
| 并发配送站，两次独立 Node 进程 | 真实 Rapier/Recast 建场（含120步初始沉降）、首次和24个预热后角色感知对、两角色导航/拾取/放置的提交与完成墙钟时间、逐步 CPU 时间和模拟 tick；磁盘 CAS 保存、归档写入、读入另一空存储、重新创建宿主/恢复/120步沉降分别计时 | 两次真实动作各有2条成功并验证的回执、8/8独立世界验收；源宿主关闭后再用同身份重建，归档哈希吻合，恢复的姿态小于5毫米误差，沉降后5/5物理验收；全新未操作世界不能满足目标 |

这不是模型或联网服务基准。配送站脚本经过原生 Scene 动作边界，时间不含渲染和 MCP 网络，模拟步频与实际执行速率不同；其既有真实浏览器 HTTP 用例单独验证角色授权与操作。庄园只测渲染/流送，不测同一帧的物理或音频。冷读/初始化指新进程或新浏览器上下文，未清空 OS 页缓存；第二轮复用渲染器。每种配置两次适合初始基线，不足以声称小幅收益，比较时请用同硬件、同场景、同方法多轮跑速。保存的是两次逐阶段值与帧分位数，而非原始逐帧轨迹。


### 开发首页冷启动

安装 Playwright Chromium 后，停止正在运行的开发服务，在仓库根目录运行 `npm run bench:dev-home -- --studio`。可通过 `CHROMIUM_PATH` 指定浏览器。脚本使用临时 Vite 缓存，分别记录服务启动、首页挂载和点击“探索世界”进入列表的耗时。第二次访问复用浏览器和 Vite 缓存。加上 `--studio` 会继续检查 WebGL 首帧，若页面重新加载、脚本请求报错或发生未捕获异常，检查失败。

### 原生家具工程跨进程交接

仓库根目录安装依赖和 Playwright Chromium 后执行以下命令。首次运行需要 curl 和网络，后续复用校验过的 GLB。测试使用本地回环端口 4187。

~~~powershell
node dev/benchmarks/benchmark.mjs --native-handoff
$env:AGENTSCAPE_CUPBOARD = '1'
node node_modules/@playwright/test/cli.js test native-cupboard.spec.js
~~~

脚本读取[工程源码](../../examples/code-project/native-cupboard/main.js)，获取 [Tevy Painted Cabin Cupboard v2](https://tevy.dev/models/cupboard) 原件（CC0），校验 SHA-256 后打包。原件的 door_L 代理与柜体初始重叠约 1 毫米，正反向均失败。工程只在运行时把该门的子网格宽度缩小 1.5%，局部 X 平移 −2.5 毫米，保留原枢轴。假设质量为 1 千克。修正后的临时试验通过正向 60° 开合及回位，反向被阻挡。另一扇门和柜体由作者显式固定。

| 输出 | 用途 |
| --- | --- |
| `.tmp/native-cupboard.zip` | 可导入 Studio 的初始工程 |
| `.tmp/native-cupboard-open.zip` | 包含“展示柜活动门”标注、角色和已开启关节姿态的交接工程 |
| `.tmp/native-cupboard-report.json` | 本次运行的 ZIP 摘要、任务版本、动作、前后姿态、求解器读数、验证状态和失败夹具。参阅[一次实测记录](native-cupboard-report.json) |

进程 A 通过角色 worker 调用 rotateJoint，目标为 0.9 弧度。A 关闭后，进程 B 使用新的浏览器配置，仅接收 ZIP，复用相同运行时、解码器和内置角色资产。B 在动作前检查标注、姿态、可发现的能力及旧回执无效，执行关门后核对网格、物理关节和新回执。进程间没有共享场景、浏览器存储或任务对象。每次运行的 UUID 与 ZIP 摘要会变化。

在 Studio 的「代码世界」导入已开启的 ZIP，点击「运行代码世界」。在场景编辑中搜索“展示柜活动门”，再打开「世界交互」，选择 cabinet、worker、旋转关节，填入 0 弧度并执行。查看[开门截图](../../docs/assets/native-cupboard-open.png)和[关门截图](../../docs/assets/native-cupboard-closed.png)。按钮操作由浏览器测试另行覆盖。

三个失败夹具在已解包的副本上分别移除资源、替换关节部件名、改指另一扇门。示例的启动检查会对 cabinet / door_L 报告 CUPBOARD_RESOURCE_MISSING、CUPBOARD_ACTION_CHANGED、CUPBOARD_TARGET_CHANGED。它们验证这份工程的作者约定，不能代替对任意外部代码的审计。这里只运行可信工程，未测试不同机器、不同版本 SDK 或自主规划模型。

### 原有任务

在仓库根目录安装现有依赖后：

```sh
node dev/benchmarks/benchmark.mjs --self-test
node dev/benchmarks/benchmark.mjs --reference
```

自测覆盖真实具身交互、空操作、编辑位置捷径、过期开门回执、执行中目标被取走，以及工具范围和终态冻结，并在默认布局 `a` 与第二个布局 `b` 上分别执行全部正负例。第二布局改变了 actor/cabinet/cup/table 的对象 ID 与位置，桌子位于角色和柜子之间形成绕行。参考执行是固定脚本，不代表任何 LLM 的成绩。报告记录 Git 基线/工作区是否有修改、逐项验收、工具调用轨迹和最终场景快照；score 仅计算 scoreCriteria 中明确声明的任务目标的完成比例，passed 要求全部目标及完整性检查通过。运行环境错误应独立报告，不能当作模型答错。

### 双角色让行：离线参考执行

```sh
node dev/benchmarks/benchmark.mjs --service-passage > service-passage.json
```

复用[检修站单车道](../../examples/service-passage/world.js)的真实固定步世界。固定布置与指令顺序（seed 0，不使用随机采样），两个角色同时提交各两段路线。评分不读取模型文字或信任动作自报：以物理位置、通道的进出 tick、同时占道 tick、实际最小距离及两条路线回执验证，且操作前的世界不能通过。每个角色记录动作状态、已验证路段及未通过原因。输出另记源提交、运行版本、模拟步数、工具/操作计数和分阶段墙钟耗时；非通过用退出码 1，基础设施异常由 stderr 单独报告。

这是独立的 SceneFacade 脚本参考，不是 MCP 调用或 LLM 成绩，也不和 AS-EMB 任务合分。费用只确认外部模型调用为 0、本地机器成本未知；不会启动任何模型服务。模型对比需另行授权，并冻结模型版本、预算、输入和工具协议后由独立评测宿主打分。

## 模型接入

Node.js 调用者可 import createBenchmark()，执行 describe() 获取任务描述与实际工具 schema，循环调用 call(name, args)，由可信评测宿主调用 finish()；finally 中调用 close()。

Python/Kaggle 适配可启动 `node dev/benchmarks/benchmark.mjs --stdio`，逐行输入 JSON，逐行读取响应：

```json
{"op":"describe"}
{"op":"call","name":"world_observe","args":{}}
{"op":"call","name":"approachAndInteract","args":{"actorId":"agent_01","targetId":"cabinet_01","action":"open"}}
{"op":"finish"}
```

finish 属于评测宿主，不是模型工具。仅对模型公开 describe 返回的工具，不公开进程、文件、评测规则或凭据。每次运行启动独立 localhost MCP 临时服务、随机身份凭据、单一会话和临时存储；关闭后释放。未开放任意代码执行、跨世界访问和资产生成。

默认任务 AS-EMB-001 为柜内取杯。使用 `--reference AS-EMB-002` 或 `--stdio AS-EMB-002` 选择开柜检查任务，验证开门动作、杯子仍在柜内及角色空手。未接入 Kaggle SDK、未测试真实 LLM、未增加程序化任务生成或视觉评分。正式发布需要固定 clean commit、模型版本、环境和预算，以及验证 Kaggle 的进程执行环境。

AS-EMB-003 使用 `--reference AS-EMB-003` 或 `--stdio AS-EMB-003`。该固定任务仅向模型提供 agent_hear 和 approachAndInteract，必须先听到报警声才能操作对应声源。判分同时检查听觉记录、开柜凭证、杯子位置及空手状态。


AS-EMB-002 / AS-EMB-003 v2 将历史开门动作回执与终态关节坐标分开判分；先开再关属于明确负例。新版分数不可直接与 v1 横向比较。

所有参考任务默认使用布局 `a`，传 `--layout b` 可切换到第二布局，例如：

```sh
node dev/benchmarks/benchmark.mjs --reference --layout b
node dev/benchmarks/benchmark.mjs --reference AS-EMB-002 --layout b
node dev/benchmarks/benchmark.mjs --self-test
```

`describe()` 与结果 JSON 会带 `layout` 字段。`npm run bench:replay` 默认复跑 `a`、`b` 两个布局的全部参考任务，也可用 `--layout a` 或 `--layout b` 限定。

### World partition

Run `npm run bench:partition` to measure initial indexing and 200 timed frames
after 20 warmup frames with 10,000 and 100,000 objects. Each frame moves 100
positions and queries a moving focus with radius 60. Six samples per size are
checked against exhaustive search outside the timed section. Timings exclude
rendering, physics, NPC planning and asset I/O.

Enable via `new WorldRuntime({ partition: { cellSize: 16, radius: 60, focusId: 'agent_01', stream } })`.
The same partition option is accepted by `createSession`, `openScene` and
`attachNativeScene`. The runtime-owned optional VisualChunkStream receives
`x,z` cell keys, center first, with ceil(radius / cellSize) rings clamped
to 1–16 (9×9 cells at the defaults). Use a dedicated presentation parent and supply
load and release callbacks. Removing visual chunks leaves simulation records
and navigation obstacles intact. The tracker expects stable position vectors
mutated in place. Runtime activation rebinds the tracker. For manual replacement remove and re-add the record.
Distant idle NPCs enter decision scheduling every eighth tick. Pending routes
and actions remain active. Physics continues to solve contacts everywhere.

Run `npm run bench:partition-session` for the same sample counts through
headless `scene.step()` with one physical cup, 10k or 100k lightweight
position records and no renderer, NPCs or asset streaming. This measures
fixed-step overhead with sparse physics, not a scene of 100k rigid bodies.

### NPC and WebGL stress test

Run `npm run bench:npc-render` with Chromium installed via Playwright,
at /usr/bin/chromium or at CHROMIUM_PATH. The command starts a temporary
loopback Vite server. Four independent sessions each run the supported
64 agents. Each agent watches a neighbor using the production NPC scheduler.
One 640×640 WebGL canvas renders all four worlds in separate viewports.
The report includes 10 warmup and 60 measured frames for decision counts,
and only the 60 measured frames for time percentiles. Render time includes
synchronous pixel readback. Times exclude setup, teardown and waiting for
requestAnimationFrame. Record the GPU string when comparing runs. Software
rendering is sensitive to CPU contention, so run separately from builds.
This workload exercises perception and rendering, without patrol pathfinding.

### Partitioned saves and simulation

- `exportWorld(world, storage)` groups logical records by XZ cell in a
  partitioned world. Pass `{ cellSize: 16 }` as the fourth argument to opt
  in elsewhere, or `{ cellSize: null }` for the legacy flat page chain.
  Cell pages are content-addressed and preserve original entity ordinals.
- For selective reads use `entityPages(storage, document.entities, { keys:
  new Set(['-1,0']) })` from application/scene/WorldEntityCells.js. This
  scans the cell index and reads only matching entity pages. For full
  restoration use `prepareWorld(storage, root, { activeCells: new Set(['-1,0']) })`
  followed by commit. This validates all records and preserves references,
  with other cells dormant. Saved inactive entities remain inactive.
- In partitioned sessions Rapier adds two solver iterations to active
  dynamic roots without articulated parts and restores authored precision
  on exit. Distant motion and contacts continue at the normal tick rate.
  Other backends retain their existing precision.
- Static navigation invalidations in partitioned sessions schedule a
  rebuild after 32 ms of inactivity. Set `partition.autoRebuildNavigation`
  to false for demand-only builds. Existing Recast worker thresholds apply.
  Small meshes and environments without Worker use local generation.

### Crowd scaling

Run `npm run bench:npc-render -- --baseline` for original models and
`npm run bench:npc-render` for camera-based LOD on the same four viewports.
Run `npm run bench:crowd-routes` separately for one headless session at each
of 256, 512 and 1000 agents. This builds a Recast mesh, issues concurrent
routes to paired destinations and steps Rapier 30 times. A slow leader in
each row exercises braking. The queued count measures agent-ticks, so the
same agent may contribute multiple times. This checks route admission and
short-term steering. After that timed phase, the benchmark cancels the
paired routes and requires every actor to arrive on a separate one-meter
parallel route within 120 steps. Route timing excludes mesh generation
and the completion check.

Pass the following optional settings to createSession or openScene.

```js
const partition = {
  radius: 60, focusId: 'agent_01', maxAgents: 256,
  crowd: { distance: 24, occluders: [] },
  residency: {
    maxBytes: 8 * 1024 * 1024,
    costs: new Map([['west_chair', 5000000], ['east_chair', 5000000]])
  }
};
```

The default limit remains 64, with up to 1000 agents per world when
configured. Import activation budgets remain independent. RenderingSystem
uses the crowd pass on world draws. A custom renderer can call
`world.crowd.render(world.scene, camera, draw)`. The built-in agent keeps
its full model nearby. From half the configured distance the animation
mixer advances every second tick. At the threshold a static robot proxy
joins an instanced batch and mixer updates run every fourth tick. Inactive
mixers still sleep. Only supply solid, opaque world-space THREE.Box3 volumes
as occluders. Update them when walls move. Occlusion runs on perspective
views and skips a proxy only if a single volume covers all eight corners.

Residency applies only to listed visual or fixed props. Estimate the
incremental resident bytes per ID. The budget excludes shared caches,
logical records and unmanaged objects. Start managed props inactive for a
cold load. Otherwise eviction converges one transition per step. Protected
objects such as held props, timeline targets and the focus can keep usage
above budget. Streaming out fixed geometry removes its collider and
invalidates navigation, so keep structural floors and walls unmanaged.
Use `world.residency.usedBytes` for estimated usage and
`world.residency.pending` for the current transition.
