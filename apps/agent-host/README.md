# AgentScape Agent Host（Pi / DeepSeek Harness / 自定义适配器）

Studio 的 **WorldRuntime 始终在浏览器中**。这个 Node Agent Host 只负责模型 Agent 的运行；
Pi / DSH 通过同一个 **受限的 AgentScape MCP** 接口操作当前 Studio 世界。

## 接入自己的 Agent 框架

在**受信任的 Node 启动代码**中注册，不用更改引擎或把依赖加进 Core。下面这个最小适配器直接观察当前 Studio 世界，不需要模型或 API Key：

```js
import { startLocalAgentStack } from './apps/agent-host/local-stack.mjs';

const observer = {
  id: 'room-observer', label: '房间观察员',
  async run({prompt, tools, signal}) {
    const observe = tools.find(tool => tool.name === 'scene_observe');
    const result = await observe.execute('observe-1', {});
    return {message: result.content.find(item => item.type === 'text')?.text};
  }
};
const stack = await startLocalAgentStack({adapters: [observer]});
// Studio 连接本地世界后选择“房间观察员”；退出时调用 await stack.close()。
```

- 两个入口都支持 `adapters`：上例启动本地 MCP 与 Host；已有 MCP 时用 `createAgentHost({config, adapters})`。这是源码入口，不是新的 npm 包。
- `id` 使用小写字母开头的短横线名称，不能覆盖 Pi、DSH、Legacy 或其他已注册名称；`label` 仅展示。可选同步 `isAvailable()` 在启动时判断框架是否已配置。只公开 ID、标签和可用性；凭据保留在注册端的闭包里。
- 自选框架将提供的 `tools` 转成自己的工具格式，每项包含 `name/label/description/parameters`。逐一等待 `execute(callId, args)`；每次新调用使用唯一 ID，不要盲目重复写操作。请将 `signal` 传给模型，取消时及时停止；忽略取消的 Node 代码不能被跨进程强杀。返回后不能继续使用工具，已发出的调用须先结束，取消不会回滚写入。HTTP 客户端请显式调用 `/cancel`，不要把断开连接视为取消。
- 适配器可返回 `message`、`usage`、`finishReason`；不能自行宣布任务完成。Host 只根据实际工具调用记录和重新读取的世界状态验收。只读动作是 `no-mutation`，不代表完成了创建或修改任务。
- 注册的是可信任的 Node 代码，**不是运行不可信插件的沙箱**。不扫描目录、不从浏览器安装模块，不给模型 Shell、本地文件或凭据。工具仍遵守原有 Studio 受限 MCP、会话及项目的权限；SDK、Home 策略和原有模式未改变。第三方框架包须由开发者自行集成并验证。
- 通用 Host 使用官方 MCP 客户端；只在选择内置 Pi 或 DSH 时加载对应后端。默认 `npm ci` 不安装 Pi 或 DSH；未独立安装或配置不完整时，Host 报告不可用并拒绝执行，不会自动安装或切换不受限后端。

## 可选：角色音频判断

可信宿主可通过 `startLocalAgentStack({audioDecisionClient})` 为已授权的角色按片段提供分类、判断和评分。同一宿主共用一个客户端，默认保持关闭；[音频权限及接口](../mcp-server/audio-decisions.md)。

## Home：让策略逐步操作已绑定的世界

`HomeEpisode.js` 是可选的单任务入口，不改 Studio 的 Pi/DSH 流程。调用方先绑定**一个世界、一个角色和一个只读验收器**，不能让模型决定绑定对象。一次任务的最小接法：

```js
const result = await runHomeEpisode({
  objective, observe: perception.observe, act: perception.act,
  decide: policy, verify: readGoalFromWorld, maxSteps: 24, timeoutMs: 60000, signal
});
```

