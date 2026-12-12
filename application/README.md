# Application

自由代码世界入口：`native-scene/CodeProject.js`。它承载持续项目模块并通过既有 SceneFacade 暴露动态能力，复用 Runtime 与资产迁移；契约见 `docs/modules/code-project.md`，示例在 `examples/code-project/`。

跨域工作现场：装配模块、注册产品 Skills、组装 Agent 观察，协调生成到资产再到世界的流程。

入口：createWorldRuntime.js、createSession.js、skills/registerCoreSkills.js、generation/GenerationRuntime.js。
Studio、Headless、Engine SDK 和原生场景复用 createWorldRuntime 创建 Runtime、资产验证和 SkillRegistry。宿主决定渲染器、场景与帧循环的所有权，以及基础或完整产品能力；不为入口复制世界状态。
AgentTools 统一工具调用与身份上下文。旧 Scene 工具经 SceneFacade 的同一互斥边界进入 SkillRegistry；调用者的 actor/profile/source 由宿主绑定，不从模型参数提权。

generation/ 保留已有协调文件，不再属于 modules/generation。此处不拥有第二份资产或世界事实。
当前仍通过 world.generation/world.skills 连接既有代码；进一步缩小接口应按具体任务进行，不能仅靠搬文件宣称解耦完成。

任务见 tasks.jsonl。验证：npm run world:viability 与 npm run test。
