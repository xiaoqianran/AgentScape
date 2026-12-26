# AgentScape npm 拆包与迁移

## 发布状态

三个包已发布到 npm，稳定版本使用 latest 标签，裸装即最新版。轻量 Core 可使用 npm install agentscape3d three；完整引擎可使用 npm install agentscape3d-engine three；Studio 可使用 npm install agentscape3d-studio。不要使用 @beta 标签，它停在旧版 1.0.0-beta.3。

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

独立运行 Life 玩家、用 Engine 创作并重开街区：见 [Life SDK 快速入门](../examples/life-sdk/README.md)。普通玩家直接打开 Life 页面，不需要 Studio 编辑器或 MCP。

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

对应发布目录：sdk/typescript、sdk/engine、sdk/studio。三个包可独立提升版本；正式发布后应分别核对官方 npm Registry 的发布标签。因默认入口发生破坏性变化，原 beta.1 用户需改为安装 agentscape3d-engine。

**现阶段范围：** Core / Engine / Studio 是正式兼容包，完整 Engine 的原有入口保持可用。以下精简入口在单仓库内独立构建、打包、安装和验收，目前是本地预览，不是 npm Registry 已发布的产品。

| 本地目录 | 职责 | 使用边界 |
| --- | --- | --- |
| `sdk/runtime` | 稳定世界、模拟、事务、空间与状态 | 默认 Transform，无刚体求解器；由宿主选择提供方 |
| `sdk/providers/{rapier,jolt,recast}` | 独立物理/导航适配器 | 各自安装；真实能力差异见各包 README |
| `sdk/connect` | 远程 MCP Client 与 CLI | 不安装服务端、Three.js、渲染或物理 |
| `sdk/mcp-server` | 鉴权场景 MCP 服务 | 默认关闭代码执行；资产编译和图片解码需按需安装 |
| `sdk/asset-compiler`、`sdk/code-compiler` | 独立资产与代码加工 | 编译工具不属于 Core，也不要求普通场景用户安装 |
| `sdk/gaussian`、`sdk/fiber` | 专项渲染和宿主适配 | 原生 Three.js/React Fiber 由应用提供，不接管宿主循环 |
| `sdk/extras`、`services/workspace-providers` | 屏幕、Workspace、内容来源 | HTTP 屏幕、浏览器进程、Modal CPU 模板独立于 Core |

对应入门指令及迁移方式见每个包的 README。统一验收命令：`npm run sdk:verify:extensions -- --browser`（先 `npm ci`、安装 Playwright Chromium）。不要将预览包名当成已经发布的 `npm install` Registry 地址。Pi/DSH、模型和权限审批属于应用/接入层，不需要运行在 Core 中。

### 按能力交付（本地预览）

完整 Engine / Studio 保持原生默认行为和兼容入口。开发仓库仍安装全部功能依赖，用于 Studio 与各引擎实验；不要为了缩小开发目录而移除它们。只需某种能力的新应用可从同一源码版本打包以下预览包，无须安装完整 Engine、Studio 或开发工具链。

先在源码仓库运行 `npm ci`，再选择需要的包：

```sh
# 默认仅 Runtime（无刚体求解、无导航、无编译器）
npm run sdk:pack:capabilities -- --out ./capability-tars

# 仅 Jolt 求解器（自动包含其匹配 Runtime），另选 Gaussian 与资产编译
npm run sdk:pack:capabilities -- --out ./capability-tars jolt gaussian asset-compiler

# 仅 Gaussian 或仅资产编译：不隐式加入 Runtime
npm run sdk:pack:capabilities -- --out ./gaussian-tars gaussian
npm run sdk:pack:capabilities -- --out ./compiler-tars asset-compiler
```

命令返回实际归档路径、版本和压缩大小。将需要的 tarball 复制到消费者项目，并在同一次 `npm install` 中传入所有选中的 tarball（如 Runtime 和 Jolt）；不要安装输出目录中上次遗留的未选文件。在同一个外部项目中可组合三者，Three.js 由应用统一提供。Jolt 需显式选择其工厂；Gaussian 独立加载器用于应用已有的 Three.js 场景；资产编译独立调用 `compileVisualAsset`，或与单独的 MCP Server 一起安装以开启资产功能。三者不会自动注入完整 Engine 的默认运行模式。