- `observe({signal})` 返回当前角色可见的普通 JSON 数据，包括 `revision` 和 `actions: [{id,label,...}]`。不要放全图、内部实现、隐藏目标、凭据或答案。这里的 revision 由所用适配器定义，不等同于全世界的原子事务。
- `decide({objective,observation,history,previous,step,signal})` 只能返回本次看到的 `{actionId}` 或 `{done:true}`。仅标为 `input:'text'` 的动作接受 `{actionId,text}`，最多 256 个 UTF-16 单元，控件声明更小上限时从严，不允许自行指定 URL、选择器或其他参数。Host 取出原始动作再调用适配器，策略不能改动作参数；策略可用函数、外部交互客户端或模型，不内置找杯子的路线。
- `act({action,expectedRevision,signal})` 必须重新核对权限、视图和动作，并返回 `applied/stale/rejected/unknown`。只有**确认没写入**时才能返回 stale 或 rejected。失联、取消中途的写入或未知回执立即停止，不自动重试。
- `verify({signal})` 独立读取世界，返回 `{passed:boolean,...}`。回执成功、模型认为完成，都不是验收；验收数据不会回传给策略。同步/异步函数均可。取消与超时不会撤销已派发的写入。
- Node 端使用模型时，可将 `decide` 设为 `createHomeModelPolicy({configuration:{baseUrl,modelId,apiKey}})`（`HomeModelPolicy.js`）。复用现有 JSON 模型客户端；只发送目标、当前可见观察以及自身动作历史。普通 SDK 不加载模型依赖或读取凭据。没有调用真实模型时，不应把结果称为模型成功率。

从仓库实际试用（需要项目依赖和本地 Playwright Chromium）：

```sh
node dev/benchmarks/home-episode.mjs blind-a
# 另外三个独立场景：blind-b / blind-c / blind-d；Agent 自己的隔离电脑：desk
```

默认模式不调用模型。stdout 每步输出一条 JSON：仅含任务、当前观察和上次动作。stdin 回复 `{"actionId":"本轮可见的 id"}`；已观察文本框可额外传 `text`。回复 `{"done":true}` 可停止，但不会绕过验收。最后一行 `type:"result"` 给出是否实际达成；未达成使用非零退出码。

需要模型实际决策时，**显式**设置服务端 `AGENTSCAPE_LLM_BASE_URL / AGENTSCAPE_LLM_MODEL / AGENTSCAPE_LLM_API_KEY` 后运行 `node dev/benchmarks/home-episode.mjs blind-a --model`。此模式可能产生模型调用费用；默认模式既不使用该密钥，也不会因为机器已配置密钥而切换模型。

## 模型提案接口：能纠错，但不能代替验收

模型格式错误与执行失败不是一回事。以下是在实际代码入口中核对的边界：

| 入口 | 反馈/处理 | 必须保持的判定 |
| --- | --- | --- |
| 严格任务编译 TaskCompiler | 从原 Zod 生成 JSON Schema；仅无效 JSON、截断、字段、原文引用或计数错误，可在同一总时限内重提完整 JSON 一次；`compilation.status` 区分 rejected / unavailable | 原文精确引用、数量、覆盖率、确定性基线、实际验收不变；合法的不完整草案仍需人工 review |
| WorldFromBrief / EvolutionCreator | 已有原始上轮响应与最多三轮；补充完整 schema 字段路径和实际碰撞的对象、部件、深度、容差 | 保留隔离试验、物理求解、独立判据、审批；不自动修改几何或接受错误候选 |
| ProcessBlueprint | 已有字段、拓扑及真实碰撞反馈，最多三轮 | 保留原拓扑与物理执行 |
| HomeModelPolicy | 按当前可见动作生成 schema，`action` 与 `actionId` 明确同义；无效模型决定先重新观察，仅修一次并计入原 maxSteps；独立的 `rejections` 不进入实际动作 trace | 精确动作 ID、文本限制、revision、权限、真实 judge；未知写入结果不重试；普通回调语义不变 |
| Life 自由探索 / 研究 | 现有动态工具 schema、原生工具或 JSON、原配额内一次修正、单独记录拒绝 | 不加权限或伪造观测/独立试验；普通规则和传统回调维持原行为 |
| NPC 草案 / 安全恢复 | 现有目录引用审查、明确错误和 UI 用户重新生成；暂不自动增加请求 | 原目标、依赖、候选导航、版本预览与用户应用仍由宿主决定 |
| VisualReview | 已有同帧格式修正与世界版本复核 | 不替代物理验收或接受过期画面 |
| MCP/WorldIR/SkillRegistry、Legacy Gateway | 现有工具 Schema、调用前验证、序列/反馈；无效原生 JSON 参数仍严格拒绝 | 工具白名单、存档和外部数据格式、权限、调用参数与实际证据不放宽 |

