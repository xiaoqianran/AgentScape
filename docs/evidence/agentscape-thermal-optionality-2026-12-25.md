# Thermal 是否应移出默认 Runtime？

**决定：保留默认热模拟，不引入新包或新插件接口。** 这是针对空世界的工程实验，不是全引擎性能测试。基线为 `6266c97d9275fdc93b97749b62d2bb062302fcde`。实验不改变 Engine、Studio、旧原型及已发布包。

## 空世界到底付了什么成本

`WorldRuntimeKernel` 创建 `ThermalSystem`（一个空 Map 与已有系统的引用）；没有热对象时，`step` 第一处条件即返回。热系统接入生成、缩放、移除与销毁；`SceneSerializer` 读写对象热状态并按资产类型预检。热系统没有独占的第三方依赖。即使裁掉求解器，资产/快照仍需共享的校验代码。

| 同机仓外实际安装（字节） | A：原版 | B：移除热求解器 | 减少 |
|---|---:|---:|---:|
| Runtime tgz | 222,351 | 219,571 | 2,780 (1.25%) |
| Runtime 解包文件 | 931,503 | 920,151 | 11,352 (1.22%) |
| 整个 node_modules 普通文件总长度 | 30,452,622 | 30,441,270 | 11,352 (0.0373%) |
| npm 软件包数 / Runtime tar 文件数量 | 4 / 18 | 4 / 18 | 0 |

## 速度（非独占 PC2，不能据此承诺提速）

| 指标 | A 中位数 [最小, 最大] | B 中位数 [最小, 最大] |
|---|---:|---:|
| 新进程 import，ms | 362.536 [220.825, 3005.484] | 288.541 [207.250, 1661.816] |
| createHeadlessWorld，ms | 0.468 [0.336, 0.593] | 0.397 [0.317, 0.508] |
| await world.init，ms | 0.455 [0.326, 0.589] | 0.402 [0.346, 0.492] |
| 空步 wall time，µs/步 | 0.241 [0.187, 0.371] | 0.228 [0.178, 0.324] |
| 空步进程 CPU，µs/步 | 0.248 [0.188, 0.372] | 0.248 [0.188, 0.312] |

对象构造和初始化不是同一项。新进程不是冷磁盘。Windows 在 4,000 步的短窗口给出零 CPU 读数，因此表中改用 250,000 步窗口；中位 CPU 相同，不代表每次开销严格相等。共享机器上两组 wall time 分布重叠，新进程导入尤其不稳定。不把这些绝对量级很小的差别归因为裁剪效果，也不外推到有热接触、物理或渲染的场景。

## 用户会失去什么

- A/B 两个安装均运行仓内 `sdk/runtime/test/{installed,extension-roundtrip,storage-roundtrip}.mjs`：默认 Transform 杯子在 120 步后仍为 y=2，导航保留原缺少 provider 的明确错误，扩展状态和存储往返正常。
- 使用同一合法 cup 资产热配置（质量 0.3 kg、比热 1000 J/(kg·K)、加热 30 W、无对外传热）。A 从 300 K 运行 60 步至 300.0999999999999 K，序列化，然后在新 A 世界恢复，对象的热状态完全相同。
- 新 B 世界使用相同资产目录，先放置 `prior_table` 并记录 snapshot/revision。加载 A 的热杯归档和新建热杯均明确抛出实验错误 `THERMAL_PROVIDER_REQUIRED`；两次拒绝后原快照和修订 1 不变。这**保护了原数据，却没有保留“旧世界开箱即用”**。
- 原实现另跑 `tests/world/{thermal-system,thermal-network}.test.js` 及 `tests/integration/asset-forge-thermal.test.js`：15/15 通过。未据此声称整个 Studio、所有旧归档或浏览器均重新验收。

## 重做此对照

1. 使用上述提交、锁定依赖和标准 `sdk/runtime/build.mjs`，运行 `npm pack ./sdk/runtime --json` 制作 A。
2. 仅在 B 的临时 Runtime 打包脚本给 Rolldown 增加 transform，只处理 `WorldRuntimeKernel.js`：将构造热系统的两行替换为 `this.thermal = null`，将 `this.thermal?.register?.(id,manifest.simulation,{scale:uniformScale})` 替换为 `if (manifest.simulation) throw Object.assign(new Error('THERMAL_PROVIDER_REQUIRED'), {code:'THERMAL_PROVIDER_REQUIRED'})`。其他逻辑、tree-shaking、externals 和打包配置不变。生成 dist 后 `npm pack ./sdk/runtime --ignore-scripts --json`，避免 prepack 覆盖实验包。**这是裁掉求解器的下限包重，不是可投入生产的插件实现**。
3. 两个独立的仓外空目录分别 `npm install --offline --ignore-scripts --no-audit --no-fund ./agentscape3d-runtime-0.0.0-development.tgz`。两者实际依赖均为 three 0.187.0、three-mesh-bvh 0.9.18、zod 4.6.7 与 Runtime 本身。PC2：Windows x64，i5-12400F，Node 24.24.0，npm 11.21.3。tgz 的 npm shasum：A `b6b78fe9a07f357ad85f48765a8eefef7b6c9fd8`；B `601b16de757a09970eb0bf786dcb3151314abd4f`。
4. 两组在同一机器交错启动新进程（顺序 `ABBABAAB` 重复三次，各 12 个）。每个进程计时动态导入；逐个创建 12 个空世界、await init，各预热 200 步再连续推进 250,000 步，断言 tick=250200 后 dispose。记录 `performance.now()` 和 `process.cpuUsage()` 差值，CPU 取用户与内核时间之和；舍弃前 3 个世界后取中位，再对各组进程求中位。原始各进程结果见[旁表](./agentscape-thermal-optionality-2026-12-25.json)。

比起新增 provider 的发布、兼容与归档迁移负担，这次实测没有支持拆分的理由。若以后热模拟引入独占的重型依赖，或生产剖析定位到它占用显著资源，再用相同归档和真实工作负载复验。
