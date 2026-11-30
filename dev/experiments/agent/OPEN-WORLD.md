# 开放式世界实验 001

目标不是维护固定关卡，而是验证真实 Creator Agent 自由创作、视觉评审迭代、陌生 Explorer Agent 自主探索、持久化恢复与独立证据。所有阶段沿用现有 Studio / Code Project / Pi / MCP；不改变 Runtime，不新增依赖。

## 实验角色与证据

- Creator：由 AgentHost 创建独立 `world_<id>` 草稿，Pi 使用现有 Studio MCP，自由编写 Three.js，并调用现有 VisualReview 进行最多 2 轮修订（可配置 1–3）。视觉评分是模型判断，不是物理证明，也不保证人类美术评价。
- Explorer：重新创建 Pi 上下文；只暴露四个工具（observe/interact/job/verify）。观察只投影公开项目实体、状态和动作契约；没有源码、文件编辑、创作者对话或 host shell。动态发现的可验证动作才允许执行，每轮最多 12 个 Job，禁止跨轮复用 Job。此为工具层角色隔离，**不是恶意 JS 安全沙箱**。创作者应为可信模型和源码；建议使用专用浏览器环境，不使用包含敏感数据的站点或浏览器配置。
- Evaluator：独立检查运行时身份、修订、真实 Job 终态、动作前后公开状态及 `state-equals`。同一 target/name 只记一次，必须至少两个不同动作；恢复后再成功执行至少一个未计分的新动作。只使用 Creator 提供的项目定义验证器不算通过；状态证据仍为项目语义，不宣称真实物理验收。
- Restore：使用现有 Code Project 保存时的帧/写入冻结，保持原仿真状态，关闭、重新打开、运行新实例；校验相同 project ID、不同 runtime ID、源码/模块/资源摘要一致、公开持久状态和动作契约一致；旧 Job 不可查询，实际时间和帧计数必须继续推进，新 Agent 继续探索并保存最终作品。要求公开 read() 状态为可持久、稳定的交互状态，瞬时动画计时放在私有变量。
- Fail closed：任一阶段失败或超时，报告为 failed/cancelled，保留已经产生的证据，不用模拟模型或手写关卡替代。

## 下一轮执行（本轮仅编写，尚未运行）

在 PC2 AgentScape 根目录启动三个终端。先确认三个端口空闲，避免覆盖其他任务。使用独立的预览端口/浏览器 origin；不要连接其他正在运行的 Studio 实例。

1. 构建与启动预览：`node node_modules/vite/bin/vite.js build --outDir D:/temp/agentscape-open-world-dist`，然后 `node node_modules/vite/bin/vite.js preview --outDir D:/temp/agentscape-open-world-dist --host 127.0.0.1 --port 15181 --strictPort`。
2. 执行 `node dev/experiments/agent/002-open-world.mjs`。私有 `.env.local` 配置沿用现有 AgentHost，不输出 token/API key。实验默认请求禁用模型 thinking，防止上一轮 reasoning 耗尽输出预算；提供商可能不支持该参数，可以显式设置 `AGENTSCAPE_EXPERIMENT_DISABLE_THINKING=0`。
3. READY 后在 Ego Lite 打开 `http://127.0.0.1:15181/studio/?page=world&mcpPort=39181`，保持该标签页连接本机 MCP（如自动连接被禁用，通过 Studio 开启）。脚本等待连接最多 120 秒；从创作到恢复全过程默认总预算 15 分钟。

可选参数：`--studio-port 15181 --mcp-port 39181 --agent-port 39182 --timeout-ms 900000 --visual-revisions 2 --output artifacts/open-world --explorer-model <model> --goal "<open-ended creative goal>"`。Explorer 可使用另一个模型，但即便相同模型也不共享对话。实验仅启动独立 MCP/AgentHost，不会部署服务或自动发布世界。

先运行定向测试：`node node_modules/vitest/vitest.mjs run tests/integration/open-world-experiment.test.js`。真实模型实验后检查 `report.json`，只有 status=passed 且视觉、两个探索阶段及恢复均有实际证据时才算完成。最后再运行现有全量回归和浏览器检查。不要把构建成功、脚本启动或 Agent 文本声明当作实验通过。

## 输出

每次运行独立目录 `artifacts/open-world/<run-id>/`，包含 report.json、configuration.json、events.jsonl、creator.json、created/explored/restored/final 真实 JPEG、独立 action 证据、score、before-close/after-reopen/final 的完整可移植 Code Project、保存回执元数据、旧 Job 检查。完整世界 JSON 含生成源码和资源，仅供本地实验与显式导入，不自动提交。初始错误/中止保留报告；部分产物只有对应阶段实际完成才存在。

原 Beyond Reality 固定示例不受本实验修改。