对照基线 `81ad3d4` 的离线入口实测（固定响应策略，不是在线大模型成功率）：任务字段 `count:"4"` 原来 1 请求后被误报不可用，新版在第二次返回正确数字后生成 7 项原需求校验；Home 的 `action:"switch"` 原来无写入地结束，新版 1 请求、1 写入且独立 judge 验收；展览候选 malformed size 原来三次都是通用错误，新版先给字段路径，再报告两个牌子碰撞深度约 0.4m（原容差 0.005m），第三次修正后的两个独立物理试验均通过，仍是待审批。

不对所有模型响应全局猜字段、丢弃未知参数、强制改类型或自动替换用户意图。其他普通 Life 策略仍用原选择接口；若发现实际格式问题，按具体协议处理，而不是给所有回调增加请求。可复现离线测试（HTTP 响应为 mock，世界碰撞及关节试验为真实模拟执行）：

```sh
npx vitest run tests/agent-host/task-compiler.test.js tests/agent-host/world-from-brief.test.js tests/agent-host/home-episode.test.js tests/agent/structured-tool-diagnostics.test.js
```

## 安装和启动

在 PC2 AgentScape 根目录：

```powershell
npm ci
# 按需选择一个或两个内置后端，各自使用锁文件
npm run agent:install:pi
# npm run agent:install:dsh
# 终端 1：启动受限 MCP + Agent Host（自动生成私有 MCP Token）
npm run agent:stack
# 终端 2：Studio 界面
npm run dev
# 可选终端 3：仅 Legacy 自研 Agent 的模型网关
npm run agent:gateway
```

推荐使用 `agent:stack`：MCP Token 在 Node 本地进程内随机生成，不需要手动配置。若已有 MCP Server 正在运行，才使用单独 `npm run agent:host`，并在 MCP Server 与 Agent Host 的私有环境中配备匹配的 Token。

本地运行应在 Agent Host 的私有进程环境提供：

- `AGENTSCAPE_MCP_TOKEN`：仅分离启动时必填，且必须与 MCP Server 对应；`agent:stack` 会自动生成。**勿将 Token 写入前端、Git、localStorage 或页面源码**。
- `AGENTSCAPE_MCP_URL`：缺省 `http://127.0.0.1:39015/agent-mcp`。Host 只连接回环 HTTP 的 `/agent-mcp`。
- `AGENTSCAPE_LLM_BASE_URL` / `AGENTSCAPE_LLM_API_KEY` / `AGENTSCAPE_LLM_MODEL`：Pi 使用 OpenAI-compatible NewAPI。也会读取既有 `AGENTSCAPE_TEST_LLM_*` 私有值作为本地开发兜底。

DSH 还需要显式设置 `AGENTSCAPE_DSH_RESTRICTED=1`。默认通过 `dsh-newapi.patch.yml` 使用与 Pi 相同的 NewAPI 配置；
也可设置 `AGENTSCAPE_DSH_PROVIDER` 与 `AGENTSCAPE_DSH_MODEL` 选择经过审核的其他模型路由。
DSH 需要单独的进程运行时，使用同版本的 `@deepseek-ai/dsh-sdk-client` 和 `@deepseek-ai/dsh`。两个后端依赖分别安装在 `apps/agent-host/backends/pi` 与 `apps/agent-host/backends/dsh`；安装后重启 Host。无需改动根依赖、SDK 或世界存档。
默认补丁 `dsh-restricted.patch.yml` 关闭 Shell、文件系统工具和工作目录工具，仅保留 AgentScape MCP 工具。
**任何修改此补丁、默认 Profile 或 DSH 供应商的行为，都必须重新检查 `dsh --dump-config` 并做权限审查。**

DSH 启动方式目前属于受限技术预览；若 MCP 不可达、补丁不可用或凭据不完整，Host 应明确失败，不会自动退回无隔离的 Shell。

## Studio UI

Studio 任务页可选择 Legacy、Pi 和 DSH。Host 位于 `127.0.0.1:8789`。
`GET /health` 只输出后端配置状态，不包含密钥；`POST /run` 可选择 NDJSON 事件流；`POST /cancel` 请求取消。
浏览器只连接 loopback Host，不接收 MCP 或 NewAPI 密钥。
Pi / DSH 共用同一世界会话，通过 `worldSessionId` 标识，禁止并行写入同一 Studio 世界。

