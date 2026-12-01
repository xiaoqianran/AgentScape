# 发展计划交付记录

## 2026-12-02 · 候选包边界

候选提交 `9cdd49bd`，Windows、Node v24.18.0、npm 12.2.2。执行 `npm run sdk:verify:packages`，退出码 0。独立 Core 消费工程通过，三个包完成构建及包边界检查。压缩包大小分别为 Core 7,928、Engine 28,741,869、Studio 46,054,574 字节。Studio 构建报告大分块提示。

该结果覆盖[发展计划](roadmap-2026-12-02.md)第一项中的包边界。完整安装旅程、浏览器环境与独立首次使用另行记录。

## 旧作品重开与代码世界回归

在 `9cdd49bd` 基线上复现两个 `INVALID_DOCUMENT`。世界馆缩减后，SceneProject 解析器把旧作品里的纪念大厅当成未知环境，阻断 SDK 开柜取杯与真实资源包重开。已恢复上一版目录中五个退展环境的项目读取入口，世界馆仍展示五个精选世界。对 SceneProject、世界馆、Code Project、SDK 开柜取杯、Native Overlay 与 ScenePackage 六个测试文件运行 Vitest，50 项全部通过。其中覆盖项目自定义动作发现、取消、全新会话继续执行，以及损坏包导入后保留原世界。

独立安装验收首次运行还定位到 Studio 首页断言沿用了旧标题。已按实际发布入口更新断言并重新启动完整安装验证。本轮工作区另有 GPU 渲染改动，此处结果取自当前工作树。

架构、任务库与 TypeScript 校验均已通过。

完整 `npm run sdk:verify` 复跑退出码 0。独立 npm 消费工程成功启动 Studio HTTP 入口、加载静态资源、挂载和分离原生 Three.js、跨进程恢复代码项目状态和资产，并完成多文件 JS/GLSL 重开。安装报告生成在本机 `.tmp-release/sdk-install.json`。这是外部真人验收前的自动化结果。

## 真实 MCP 固定任务

基准最初仍请求旧模板。切到正式工具声明的林间工坊后，又复现远程会话初始化引用失效的工厂，以及角色出生点与踏石重叠导致的布局拒绝。已对齐真实工坊工厂和场景坐标，角色从踏石旁的空地出发。运行 `node dev/benchmarks/benchmark.mjs --self-test` 成功。取放参考轨迹三次调用得 1 分，空操作得 0 分，编辑捷径得 0.25 分且未通过，循声任务得 1 分，未听先猜得 0 分，权限与终态冻结检查通过。结果来自固定脚本和真实 Runtime。

## MCP 与浏览器作品交接

林间工坊中的灯、杯子和程序化道具夹具已按实际角色位置、踏石与花坛调整。完整 `npm run test:mcp` 结果为 35 个文件通过、75 项通过、2 项跳过。保留拾取、放置、开合与物理验证断言。

Chromium 159.0.8154.6 的 `tests/browser/code-project.spec.js` 通过，覆盖真实 MCP 发现并执行项目自定义传送动作、保存源码和状态、刷新重开及 shader 继续运行。首次运行发现测试端口可配置而 bridge 测试白名单固定为 4178；改为只授权 Playwright 本轮的实际 origin，15483 端口复测通过。此项采用软件渲染。

另跑 Studio 两个专项文件，四项全部通过。覆盖真实 MCP 创建世界、UI 编辑和编译失败后的恢复、AI 工具修改动态状态、Studio 与 MCP 共同编辑多文件 JS/GLSL，以及导入可分发示例后的动作恢复。连同代码项目示例，共五项浏览器用例。独立真人交接仍待取证。

## 固定来源的外部资产

从 Khronos glTF Sample Assets 的固定提交 `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea` 取得 Box.glb（Cesium，2017，CC BY 4.0）。以 `AGENTSCAPE_ASSET_GLB` 指定临时文件执行 `node dev/experiments/asset/001-real-glb-admission.mjs`。原件 1,664 字节，SHA-256 为 `ed52f7192b8311d700ac0ce80644e3852cd01537e4d62241b9acba023da3d54e`。Artifact 登记与检索通过，准入结果为 provisional，原因是碰撞代理粗略和语义置信度低。真实取放仍需独立验证。[样本及归属](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/Models/Box/README.md)

同一原件随后经 HeadlessWorldHost 在林间工坊执行 prepareAsset、绑定 proposalId 的物理审核和 addModel。位置 [3, 0.3, 1]、缩放 0.4、声明质量 1、摩擦系数 0.5。添加成功后实际请求 approachAndPickup，收到 CARRY_UNAVAILABLE / CARRY_ASSET_UNVERIFIED。放置步骤未执行。后续需核对该资产的完整准入诊断与可移动物体审核路径，保留这个负例。
复查审核后的分层诊断，Provider 与 Runtime 均为 ready，动态刚体及一个碰撞体均已登记。Compiler 唯一剩余原因是 SEMANTIC_LOW_CONFIDENCE。该样本可用于区分物理登记与携带准入。