这些包尚未发布，不能把名字当作 Registry 已发布包。完整 Engine 的 GLB/recipe 和历史入口继续工作；本地预览包不是完整 Engine 的隐形替换。缺失求解器不伪造碰撞或路径，缺失 MCP 资产编译器时返回 `ASSET_COMPILER_REQUIRED`，不会修改世界。运行 `npm run sdk:verify:capabilities` 将实际打包并安装五个外部消费者（Runtime、Jolt、Gaussian、资产编译、全选），核对依赖闭包与单一 Three.js，验证真实求解、SPZ 解码和 GLB 编译，打印安装常规文件字节数（不含 npm 缓存，非 GPU 性能测试）。

### 预览包转正门槛（不会自动发布）

1. **Connect 优先候选。** 在仓库执行 `npm --prefix sdk/connect run verify`：新建外部项目，只安装 Connect tarball，按严格 TypeScript 检查声明，再通过真实 v1 MCP 服务创建世界、修改对象、精确重放同一请求，并用 CLI 检查所有者隔离与修订号保护。客户端不能借用服务端或仓库依赖。
2. **准备转正时**再运行 `npm --prefix sdk/connect run verify -- --released-server`。它从 npm 安装固定参考版本 Engine 1.1.0 到独立的服务端目录，执行相同验收。一个服务端版本上的结果，不等于任意旧版本或所有 v1 操作都兼容。失败应记录限制或修正兼容性，不能跳过。
3. **Runtime 与 Provider 下一批评估。** 空白项目中只装 Runtime，不安装求解器也能严格编译、创建和步进世界；单独安装各 Provider，验证真实求解/寻路、缺少依赖的明确提示及精确版本组合。不要仅凭仓库内可运行就转正。
4. **Display 保持可选。** `npm --prefix sdk/typescript run verify:plugin -- stable --browser` 将打包的 Core、Display 和同一份 Three.js 装进独立项目。真实浏览器把本地画布渲染为可读像素并恢复宿主材质，过程中不应启动工作区、后台 Worker 或发起网络请求。三个 Three.js 兼容档位沿用现有门禁，不扩大 peer 范围。

门槛通过仅代表有资格审阅。发布仍须明确选定版本、兼容范围、维护者和 Trusted Publishing；不修改原有 Engine 的 CLI、子入口或三个正式包的发布白名单。

## GitHub Actions Trusted Publishing

- npm 三个包分别绑定 GitHub Actions，账号 `xiaoqianran`，仓库 `AgentScape`，工作流文件名 `publish-npm.yml`，Environment 留空，授权 npm publish。
- GitHub Actions 中选择 Publish npm packages，Run workflow，分支 main，选择一个 package 与其 manifest 中的精确 version；仅当三个版本完全一致时才选择 all 或使用 npm-v 标签协调发布。在 main 推送中，只选择与上一提交范围起点相比 version 已变更的包，不发布同版本的其余包；稳定版遵循 SemVer：兼容修复提升 patch，兼容功能提升 minor，破坏性变更提升 major。历史 Beta 默认发布到 latest，普通文档提交不触发发布；仅修改依赖或工作流且 SDK 版本不变时自动跳过发布。没有可信原始产物时，构建前先检查选中包的精确版本均未占用。
- 使用 GitHub 托管 Runner、Node 24、npm 11.5.1 或更新版本；仅发布阶段有 id-token: write 权限，不需要 NPM_TOKEN。依赖安装使用 npm 官方源并替换锁文件中的腾讯镜像 URL，不更改本地镜像配置。
- 普通 main CI 在现有 SDK 构建上执行包边界验收并保存三个 tarball。发布优先复用同一 SHA 的既有发布工作流已通过 verify 的原始产物，其次复用同一 SHA 已通过独立 npm release gate 的 main CI 产物（Runtime、全部 Core/UI/World 测试、SDK 安装与包边界、安全检查）；完整浏览器验收继续独立运行，不再阻塞 SDK 发布产物复用；找不到可信、未过期产物时自动执行完整检查与打包。依赖缓存仅缓存 npm 下载内容，不复用 node_modules。
- OIDC 发布任务按实际 tarball 的 SHA-512 核对已存在的不可变版本，完全一致才跳过；不一致必须使用原始产物或新版本，不覆盖既有版本。
- 预检通过后各包依次上传。遇到透明日志服务 500 等暂时性错误，按 10、20、40 秒退避并复查完整性，只有明确查不到版本时才重传，每包最多上传三次。某包失败后继续处理其余包，任一失败都会使发布任务失败。检查任务摘要后可在原运行中重跑失败任务，复用原产物补发。
- 全部包上传成功或已核验后，由独立的只读 confirm 任务使用官方 dist-tags API 并行确认精确版本、标签和完整性，最多等待 15 分钟。公开同步未完成时，只重跑失败的 confirm 任务（Re-run failed jobs），不重传 tarball、不重复测试；标签错误不会自动改写。
- 浏览器 CI 使用 `dev/browser-shards.mjs plan 6` 根据 `dev/browser-timings.json` 的真实历史耗时，将全部 spec 按文件分到六个独立 Runner；新 spec 自动纳入，未知耗时使用历史中位估计。每个分片保留 Playwright JSON 报告与性能测量，便于后续更新历史耗时。相同 ref 的旧 CI 会被新提交取消，避免占用 Runner。
- 正式版只更新本次发布包的 version 和 publishConfig.tag（latest）；beta 使用 latest，alpha/rc 保留对应标签；历史 beta 标签不自动迁移（OIDC 仅授权 publish）。不要重复使用已发布版本。

