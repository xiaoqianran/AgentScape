# AgentScape 架构收敛与可靠性演化验证（2026-12-24）

## 范围

起始审查基线 `7ccd8725`，执行期间合入主线 `80de9b38` 的单层可达布局；最终全量验证源码 `9fbc77e5`。Astra 与 Sol 在独立工作树实施，集成树保留完整历史。不改变原始本地 main，不强行升级容量、替换 Three.js、合并物理后端或引入通用 ECS。

## 结果

| 范围 | 已验证结果 |
| --- | --- |
| 工具输入 | 注册的 JSON Schema 同时用于运行时校验；类型、额外键、anyOf、oneOf 和无效声明均有拒绝回归。使用锁文件中已有的 Ajv 8.20.0。 |
| 动作验收 | 明确 accepted/executing/committed/verified；裸事务提交不是物理行为完成证据。Studio 作者任务需运行观察与版本回读；验收覆盖无缺失才可完成。 |
| 资产持久化 | 首次持久化错误不暴露未保存资产；同 ID 有序提交、旧版本保留、允许重试，重建 AssetModule 读回证明通过。 |
| 重复实现 | 四处等价序列化复用；525 个输入逐字节匹配。资产业务 IndexedDB v1 请求、事务、连接清理复用，数据格式保持不变。 |
| 原生工程 | 独立普通 Three.js fixture 经公开 SDK 附加，显式绑定后真实拾取、导航、放置并解绑，原对象、父节点和材质不变；未修改宿主源文件来添加内核依赖。 |
| 行为评测 | 双角色通道让行离线参考控制器，两次独立进程和集成复验均通过。6/6 判分、2/2 路线、733 固定步、368 等待步、0 同时占道、空操作对照不通过。 |

## 性能与代码规模

保留可靠性而非按行数删功能。等价序列化减少 5 行非空产品代码，两个资产存储实现从 129 减至 120 行。按仓库既有统计口径（产品目录、排除测试/文档/样例），相对主线 `80de9b38` 的 25 个变化产品源文件合计净增 121 非空行，主要来自校验、验收与失败恢复；不是全仓缩减。

变换历史优化候选的公开编辑+关系查询实测（相同语义证明，8 个 fresh process/规模，边界为 2 managed agents、128 native physics、其余 graph-only semantics）：

| 索引规模 | 基线中位数 | 候选中位数 | 决策 |
| ---: | ---: | ---: | --- |
| 1,000 | 3.337 ms | 3.891 ms | 慢 16.6% |
| 10,000 | 7.934 ms | 7.029 ms | 快 11.4% |

双规模预设门槛未达到，候选未合并。保留 [方法、控制组和拒绝原因](../../dev/benchmarks/transform-history-public.md)、原始 JSON、候选 patch、独立可运行 harness。该结果不是 10,000 活跃刚体或渲染 FPS。另经[静态核查](../../dev/benchmarks/scene-graph-local-repair.md)，物理 writeback 的 pose 变化集合不等价于完整 Three.js bounds 变化；直接局部 invalidation 会有 stale bounds 或边序错误风险，未运行候选、未更改现有全图策略。

## 最终验收与复现

- Windows x64 / Node.js 24.24.0，同一最终树：repository、domain boundaries、convergence、planning、assets、world viability 及三项 TypeScript 检查通过。
- Vitest：628 文件、3,331 passed，3 skipped，0 failed。首轮组合发现 2 个真实口径回归，修复后重新全量；未调用外部 LLM、GPU 生成服务。验收命令：

```sh
node node_modules/vitest/vitest.mjs run --maxWorkers=2 --exclude tests/e2e/generated-cup-runtime-e2e.test.js --exclude tests/agent-host/dsh-live.test.js
```

- 实际 production build + Chromium：4/4 passed，无失败或报告跳过。覆盖 3 个原生 IndexedDB v1 库原 key 读取、更新和删除，Studio 原生物体通过真实本机 HTTP MCP 执行拾取/搬运/放置/solver contact、撤销重做、保存恢复和非均质截图；普通源目录与 reading desk 原生适配。未启用外部样本专用开关。

```powershell
$env:AGENTSCAPE_TEST_PORT='42891'
node node_modules/@playwright/test/cli.js test tests/browser/asset-record-compat.spec.js tests/browser/three-source-adapter.spec.js tests/browser/native-carry.spec.js --workers=1
```

- 离线行为评测：

```sh
node dev/benchmarks/benchmark.mjs --service-passage
```

环境说明：原 npm ci 遇到慢取包，使用隔离的已有依赖副本并补齐缺失文件、核验 semver 7.8.6 锁定哈希、构建 44 个离线库。结果不代表全新 npm ci 或远程 CI 已通过。

## 尚未覆盖的边界

本轮不把 10,000 逻辑索引等同于 10,000 同时渲染/碰撞物体；未做新的 RTX 4060 全规模渲染对比、付费模型基准或陌生外部 R3F/GLB 全样本覆盖。离线 scripted 参考控制器并非真实 LLM 得分，模型调用成本为 0、机器成本未知。独立原生 SDK 功能分支不是本次集成目标；保留测试用于与后续开发者入口进行验证。

后续建议优先合并稳定修复再以同一评测协议运行有授权的真实模型和分档渲染/物理压力测试。对于图局部失效，只在已有统一 mutation authority 与可证明 dirty generations 时重议。