## Pi / DSH 统一执行与验收

- `AgentExecution.js` 只抽取必要的工具名、操作、目标 ID、执行状态及 `scene_verify` 验收条件；不会保存生成的源代码或全部 LLM 对话。
- Pi 的 SDK 完成事件、DSH SDK 的 `tool/call` / `tool/result` 统一生成 `execution`；两个后端不再直接宣布 `completed`。
- 默认 world 模式下，AgentHost 直接把原始用户需求发送给 Pi/DSH，不预先调用 TaskSpec/TaskCompiler，不强制指定预编译对象 ID 或固定关系。只有启用 strict 模式才加载 TaskSpec 与 TaskCompiler，并将模型候选要求用于独立语义验收。
- `AgentHost` 在两种 SDK 结束之后调用同一个 `finalizeRun()`。存在已提交世界变更时，必须有晚于最后一次变更的显式 `scene_verify`。
- Host 使用受限 MCP 确认任务前后是同一世界会话（DSH 预先绑定；Pi 比对 SDK 会话），重新读取当前 Studio Scene Revision、验证 Agent 声明的后置条件；strict 模式还会复核额外编译的用户需求条件。世界有效性与新增实体存在性始终纳入检查，证据过期、失败操作未恢复均返回 incomplete。
- 针对新建 Code Project，还必须确认项目 ID、runningRevision 及保存结果。默认 world 模式允许没有注册语义实体的纯 Three.js Scene；需要验证具体交互或 strict 任务条件时仍需可观察的实体/动作证据。本改动不提供 JavaScript 沙箱隔离。
- 统一返回 `agentscape.agent-run` v1，保留 `taskStatus`、`execution`、`verification` 与 `unresolvedMutations`，并增加 `world`（worldSessionId、projectId、projectRevision、sceneRevision）。
- `run.finished` 只由 Host 在最终验收后发出，适用于普通 HTTP 与 NDJSON 事件流。
- Pi 的 `model.turn` 事件记录真实模型停止原因、工具调用数与服务端报告的 Token 用量，不保存内部推理内容；`usage` 累计所有 Pi 创作及视觉修订轮次的模型调用量，`reportedCalls` 明确多少次具有真实用量。视觉模型调用用量在 `visual.reviews[].usage` 单独记录。没有供应商价格时不估算费用。
- `scene_verify` 只接受可由当前场景直接验证的条件；`no-unresolved` 需要完整 Agent 执行日志，由 Host 独立检查，不能作为 Scene 断言。执行记录保留失败验收项的有界 ID、kind 与原因码，避免只有笼统的 SCENE_UNVERIFIED。
- 对 Host 绑定的新建项目，模型输出截断或完全空响应时最多追加一次针对同一项目的恢复请求，鼓励小而完整的源码文件/补丁；仍失败则拒绝验收。对于已经验证支持对应参数的 NewAPI 路由，可设置 `AGENTSCAPE_LLM_DISABLE_THINKING=1`（`chat_template_kwargs.enable_thinking=false`）与 `AGENTSCAPE_LLM_STREAM_USAGE=1`（`stream_options.include_usage=true`）。视觉评价可单独配置 `AGENTSCAPE_VISUAL_DISABLE_THINKING=1`，同模型默认继承创作开关。

**验收范围**：默认 world 模式仍复核当前 Studio 世界会话、项目运行修订、Agent 声明的 scene_verify 条件、变更实体存在性和 world-valid；未通过真实检查不能冒充成功。返回的 verification.scope 为 world-state，不代表用户语言中的全部要求或视觉质量已经验收。strict 模式额外要求 TaskSpec 条件，scope 为 task-criteria；视觉模型评价单独通过 `visual` 字段呈现，未通过时不宣称整个任务已完成。
### 默认视觉反馈与自动修订（Studio Code Project）

