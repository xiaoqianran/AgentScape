# Native SDK 万级对象验收

使用源码的公开 `attach(scene, options)`，不是内部实体 Map，也不是模拟绑定。

```sh
node --expose-gc dev/benchmarks/native-object-sdk.mjs
```

默认 1,000 / 10,000 个 Group、每种三轮，200 次查询（每种先预热 25 次）。环境变量 NATIVE_SIZES、NATIVE_ROUNDS、NATIVE_QUERIES 可显式调整。运行前停止其他压力测试，记录完整 REPORT JSON；每轮数据单独保留，不混合计算分位数。Node 22.12+；支持直接 TypeScript 源码导入的 Node 版本使用本命令。

| 路径 | 验收 |
|---|---|
| 创建与注册 | 先生成用户拥有的 Group，单独计时 SDK 注册；逐一校验对象身份 |
| get / within / nearest / find(tag) | 单次查询含最小正确性断言，报告 P50 / P95 / max；局部查询原点为确定性格点，半径 .25；filter 标签分布 10% |
| 原生更新 | 1,000 次 position 写入；校验无需通知即可读到新世界坐标，再测试父级旋转和平移 |
| 注销、重建、释放 | 全部注销后无索引条目、宿主对象仍在；同 ID 重建后旧 handle 无法移除新绑定；dispose 后索引为空 |
| 内存 | 轮前、注册后、释放宿主引用后采样 heapUsed / rss / external，若有显式 GC 则先 GC；作为趋势数据，不仅凭 RSS 宣称无泄漏 |

附件提出 ID P95 <1ms、局部查询 P95 <10ms、1000 次批量属性修改 <100ms、1 万条注册。脚本提供前三项目标是否达成，但注意 direct 1000 是**本地原生 position 写入**，不是远程事务、刚体变换、撤销历史或批量提交。未测实例 Mesh/GLB/动态刚体/真实 GPU 帧率。不允许从本测试推导 60 FPS。

当前 `NativeObjectScene` 使用 Map 查 ID，空间查询在实时 Three.js 世界坐标上遍历绑定。标签和位置正确性优先；直接改变父级、重新挂载子 Mesh 不应留下过期空间索引。新增最小回归 `tests/integration/native-object-query.test.js` 已通过。未为尚无性能证据的瓶颈新增索引。

## Phase 9 / 10 接入点审计

- HeadlessWorldHost 使用 `createSession(null)`、真实 WorldRuntime、受限内置模板；cabinet GLB 本地读取，agent 使用预置模型而不是 DOM 纹理模型，无渲染。通过实际 HTTP 验收协议 v1 的编辑、保存、恢复和 verified 动作（参见 world-operation-protocol.md）。不等于 WebGL/WebGPU 画面验收，也不是无限对象数远程仿真；保留已有 action budget 和超时隔离。
- WorldIO 的 `prepareWorld(...,{plugins})` 复用 `EnvironmentPlugins`，按显式 plugin ID/version 从宿主预先登记的 factory 准备环境；默认由内置环境目录构造。不支持任意远程插件或从存档自动加载任意 JS。未知 ID、版本不匹配和重复注册会报错。本次未新增另一套管理器。
- Core `world.use(plugin)` 的 install 和 teardown 属于本地宿主，并已有 physics 插件安装/卸载回归；原生 `agent.actions.define(name, fn)` 是 actor handle 上的本地动作表，禁止重复名称，返回注销函数，失效实体不能继续执行。它既不自动发布到远程 SkillRegistry，也不代表 physical verification。目前已有 echo、注销、actor 失效等回归。跨插件自动发布、第三方包权限/签名和远程事件仍需独立验收。