## Three.js 与依赖升级

`npm --prefix sdk/typescript run verify:plugin -- minimum|stable|latest`（每次选一项）在干净目录安装压缩包与宿主 Three，实际注册宿主 Mesh、挂载和卸载独立插件、连接屏幕 Texture。minimum 来自 Core 声明的 peer 下界；stable 取根锁文件；latest 每次从官方 registry 解析到精确版本。只有 latest 超出 peer 时才忽略 peer 警告进行探索，原因记录在输出。探测成功不会扩大支持范围，也不是全场景 GPU、Engine 或 Studio 兼容认证。旧的不带参数命令继续执行离线三包验收。

PR 修改相关文件时运行 minimum/stable；周任务或手动运行额外验证 latest。物理后端依赖变更还应查看刚体/导航回归和固定步开销报告，而不是只看 Three.js 版本。Dependabot 每周按上游依赖发 PR，跨目录可兼容约束一起升级；major 不与其他依赖混合，Three.js revision 单独评审。没有自动合并或自动放宽 peer；安全更新需在仓库设置中启用，安全 PR 独立优先处理。参见 [Dependabot 配置规则](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference)。

只允许已配置 Trusted Publishing 的 Core/Engine/Studio 发布；本地 Runtime、Connect、Provider 等预览包不会因添加目录而自动进入发布列表。它们可各自采用 SemVer。未来公开一个包时，单独验收公开 API、干净安装、可信发布绑定后，才显式增加 allowlist；不把 npm 版本当作世界格式或插件 API 版本。

Rapier/Jolt 的锁文件版本或完整性改变时，Physics dependency comparison 在同一 Runner 对 base 与候选分别使用锁文件安装，交替运行五次真实 Observatory API 场景；行为失败阻断，step 中位耗时异常提示复测。它只计两步托管物理，不代表纯求解器吞吐、GPU 或渲染 FPS。


## Life 项目与 SDK（开发分支）

游戏内容不是新引擎。借鉴场景/资源组合及独立插件包的组织方式：将 Life 场景、资源、规则和模板保留为普通项目，宿主安装所需版本的 SDK。只有桌面屏幕等功能按需安装 Extras；不因游戏示例扩张 Core 或增加 Studio 运行依赖。

开发验收复用 `npm run sdk:verify`，在仓库之外的新临时目录实际安装构建 tarball，而非源码路径或 Vite alias。该门槛覆盖公共类型、场景存档/重载、HTTP MCP 和可选 Extras 屏幕接入/恢复原材质；它不代表 Registry 已经发布该版本，也不代表完整 Life 游戏通过。Extras 仍为本地预览；正式三包的发布范围不变。

库存与订单的 owner API 可通过已有入口调用，同一命令 schema 生成实时 catalog 及参考文档，不需要每个物体增加 CLI 命令：

- SDK：`scene.commerce({operation:'status'})`，写入使用 `scene.commerce(command, {requestId, expectedRevision})`。
- Node：`client.execute('commerce.status', {}, {world})` / `client.execute('commerce.mutate', command, {world, requestId, expectedRevision})`。
- Python：`client.execute("commerce.mutate", command, world=world, request_id=request_id)`。
- CLI：`agentscape op commerce.status --world <UUID>` / `agentscape op commerce.mutate --world <UUID> --request-id <UUID> --stdin`（stdin 为命令 JSON）。

角色 bearer 不能使用这些 owner 操作；玩家和居民的动作仍通过各自受控接口。读库存不产生写入，写入成功也不表示取放物理任务已经完成。业务订单状态、物理结果和验证证据应分别检查。