- 对**新建代码世界**，默认 `AGENTSCAPE_VISUAL_REVIEW_MODE=auto`：Pi/DSH 写入、运行、保存并通过世界状态验收后，Host 通过 `scene_capture(operation=capture)` 取得当前 Studio WebGL 真实帧（JPEG，最大 768×432，base64 上限 240000 字符）。不生成替代性示意图。
- Host 使用现有 OpenAI-compatible 模型端点发送截图和原始用户要求，对格式不合规或输出截断最多重试一次（同一已验证画面、总超时不延长），要求 JSON 形式返回 `accepted`、0–10 评分、可见问题及具体源码修订建议。默认沿用 `AGENTSCAPE_LLM_MODEL`；可用 `AGENTSCAPE_VISUAL_MODEL` 指定**具备图像输入能力**的模型；`AGENTSCAPE_VISUAL_TIMEOUT_MS` 缺省 30000。
- 若视觉模型评价为不合格，Host 向原 Pi/DSH 后端再提交一次包含反馈的修订任务；Agent 继续使用当前 Studio 项目（原项目 ID 和世界会话），写代码、运行、保存、`scene_verify`，然后重新截图评价。默认 `AGENTSCAPE_VISUAL_MAX_REVISIONS=2`（最多 3 次视觉评价和 2 次源码修订，可配置 0–3）。
- `AGENTSCAPE_VISUAL_REVIEW_MODE=on` 对编辑已有运行中代码世界的已完成任务也启用视觉评价；`off` 禁用。`auto` 只针对 Host 新建的代码世界，不对所有非视觉操作收费。
- Host 新建代码世界的最终验收要求最后一次场景修改（包括撤销/重做）之后成功保存。`savedCheckpoint` 记录项目 ID、源码修订、独立 Runtime ID、场景修订和保存内容 SHA-256；缺失或与实时独立验收不一致时拒绝完成。它是本机保存证据，并不表示已发布到共享仓库。共享发布仍需用户明确操作。
- 截图及评分绑定 `worldSessionId`、`projectId`、`runningRevision`、`runtimeId`、`sceneRevision`。模型调用之前必须与 Host 刚通过的世界验收一致，返回后再次检查；即使重跑相同源码、数字修订碰巧相同，也不能复用上一 Runtime 的评价。JPEG 只发送给选定的模型端点，不出现在 NDJSON 事件/运行日志中；事件只提供轮次、评分和修订摘要。
- `visual.status=passed` 表示**模型对可见画面的主观评价通过**，不是客观视觉质量保证，也不代表物理和交互真实完成；后者仍由原有 Finalizer 独立验证。截图不可用、模型不支持图像、修订号变化或修订次数用尽时，任务返回 `incomplete`、`verified:false` 并注明原因，不会伪装成功。

```powershell
# 可选：为视觉评价单独选用支持图像输入的模型
$env:AGENTSCAPE_VISUAL_MODEL = 'your-vision-capable-model'
$env:AGENTSCAPE_VISUAL_MAX_REVISIONS = '2'
$env:AGENTSCAPE_VISUAL_REVIEW_MODE = 'auto'
npm run agent:stack
```

自动视觉闭环使用默认的自由 Three.js 运行路径，无额外人工批准或固定对象词表。**该功能会增加视觉模型 API 调用费用**。本地测试覆盖真实 Chromium 截图、MCP 图片传输与模拟多模态模型驱动的反复修订；真实付费模型的效果和复杂场景视觉质量仍需另行评测。
## 安全和已知限制

- `/agent-mcp` 是对原 `/mcp` 的服务端工具级白名单，含限定 MCP 兼容路由；`/mcp` 仍保留给原有 MCP 客户端。
- Pi 的工具均使用同一个 MCP 权限/校验路径；不向模型提供 Shell、原生文件系统或可信代码执行。
- DSH 的官方 SDK 子进程不等于沙箱。默认 profile 有宿主访问能力，必须验证补丁实际将这些工具禁用。
- 取消时不回滚已提交的世界操作；未知状态必须重新观察，不能盲目重发。
- **Pi/DSH Agent 的自然语言结束不是世界验证证据。** 无明确 Runtime 验证时返回 incomplete。
- DSH 使用本地模拟 NewAPI 与真实 MCP 做过工具调用端到端测试。新增视觉回路已验证真实 Studio WebGL、MCP 截图与模拟图像模型驱动的源码再运行；**尚未完成真实付费视觉模型的苹果树质量评测**。切换引擎本身不会提升有机资产的视觉质量。
- Agent Host 目前是 PC2 **本地开发服务**。正式远程部署需要端到端身份验证、CSRF 防护、TLS、任务流持久化与按世界粒度调度；不能仅将 loopback 端口公开到互联网。

## 验证

