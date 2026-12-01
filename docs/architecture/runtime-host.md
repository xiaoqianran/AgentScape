# AgentScape Runtime Host

本阶段把现有 Code Project 执行链升级为单宿主、动态世界目录。保留原生 Three.js 编程、已有存档、Studio 事务式切换和 MCP 操作入口；不引入第二套 WorldRuntime、渲染器或 Vite 进程。

## 使用方式

开发仓库只构建一次 Studio：

```bash
npm run build
mkdir -p worlds
npm run runtime -- start --worlds ./worlds --port 4173
```

在另一个终端（宿主保持运行）：

```bash
npm run runtime -- list --port 4173
npm run runtime -- run ./my-world/main.ts --slug my-world --worlds ./worlds --port 4173
npm run runtime -- open my-world --port 4173
```

默认打开浏览器，`--no-open` 只输出地址，`--slug cosmic-world` 指定唯一标识，`--name` 指定显示名称。CNB 等无桌面环境可用 `--no-open`。CLI 不启动第二个服务器。首次导入本机运行时作品后，需要在 Studio 中明确执行代码。

安装版需同时安装 Engine 和 Studio（包含本阶段代码的版本发布后使用）：

```bash
npm install -g agentscape3d-engine@beta agentscape3d-studio@beta
agentscape start --worlds ./worlds --port 4173
agentscape list
agentscape run ./planet.ts --worlds ./worlds
agentscape open planet
```

宿主的 `--worlds` 与 CLI 导入的 `--worlds` 必须指向同一目录，也可通过 `AGENTSCAPE_WORLDS_DIR` 配置。端口可通过 `AGENTSCAPE_WEB_PORT` 指定。运行时外部目录功能仅允许 loopback 地址，静态 Studio 单独运行时仍不依赖 Engine。

## 两种本机世界登记方式

### 源码目录（实时发现）

在已运行宿主的 worlds 目录新增作品，无需重启：

```text
worlds/
  cosmic-world/
    world.example.json
    main.ts
    shaders/
      stars.glsl
```

清单沿用现有格式：

```json
{
  "slug": "cosmic-world",
  "id": "world_00000000000000000000000000000001",
  "name": "宇宙世界",
  "description": "原生 Three.js 世界",
  "entry": "main.ts"
}
```

可选 `resources` 指向显式 MIME/base64 资源 JSON。依赖需要事先安装在入口可解析的 npm 目录中，Three.js 主模块由 Studio 提供。每次获取世界项目时按需编译，同时到达的请求合并。新增、移除、修改清单或源码无需重启。Studio 世界列表在进入代码世界分类和窗口重新聚焦时刷新；已打开的本机编辑副本仍遵循原有保存与修订规则，不会被磁盘源码静默覆盖。

### CLI 导入（便携快照）

`agentscape run ./world.ts --worlds ./worlds` 将源文件和依赖编译为 Code Project，并登记到新的世界目录。原始源文件不修改，已有目录不覆盖。可传入包含唯一 main/index JS/TS 入口的目录；若已有清单则要求该目录已在当前宿主目录中注册。CLI 导入是快照，而非源码目录的热更新绑定。

`createProject(context)` 仍须符合现有工厂契约，返回场景、相机和渲染器，可提供 setup、update、serialize、restore、dispose。普通自行启动 DOM/Renderer 的网页工程需要适配；通用 HTML 工程隔离预览不是本阶段功能。

## 组件与边界

- `apps/shared/node/WorldCompiler.js`：现有 Rolldown 打包器的唯一实现；磁盘工程支持现有 ESM、npm、TS、Shader 预打包；内存文件模式仅允许相对导入和共享 three。
- `apps/shared/node/WorldRuntimeRegistry.js`：动态清单、项目打包、HTTP GET/HEAD 路由。构建时仍严格校验示例；运行时跳过单个错误清单，记录日志，不覆盖有效世界。
- `apps/shared/node/WorldRuntimeCli.js`：本机登记、列表和打开世界，无 HTTP 写入接口。
- `dev/exampleWorldPlugin.js`：开发宿主复用同一注册和编译实现；生产构建输出静态目录及世界 JSON。
- `sdk/studio/cli.mjs`：静态宿主按需启用 Engine Runtime Host 扩展。
- `agentscape3d-engine/runtime-host`：Node 端可编程接口，提供 buildCodeProject、createWorldRegistry、createWorldRuntimeHandler 和 runWorldRuntimeCli。

本机运行时目录仅适用于操作者信任的源码。编译不等同于沙箱；HTTP 请求不能提交磁盘路径或自动安装 npm 包。运行时保持原有显式执行策略。已有 QuickJS 受限创作执行路径不变。

## 验收入口

本阶段新增专项回归测试文件（开发与实际验收分开）：

```bash
npx vitest run tests/integration/world-runtime-host.test.js tests/studio/runtime-world-catalog.test.js tests/studio/example-world-catalog.test.js tests/integration/code-project-npm-engineering.test.js
npm run typecheck
npm run architecture:validate
npm run build
npm run sdk:verify:packages
```

还需使用真实浏览器确认同一宿主上动态新增、打开、显式运行、MCP 观察及连续切换；需专项验证真实 GPU 资源回收。当前不承诺长期编译缓存、通用网页隔离预览、源码热替换、独立安全沙箱或自动安装依赖。
