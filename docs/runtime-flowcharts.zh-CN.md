# AgentScape 核心执行流程

本文从当前工作区的代码入口出发，覆盖 Studio 启动、仿真推进、Agent 决策、世界持久化、MCP 请求分发和生成管线。每张图下方都附有可继续追踪的源码入口。

## 1. 运行入口与共享核心

```mermaid
flowchart LR
    User["用户"] --> Studio["Studio<br/>浏览器编辑器"]
    Developer["开发者"] --> Observatory["Observatory<br/>工作区、实验室与诊断"]
    Client["外部 MCP 客户端<br/>含 Agent Host 的 MCP 客户端"] --> MCP["MCP Server"]
    MCP --> Headless["独立世界会话<br/>HeadlessWorldHost"]
    MCP -->|"实时桥接"| Studio
    Studio -->|"完整运行时"| Composition["createSession<br/>应用装配"]
    Headless --> Composition
    Composition --> Scene["SceneFacade<br/>场景操作接口"]
    Composition --> Registry["SkillRegistry<br/>技能与执行策略"]
    Composition --> World["WorldRuntime<br/>世界状态、仿真与历史"]
    Scene --> World
    Registry --> World
    Composition --> Generation["GenerationRuntime<br/>生成任务与产物协调"]
```

Studio 和无界面 Host 共用 `createSession`。应用层装配资产模块、场景接口和技能，并在存在渲染容器时挂载渲染系统。各宿主驱动自己的仿真。Observatory 由独立页面启动，通过实验室激活控制器切换诊断场景。见 [createSession](../application/createSession.js#L15)、[HeadlessWorldHost](../apps/mcp-server/HeadlessWorldHost.js#L22)、[Observatory](../apps/observatory/main.js#L120)。

## 2. Studio 打开页面与激活世界

```mermaid
flowchart TD
    Entry["加载入口，解析环境和 URL，创建 AppShell"] --> Route{"世界列表页且 fullRuntime 不为 1？"}
    Route -->|是| Light["加载轻量工作区<br/>呈现世界目录和存档入口"]
    Light -->|"打开世界"| Entry
    Route -->|否| Runtime["检查能力状态，加载运行时模块"]
    Runtime --> Init["createStudioRuntime<br/>createSession → world.init → 启动 RuntimeDriver"]
    Init --> Workspace["装配 Agent、WorldSession、AutosaveController 和工作区"]
    Workspace --> Activate["激活世界视图时<br/>绑定运行时事件并打开当前世界"]
    Activate --> Open{"存档读取结果"}
    Open -->|有存档| Restore["恢复场景"]
    Open -->|无存档| Seed["按环境配置初始化对象"]
    Open -->|恢复失败| Recover["保留原始存档<br/>阻止当前存档键的自动写入"]
    Restore --> Ready["绑定编辑、场景和调试控件"]
    Seed --> Ready
    Recover --> Ready
    Ready --> Code{"URL 请求代码项目？"}
    Code -->|共享代码| Import["加载或导入项目，等待用户显式运行"]
    Code -->|本地或内置| Load["加载项目<br/>按 requiresExplicitRun 决定是否自动运行"]
    Code -->|否| Edit["使用当前世界"]
```

轻量路径在能力探测和完整运行时动态导入前返回。完整启动可初始化普通世界或加载代码项目。`openCode=1` 还可以单独打开代码编辑界面。见 [Studio main](../apps/studio/main.js#L11)、[createStudioRuntime](../apps/studio/bootstrap/createStudioRuntime.js#L30)、[activateStudioWorld](../apps/studio/bootstrap/activateStudioWorld.js#L7)、[WorldSession 存档恢复](../apps/studio/runtime/WorldSession.js#L271)。

## 3. Studio 帧循环与世界仿真

```mermaid
flowchart TD
    Frame["requestAnimationFrame"] --> Input["同步输入并计算帧时间"]
    Input --> Pump["SimulationSession.pump<br/>按仿真时钟推进可用步数"]
    Pump --> Step{"有可执行的世界步？"}
    Step -->|有| Environment["环境 → affordance → NPC → locomotion"]
    Environment --> Physics["物理步进<br/>位姿变化使场景图失效"]
    Physics --> Tail["动画 → 热模拟 → 交互"]
    Tail --> Timeline["步后推进世界时间线"]
    Timeline --> Step
    Step -->|"无步数或世界当前不可推进"| Present["更新创作预览"]
    Present --> Render{"本帧需要渲染？"}
    Render -->|是| Draw["更新渲染状态并绘制<br/>首次绘制发出 first-frame 事件"]
    Draw --> Frame
    Render -->|否| Frame
    Pump -.->|帧处理抛错| Error["停止循环，发出 renderer.error"]
```

运行时暂停、切换世界、编辑批次、恢复和隔离都会影响世界步进。无界面 Host 对需要推进的技能显式调用 `simulation.step()`，让导航或交互在等待工具结果时继续推进。见 [RuntimeDriver](../apps/studio/runtime/RuntimeDriver.js#L48)、[SimulationSession](../modules/world/runtime/simulation/SimulationSession.js)、[WorldRuntime 步进](../modules/world/runtime/WorldRuntime.js#L814)、[HeadlessWorldHost 执行](../apps/mcp-server/HeadlessWorldHost.js#L77)。

## 4. Studio 内置 Agent 的任务循环

```mermaid
flowchart TD
    Goal["TaskPanel 提交自然语言目标"] --> Agent["ToolCallingAgent.run → executeAgentRun"]
    Agent --> Available{"模型网关已配置？"}
    Available -->|否| Unavailable["AGENT_CAPABILITY_UNAVAILABLE"]
    Available -->|是| Round{"继续规划？"}
    Round -->|是| Observe["读对象清单，按能力获取场景和任务观察<br/>复核已声明目标，携带未解决操作"]
    Observe --> LLM["模型网关返回文本与工具调用"]
    LLM --> Calls{"有工具调用？"}
    Calls -->|无| Verify["复核目标，汇总未解决操作和验收证据"]
    Verify --> Done["completed / incomplete / no-mutation"]
    Calls -->|有| Gate["检查任务目标依赖、世界方案版本和恢复预算"]
    Gate -->|"允许调用"| Invoke["AgentTools → SkillRegistry<br/>校验输入和权限，调用技能"]
    Invoke --> Outcome["记录结果、执行证据和未解决操作"]
    Outcome --> More{"还能执行本轮剩余调用？"}
    More -->|是| Gate
    More -->|"本轮结束或触发重规划屏障"| Round
    Gate -->|"跳过调用并要求重规划"| Round
    Gate -->|"恢复观察达到上限"| Incomplete["返回 incomplete"]
    Round -->|"规划轮数达到上限"| Limit["按已验证目标和未解决项结算<br/>或抛出规划超限错误"]
    Round -->|取消| Cancelled["返回 cancelled<br/>保留已完成的世界变化"]
```

世界写操作会触发重规划屏障，本轮其余调用被记录为跳过。工具执行成功和技能结果通过验证是两个状态。例如放置动作需要 `supportVerified` 与 `settled` 同时成立，才会被归类为 `verified`。图中的取消出口也适用于观察、模型调用返回和工具间的检查点。见 [Studio Agent 装配](../apps/studio/bootstrap/createStudioAgent.js#L35)、[AgentRunSession](../modules/agent/execution/AgentRunSession.js)、[SkillRegistry](../application/skills/SkillRegistry.js)、[AgentRunResults](../modules/agent/execution/AgentRunResults.js)。

## 5. 世界写入、自动保存与再次打开

```mermaid
flowchart TD
    Edit["进入带历史的 WorldRuntime.mutate"] --> Begin["取得写入权<br/>记录世界、权限状态和物理快照"]
    Begin --> Operation["在场景图批次内执行操作"]
    Operation --> Commit{"操作可提交？"}
    Commit -->|是| History["记录提交后快照和历史"]
    Commit -->|"未提交或抛错"| Rollback["取消历史事务，恢复原快照"]
    Rollback -->|"恢复成功"| Restored["返回未提交结果或原始错误"]
    Rollback -->|"恢复失败"| Quarantine["隔离世界，阻断后续写入"]
    History --> Events["历史写入或应用、场景恢复事件"]
    Events --> Timer["AutosaveController 防抖调度<br/>Studio 配置为 600 ms"]
    Timer --> Safe{"可在当前状态写入？"}
    Safe -->|"事务、恢复或历史仍在处理中"| Timer
    Safe -->|"当前键被阻止或世界已隔离"| Blocked["跳过本次写入"]
    Safe -->|是| Save["序列化当前场景<br/>保存到 RuntimeSceneStore"]
    Save --> Result{"保存结果"}
    Result -->|成功| Version["更新已保存版本"]
    Result -->|异常| Retry["按退避策略有限重试<br/>存储冲突直接停止重试"]
    Retry -.->|"有剩余重试次数且允许重试"| Safe
    Version -.->|"再次打开该世界"| Read["WorldSession 按世界键读取存档"]
    Read --> Restore{"存在可读取的快照？"}
    Restore -->|是| Apply["恢复快照"]
    Restore -->|没有存档| Seed["初始化默认场景"]
    Restore -->|读取或恢复失败| Keep["保留原始存档，阻止覆盖"]
```

切换到新环境时，`WorldSession` 在切换边界处理旧世界的保存，暂留旧环境，恢复或初始化目标世界，再写入目标存档。环境替换成功后若后续阶段抛错，Session 尝试恢复旧环境和场景。Scene API 整体安装另有 `WorldRuntime.installWorld` 的快照回滚路径。见 [WorldRuntime.mutate](../modules/world/runtime/WorldRuntime.js#L574)、[WorldRuntime.installWorld](../modules/world/runtime/WorldRuntime.js#L674)、[AutosaveController](../apps/studio/persistence/AutosaveController.js)、[RuntimeSceneStore](../apps/studio/persistence/RuntimeSceneStore.js)、[WorldSession 切换](../apps/studio/runtime/WorldSession.js#L139)。

## 6. MCP 场景操作的两条路径

```mermaid
flowchart TD
    Client["MCP 客户端提交场景工具调用"] --> HTTP["MCP HTTP 入口<br/>鉴权并选择工具集"]
    HTTP --> Tool["校验工具参数<br/>解析目标会话"]
    Tool --> Target{"目标是 Studio 实时会话？"}
    Target -->|是| Bridge["StudioLiveBridge 检查会话归属<br/>将请求加入待执行队列"]
    Bridge --> Poll["StudioLiveBridgeClient 轮询并取出请求"]
    Poll --> Studio["在当前 Studio 对应的 SceneFacade 执行"]
    Studio --> Reply["浏览器回传结果"]
    Target -->|"否，独立会话"| Manager["SessionManager 检查归属、忙碌状态<br/>有 requestId 时检查重放"]
    Manager --> Headless["执行 HeadlessWorldHost 对应场景操作"]
    Headless --> Result
    Target -->|"项目作用域未绑定实时会话"| Error["STUDIO_NOT_CONNECTED"]
    Reply --> Result["MCP 工具结果"]
```

实时请求落到已连接的浏览器运行时，局部选择和渲染也由该页面维护。独立会话由服务端管理，并提供单独的世界保存与恢复入口。Agent Host 自身还负责准备世界、调用外部 Agent 后端和独立验收。见 [MCP HTTP 入口](../apps/mcp-server/main.mjs#L21)、[sceneRun](../apps/mcp-server/registerTools.js#L76)、[SessionManager](../apps/mcp-server/SessionManager.js)、[StudioLiveBridge](../apps/mcp-server/StudioLiveBridge.js#L170)、[浏览器轮询](../apps/studio/bridge/StudioLiveBridgeClient.js#L364)、[Agent Host](../apps/agent-host/AgentHost.mjs)。

## 7. 生成产物、资产准入与世界构建

```mermaid
flowchart TD
    Request["生成请求"] --> Provider["经 Connector 提交并轮询 Provider Job"]
    Provider --> Produced{"已有可导入产物？"}
    Produced -->|"失败、取消或超时"| JobError["返回任务错误"]
    Produced -->|是| Import["按产物 ID 或角色导入 Artifact"]
    Import --> Kind{"生成目标"}
    Kind -->|资产| Compile["编译并执行资产准入"]
    Compile --> Asset["返回 ready / provisional / rejected"]
    Kind -->|混合世界| Environment["将世界产物物化为环境<br/>结合提案编译 World IR"]
    Existing["已有 World IR 构建请求"] --> Pipeline
    Environment --> Staging["保存旧场景<br/>以生成环境执行构建"]
    Staging --> Pipeline["规范化 → 解析资产 → 资产准入 → 布局"]
    Pipeline --> Admission["行为准入 → 物理准入"]
    Admission --> Place["实例化 → 应用关系"]
    Place --> Validate["验证 → 按条件修复 → 汇总准入"]
    Validate --> Acceptance["有验收图且前置条件满足时<br/>验证目标并生成验收证据"]
    Acceptance --> Outcome["返回世界准入结果和已有验收证据"]
    Outcome -->|"混合世界构建被拒绝"| Rollback["恢复此前环境与场景"]
```

混合世界流程在运行时应用生成环境和语义对象。已有 World IR 可以直接进入世界编译管线。Provider Job 状态、Artifact 导入、资产准入、世界准入和任务验收各有独立结果。图中的管线展示阶段顺序，后续阶段根据前置报告决定是否继续执行。见 [GenerationOrchestrator](../application/generation/GenerationOrchestrator.js#L251)、[PromptHybridWorldOrchestrator](../application/generation/PromptHybridWorldOrchestrator.js#L188)、[createWorldPipeline](../modules/world/compiler/createWorldPipeline.js#L72)。
