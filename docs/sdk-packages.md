# AgentScape npm 拆包与迁移

## Beta 2 发布状态

三个 1.0.0-beta.2 包已经完成官方 npm 首次发布审核。轻量 Core 可使用 npm install agentscape3d@beta three；完整引擎可使用 npm install agentscape3d-engine@beta three；Studio 可使用 npm install agentscape3d-studio@beta。Core 的 latest 仍指向旧综合版 1.0.0-beta.1，新版请显式选择 beta。

- [Core](https://www.npmjs.com/package/agentscape3d)
- [Engine](https://www.npmjs.com/package/agentscape3d-engine)
- [Studio](https://www.npmjs.com/package/agentscape3d-studio)

完整测试证据和已知浏览器回归限制见[Beta 2 发布说明](releases/1.0.0-beta.2.md)。

**目标：** AgentScape 默认是自由 Three.js 语义扩展；Studio、完整引擎及 MCP 仅由应用按需引入，Core 不承担任务编译、安全审批或 Agent 框架职责。

| npm 包 | 功能 | Core 安装时是否引入 |
| --- | --- | --- |
| **agentscape3d** | 纯语义、动作、状态读取及插件钩子 | 是 |
| **agentscape3d-engine** | 旧 WorldRuntime、资源、物理、Node、显式 MCP 入口 | 否 |
| **agentscape3d-studio** | 网站、Studio 和 Web CLI | 否 |

## 默认 Core API

~~~js
import { attach } from 'agentscape3d';

const world = attach(scene);
world.register(object, { id: 'anything', type: '自由语义', actions: { move: () => {} } });
await world.invoke('anything', 'move');
~~~

- 不接管 Renderer/Camera，不修改 Three.js 渲染循环。
- 不内置物体词表、动作白名单、审批、任务编译或沙箱。
- 运行权限由执行代码的宿主 JavaScript 环境决定；需要隔离时由外层按需实现。
- 需要监听或扩展时显式调用 world.use(plugin)，不自动开启插件。

## 旧 API 显式迁移

以前使用：

~~~js
import { AgentScape } from 'agentscape3d';
const world = await AgentScape.open();
~~~

现在改为：

~~~js
import { AgentScape } from 'agentscape3d-engine';
const world = await AgentScape.open();
~~~

其他入口对应：
- **agentscape3d/node** → **agentscape3d-engine/node**
- **agentscape3d/mcp** → **agentscape3d-engine/mcp**
- **npx agentscape3d starter** → **npx agentscape3d-engine starter**
- **npx agentscape3d web** → **npx agentscape3d-studio web**
- 旧版 AgentScape.attach({scene,camera,renderer}) 仍在 Engine；Core 只使用 attach(scene)。

## 开发构建

~~~bash
node dev/build-sdk.mjs --core
node dev/build-sdk.mjs --engine
node dev/build-sdk.mjs --studio
node dev/build-sdk.mjs
~~~

对应发布目录：sdk/typescript、sdk/engine、sdk/studio。三个包使用统一版本；正式发布后应分别核对官方 npm Registry 的发布标签。因默认入口发生破坏性变化，原 beta.1 用户需改为显式安装 agentscape3d-engine@beta。

**现阶段范围：** Core / Engine / Studio 已拆为物理包。MCP 仍作为 Engine 的显式子入口，日后可进一步独立发包。Pi/DSH、权限和任务验收属于可选应用层，不需要运行在 Core 中。

## GitHub Actions Trusted Publishing

- npm 三个包分别绑定 GitHub Actions，账号 `xiaoqianran`，仓库 `AgentScape`，工作流文件名 `publish-npm.yml`，Environment 留空，授权 npm publish。
- GitHub Actions 中选择 Publish npm packages，Run workflow，分支 main，version 输入三个 package.json 中一致的版本。也可推送 npm-v1.0.0-beta.6 标签触发。三个 SDK manifest 中统一提升版本后 push main 自动触发发布；实质功能或修复应同步提升 beta 序号。Beta 默认发布到 latest，普通文档提交不触发发布；仅修改依赖或工作流且 SDK 版本不变时自动跳过发布。没有可信原始产物时，构建前先检查三个版本均未占用。
- 使用 GitHub 托管 Runner、Node 24、npm 11.5.1 或更新版本；仅发布阶段有 id-token: write 权限，不需要 NPM_TOKEN。依赖安装使用 npm 官方源并替换锁文件中的腾讯镜像 URL，不更改本地镜像配置。
- 普通 main CI 在现有 SDK 构建上执行包边界验收并保存三个 tarball。发布优先复用同一 SHA 的既有发布工作流已通过 verify 的原始产物，其次复用同一 SHA 已通过独立 npm release gate 的 main CI 产物（Runtime、全部 Core/UI/World 测试、SDK 安装与包边界、安全检查）；完整浏览器验收继续独立运行，不再阻塞 SDK 发布产物复用；找不到可信、未过期产物时自动执行完整检查与打包。依赖缓存仅缓存 npm 下载内容，不复用 node_modules。
- OIDC 发布任务按实际 tarball 的 SHA-512 核对已存在的不可变版本，完全一致才跳过；不一致必须使用原始产物或新版本，不覆盖既有版本。
- 预检通过后各包依次上传。遇到透明日志服务 500 等暂时性错误，按 10、20、40 秒退避并复查完整性，只有明确查不到版本时才重传，每包最多上传三次。某包失败后继续处理其余包，任一失败都会使发布任务失败。检查任务摘要后可在原运行中重跑失败任务，复用原产物补发。
- 全部包上传成功或已核验后，由独立的只读 confirm 任务使用官方 dist-tags API 并行确认精确版本、标签和完整性，最多等待 15 分钟。公开同步未完成时，只重跑失败的 confirm 任务（Re-run failed jobs），不重传 tarball、不重复测试；标签错误不会自动改写。
- 浏览器 CI 使用 `dev/browser-shards.mjs plan 6` 根据 `dev/browser-timings.json` 的真实历史耗时，将全部 spec 按文件分到六个独立 Runner；新 spec 自动纳入，未知耗时使用历史中位估计。每个分片保留 Playwright JSON 报告与性能测量，便于后续更新历史耗时。相同 ref 的旧 CI 会被新提交取消，避免占用 Runner。
- 正式版需统一更新三个 package.json 的 version 和 publishConfig.tag（latest）；beta 使用 latest，alpha/rc 保留对应标签；历史 beta 标签不自动迁移（OIDC 仅授权 publish）。不要重复使用已发布版本。