# AgentScape 3.0：统一操作、原生 SDK 与远程控制基础验收（2026-12-24）

## 决策

基线：main `120bd017`，feat/native-object-sdk `20aa925d`，以及本地上一轮可靠性修复 `628aa5d2`。三者合于 `51b27d34`。本轮独立分支保留现有 Core/Engine/Studio、WorldRuntime、SceneFacade、SkillRegistry，不迁移目录、不新造一个 Runtime、不增加额外发布包。

- 本地原生 Three.js 对象直接由宿主控制；注册、语义、查询与生命周期由 Core 管理，不把每帧更新放进 JSON/RPC。
- 远程 SDK/CLI/MCP 共用认证后的操作目录、原参数 schema 和执行器。全 owner profile 22 项 V1 operation（60 MCP tools），scene-only 18 项；Agent/actor/project 保留既有权限。
- 请求与结果关联校验、会话/修订校验、幂等请求窗口与错误码复用。精确重试沿用同入口、同参数和相同 requestId；没有盲重连、自动写入重试或新授权入口。
- 查询任务终态与任务物理成功是不同概念；有效 status 读取可返回失败任务。批处理保留已执行、失败及未执行项，不宣称通用原子性。

## 12 阶段实际范围

| 阶段 | 本轮可用或核验 | 继续演化的边界 |
|---|---|---|
| 0 审计 | 真实仓库边界及兼容基线 | 不全量改名或拆包 |
| 1 协议 | 22 项统一 V1 远程操作 | 逐步扩充其余受权能力；非所有旧工具已迁移 |
| 2 Runtime | 复用现有执行器、历史与证据 | 不替换运行时或本地渲染循环 |
| 3 SDK | 原生引用、父子变换、注册/注销、实际查询、Node Client | 不保证任意本地对象都可远程编辑 |
| 4 Client | 连接、动态发现、请求关联、超时与权限 | 网络断线恢复、事件补发与长期持久幂等仍待验证 |
| 5 CLI | init、connect/doctor/status/world/object/query/inspect/scene/asset/task/op/call | dev/build 仍用 Starter 的 npm scripts；更细的物理/导航/仿真等专用命令待实现 |
| 6 MCP | 两个通用 V1 入口，现有工具继续可用 | 无额外权限，非所有工具有 V1 名称 |
| 7 性能 | PC2 六轮真实 1K/10K Three.js Group 测试，所有阈值达标 | 不是 10K GLB/刚体、WebGL/WebGPU 帧率或长时间内存压力验收 |
| 8 事务/存储 | 修订冲突、请求重放、部分失败、历史、存档恢复、场景导出 | 通用原子批处理、跨重启重放、任意协作冲突合并尚未实现 |
| 9 Headless | 真实 HTTP 无头世界、交互任务、存档恢复、物理证据 | 固定已有世界模板；不承诺任意原生渲染器无头执行 |
| 10 插件/资产 | 复用 host 注册、版本、销毁及 owner scoped 资产查询 | 无通用不可信第三方远程插件安装或插件市场 |
| 11 文档/包 | 使用指南、协议文档、性能实测、打包边界 | 未发布新 npm 版本、未部署生产 |

## 性能

[原始 JSON](native-object-sdk-2026-12-24.json)、[实测说明](native-object-sdk-2026-12-24.md)。10K 三轮注册 162.71–212.95 ms，ID P95 0.0011–0.0014 ms，within P95 1.473–1.759 ms，nearest P95 1.459–1.685 ms，直接写入 1K 位置 0.054–0.088 ms。采样的是 CPU Group 对象及查询，不计网络、物理、渲染、GLB 加载。现有实时查询满足阈值，因此不添加未经收益证明的额外索引。

## 复验入口

- `node dev/validate-repository-architecture.mjs`、`node dev/validate-domain-boundaries.mjs`、`node dev/validate-convergence.mjs`。
- `node dev/experiments/world/002-world-viability.mjs`：真实路径/控制器、具身任务、持久化与验证证据。外部实时模型生成与规划不在离线验证范围。
- `node node_modules/vitest/vitest.mjs run tests/contracts/world-operation-protocol.test.js tests/mcp/remote-cli.test.js tests/mcp/remote-mcp.test.js tests/mcp/client-response-correlation.test.js`。
- `node --expose-gc dev/benchmarks/native-object-sdk.mjs`。
- `npm run sdk:verify:packages`。
- [协议契约](../architecture/world-operation-protocol.md)、[SDK 与 CLI 使用指南](../../sdk/engine/README.md)。

## 验收结果


- 完整离线 Vitest（代码 `4c53b432`）：635 个测试文件全部通过，**3356 passed / 4 skipped / 0 failed**，3360 项。排除需外部在线模型/服务的 generated-cup-runtime-e2e 和 dsh-live 两个文件；其余默认 skip 保持不变。首轮 3 项失败（旧 MCP 目录断言与 watchContacts 目录缺口）均已修复，未删减原有断言。原来的工具数断言改为精确新数量、操作全集及 scene-only 禁止执行、Agent 和跨 owner 拒绝。
- 最后一个协议语义修复 `eb9a81ae` 后：6 个有关契约/真实 HTTP/CLI/工作台测试文件 45/45；独立 physics-events 6/6；最终代码的 repository/domain/convergence、根和两个 SDK 类型检查均通过。全套统计属于前一提交，新增一个任务状态测试已通过单独复验。
- 实际 Chromium（生产 Vite build，修复前一阶段 `5af94da5`）：4/4，既有 IndexedDB 兼容，真实 Studio MCP 操控原生 Three.js 刚体，普通 Three.js 目录导入和书桌证据。后续工作台修复有 Rapier/Jolt 的真实测试，未再次全量运行浏览器。
- 最终代码 `eb9a81ae`：Core、Engine、Studio 均实际构建并通过三个包的 npm pack 内容检查；Core 真实离线独立安装和调用通过。Core 9 files/7903 B，Engine 678 files/18845880 B，Studio 464 files/52851576 B（压缩 tarball 字节）。Engine 实际构建产物启动私有 loopback MCP，CLI doctor 返回授权，发现 22 operation / 60 tools，创建、查询和关闭工作流通过。未执行完整 Engine 网络安装或发布。
- 本轮原生 CPU 基准在独立提交上完成，原始报告保留。源码、测试、证据均为本地独立分支；主线及原开发工作树未覆盖。未推送或发布。