```powershell
npm run test:agent-host
# 以下仅在相应后端已安装后运行，不使用真实付费模型
npm run test:agent-backend:pi
npm run test:agent-backend:dsh
npm run typecheck
npm run build
node_modules/.bin/dsh.cmd --profile sdk-minimal --patch apps/agent-host/dsh-restricted.patch.yml --dump-config
```

### 可选严格任务编译

- 默认 AGENTSCAPE_TASK_ACCEPTANCE_MODE=world（或留空）直接执行用户要求，不调用 TaskCompiler。显式设置 AGENTSCAPE_TASK_ACCEPTANCE_MODE=strict 时才额外编译任务，复用已有 OpenAI-compatible 模型接口，Golden Tasks 无需再次调用模型。超时默认 15 秒，可由 AGENTSCAPE_TASK_COMPILER_TIMEOUT_MS 调整；模型不可用或语义不确定时，仅严格模式会转为 review-required。无效模式会明确报错而不会静默关闭验收。
- 每项需求包含源文本 quote，严格 Zod Schema 限定为 entity（数量展开）、relation（五种可验证空间关系）、action（必须有独立执行证据）、state、visual 或 unverifiable。Host 检查原文引用、显式数量、粗粒度文本覆盖、条件数量上限；不接受模型返回任意 scene_verify 参数。
- strict 模式下无法解析、超时、超量或模型接口失败时回退为 review-required；只有视觉回路未启用或不可用时，视觉外观才会维持未验收状态。默认 world 模式不因无法表达的关系或外观要求阻止 AI 运行，但不能把已验证的世界状态声称为全部自然语言需求完成。
- 原始 Golden Task 条件在合并时优先保留。AgentRunFinalizer 在同一世界修订上独立复验；模型声明 complete:true 不构成成功证据。
- **当前限制**：原文引用和文本覆盖比例不能严格证明模型没有遗漏语义；暂未加入第二模型交叉审核或人工任务规格确认 UI。视觉评分已由单个可选视觉模型提供，不应当作独立于该模型的客观验收。通用任务的完成状态只证明已列出、受 Runtime 支持的结构化条件，不能保证主观视觉品质。
- 可运行 npx vitest run tests/agent-host/task-compiler.test.js tests/agent-host/task-spec.test.js 验证新编译与旧任务回归。

### TaskCompiler 真实模型诊断与配置

- 对 NVIDIA Nemotron 3.5 系列，编译请求自动传入 chat_template_kwargs.enable_thinking=false；这只影响任务规格解析，不改变 Pi/DSH 正式 Agent 的推理设置。官方 NIM 文档表明推理开启时 max_tokens 可能全耗在 reasoning 而导致 content 为空。
- 通过 AGENTSCAPE_TASK_COMPILER_MODEL 可覆盖仅用于任务编译的模型 ID；AGENTSCAPE_TASK_COMPILER_DISABLE_THINKING=1 可为其他兼容模型显式关闭思考。不向未知模型自动发送该模型专属参数。
- 当模型返回 finish_reason=length 且没有可用完成结果时拒绝验收，不允许将 reasoning_content 当成任务 JSON。默认 15 秒超时保持不变。
- TaskCompiler 输出只保留白名单内的 diagnosticCode（如 TASK_COMPILER_TIMEOUT、TASK_COMPILER_OUTPUT_TRUNCATED、TASK_COMPILER_SCHEMA_INVALID），不保存模型响应正文、API Key 或链路详情。
- 真实模型可能将“四个轮子”错误解释为 wheel_count=4，或将“车门能够打开”解释成 door_openable=true。编译器明确拒绝这类将实体/动作要求替换成普通属性的情形。源文覆盖率不能证明所有语义都已理解，必须继续建设更系统的需求完整性验收。
真实模型评估见 docs/agent-task-compiler-evaluation.md；可使用 node dev/evaluate-task-compiler.mjs 复测。

### 统一任务证据契约

最终结果的 evidence 字段按 structure、behavior、visual 与 persistence 分类，绑定同一运行实例和版本；必须逐项复核实际请求的条件。视觉要求未满足时不会标记 completed，修订失败时旧证据不能冒充当前证据。详见 [TaskEvidence](../../docs/architecture/task-evidence.md)。

### 私有世界 NewAPI 实测

在仓库根目录运行 `node apps/agent-host/private-probe.mjs`。此命令会通过本机配置的模型端点发出真实请求，可能计费。读取已有环境变量或 .env.local，使用与 Host 一致的 Pi 配置。请勿提交密钥。

测试启动一次性本地 MCP 世界，由 runPiAgent 选择观察、交互、查询任务和验收操作。提示明确要求使用自动接近动作并禁止额外导航。工具调用最多 18 次，模型运行超时 180 秒。检查开柜、取杯和放杯的任务验证结果、模型发起的场景验收和独立读回的杯桌关系。日志中的 ok 只表示工具调用返回，需查看任务 status、verified 和最后的 delivered。结束后移除临时世界。

该探针直接复用 Pi 后端及工具绑定，使用独立的场景工具子集，未经过 Studio 浏览器配对、Host HTTP 路由或最终验收器。它不测试整套咖啡店经营流程。远程模型输出有随机性，常规回归使用本地测试。



## 从一句话创建可运行的交互展区

此入口从 24 米见方的空地（只有地面与照明）开始。模型负责设计世界名、3–6 件机械草稿、部件几何和布局，其中一件有可运动的关节、用途及二步配方。第一版只受理“参观者发现并操作一个机构，再让它复位”的展区；不是任意脚本、地形生成、多任务生活或对主观美术质量的认证。

在仓库根目录用当前项目的 Node、已安装的依赖，以及已配置的 OpenAI-compatible 模型运行：

```sh
node --env-file=.env.local apps/agent-host/create-world.mjs "设计一间极地邮站：居民能升降投递旗，周围有包裹秤和路标。" polar-review
node apps/agent-host/create-world.mjs "复核同一份邮站候选" polar-release --proposal polar-review/candidate.json --approve
```

第一条只提案和试验，读取本地 `AGENTSCAPE_TEST_LLM_BASE_URL`、`AGENTSCAPE_TEST_LLM_API_KEY`、`AGENTSCAPE_TEST_LLM_MODEL`；只发一次请求，55 秒超时，最多 3000 **输出** token。审阅 `trial-report.json` 后，可按第二条对已生成候选重新验收，不再请求模型。若事先授权且想一条命令构建，可直接给第一条加 `--approve`。输出目录必须是新目录；不会覆盖已有项目。

候选只含数据，不能定义验收条件或执行代码。唯一允许的格式归一化是折叠没有变换、碰撞或关节的空根组，记录前后摘要；不会替作者改尺寸、坐标、电机或物理容差。宿主在两个不同布局的隔离 Runtime 实测，全部通过才可批准；复开新场景后，第三个角色根据自己的视野、兴趣与新授权选择行为。**不是按目标必须摆在镜头正中判定**；看不见、走不到、关节阻挡、没有权限都不能交付成功作品。普通物理行为和检查始终由引擎执行，模型不给自己发成功回执。

成功输出 `world.json`（可打开的初始世界）、`world-after-use.json`（体验后存档）及 `resident-evidence.json`（真实动作 Job）。运行 `npm run dev` 后进入 `/apps/starter/` →「打开存档」选择 `world.json`（Starter 限 256 KiB，左侧拿杯课程不适用于新场景）；较大的包可用 SDK 的 `AgentScape.open({bundle,canvas})`。世界包只保存内容，不授予其他宿主运行配方的权限。`--proposal` 的结果标作本地重放，而不是一次新的在线生成；自动化测试使用明确标记的 synthetic fixture。

### 同一入口：用两个独立设备完成一个实测目标

`--process` 启用可选的水热工艺宿主。只想体验时不需要模型、API 密钥或 GPU：

```sh
node apps/agent-host/create-world.mjs "修复间" dew-review --process --proposal examples/evolution/dew-workshop.json --approve
```

在 Starter 的「打开存档」选择 `dew-review/world.json` 可看实际布局与几何。Starter 只负责打开世界，**不加载工艺控制权限**。同目录 `resident-evidence.json` 可看实际选择顺序、作业、基线和目标后的温度／水量；`process-checkpoint.json` 是带状态的宿主检查点，并非可独立授予权限的安装包。

换成在线作者时使用已有 `--env-file=.env.local`，去掉 `--proposal`，第一次也去掉 `--approve`。同一个有限会话最多 3 次请求、每次 55 秒、最多 2200 输出 token，整轮限时 175 秒，成功即停；修复请求携带原始 assistant 输出与具体字段、引用、真实碰撞深度或动作失败诊断，不是丢掉上轮候选重新抽样。传输失败不自动反复调用。先看仅供本地主人审阅的 `round-01.json` 等逐轮证据（输入消息、原始输出、摘要、用量、错误，含不能解析的输出）、`candidate-raw.json` 和 `trial-report.json`；通过后可用 `--proposal .../candidate-raw.json --approve` 离线重新试验和批准。非法声明或试验未通过时不会创建正式世界；未计量的用量不是零。

**谁能决定什么？** 作者提供 4–8 个部件的名字、颜色、形状、基座尺寸和布局，以及哪两个控制件给同一物体供热、供水、从哪个储罐取水。中文等自然语言引用使用精确符号映射为内部安全 ID，不改坐标或尺寸，不猜测缺失引用。宿主用现有机械草稿、可信电表／热模型／种植床和两组隔离布局检验每个控制件；不再要求固定中心间距，而以实际 Rapier collider 窄相穿透检测拒绝大于 5mm 的跨物体/地面穿透，正常接触允许，装配内部由既有关节试验负责。居民根据当前目标缺口，仅从自己实际看见的用途里选；它可以走回以前看见的位置，但必须重新感知并产生新的真实物理回执，才会启动相应效果。批准前另有一个使用临时试验权限的独立居民综合试验，用宿主读数检查温度与水量，而不是听模型宣称成功。默认是 22°C 且 0.4 L，可由可信调用方设置 `thresholds: {bedC, soilL}`。试验世界关闭，不留正式权限；完成仍仅 awaiting-approval，须另行批准。

**边界：** 这是一种受限的两输入资源工艺，不是通用电路或任意新物理模型。两种控制件都编译成物理滑杆（名称、颜色不使滑杆成为真实旋钮）。目标读数是宿主向居民提供的工艺仪表，不代表角色有全知传感器。给已批准宿主的 `session.save()/reopen(bundle,newPolicy)` 可恢复进度，最新 8 个已知检查点需要新的使用策略；新进程不可仅凭旧 JSON 继承使用权。居民目前是按目标缺口和距离选择的确定性策略，不冒称第二个外部 LLM。

## 按需世界创造 Agent（Evolution Creator）

`createEvolutionCreator`（`apps/agent-host/EvolutionCreator.js`）是现有 Node Agent Host 的可选可信入口。它复用 TaskModelClient 和能力候选的隔离验收，不增加 Agent 框架、常驻进程或运行依赖。

本地示例（默认明确使用离线 synthetic provider，不调用模型/付费 API）：

```sh
node examples/evolution/create-observatory.mjs
```

显式配置 `AGENTSCAPE_EVOLUTION_BASE_URL`、`AGENTSCAPE_EVOLUTION_API_KEY`、`AGENTSCAPE_EVOLUTION_MODEL` 后，`node examples/evolution/create-observatory.mjs --llm` 才通过现有模型客户端发送最多两次请求。真实上游调用可能收费；示例不自动配置模型，也不从日常对话或居民运行中启动。宿主可将 `maxAttempts` 设为 1–3；每次传给上游的 `max_tokens` 是请求的生成 token 上限，不是保证的总账单上限。仅在上游报告 usage 时记录实测 token，不假报未计量部分。

触发可以是可信宿主接收的用户任务，也可以是现有 SceneFacade 中真实终态失败 Job（按 jobId 只读查证）。候选未通关时有限次反馈失败原因，沿用同一会话的实际前序 assistant 响应；独立判卷条件、持出布局坐标以及正在运行的 Scene 不发送给模型。通过也只返回 awaiting-approval，必须另由有权主体在同一进程使用真实报告身份/摘要批准；CLI 输出 JSON 是审计证据、不能重启后直接充当批准。正式世界不会自动载入试验实体、代码、技能或数据。

这是可信宿主调用入口，未来可由既有 Agent Host adapter、授权任务或事件触发器使用；尚未将普通 Life 居民调度更改为自动执行所有新技能，也没有自动定时与跨任务预算。下一阶段应在现有宿主统一调度中接入，不能把 CLI 的 fixture、模拟 HTTP transport 或真实物理实验冒称为真实 LLM 已经自主发明。
