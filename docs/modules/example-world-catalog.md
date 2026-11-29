# Examples 与 Studio 统一作品目录（P0）

## 设计

借鉴 Three.js Examples 的共享示例索引、Storybook Controls 的参数驱动控件及 Babylon.js Inspector 的实时场景检查。AgentScape 保留现有 Code Project、SceneFacade 和 StudioCodeProjects；不增加运行时、数据库、第三方依赖或模型调用。

每个兼容示例在自身目录放置 `world.example.json`。浏览器通过 Vite glob 读取同一份元数据；Vite 配置在启动时递归发现 manifest，以同一校验器生成 HTML 输入、Code Project JSON 路由和 Studio 深链接。新示例需要重启开发服务器或重新构建，不需要修改 Studio 中央列表。开发请求动态编译源码，生产构建输出 `/code-projects/catalog/<slug>.json`。旧 public/code-projects 文件及原有 CLI 生成方式仍保留为兼容入口/历史测试产物，不是新目录的权威来源。

```json
{
  "slug": "my-world",
  "id": "world_0123456789abcdef0123456789abcdef",
  "name": "My World",
  "description": "一个原创世界",
  "entry": "project.js",
  "preview": "index.html"
}
```

`entry` 是导出 createProject 的源码入口；`preview` 可选；`resources` 可指向嵌入资源 JSON。也可使用 `project` 指向已有便携 Code Project JSON 代替 entry；已经签名或带保存状态的作品必须有匹配的 ID，不自动重写保存记录。ID 是永久作品标识，不能因重命名文件夹或源码更新而改变。只有明确 opt-in 且兼容 Code Project 生命周期的项目才被发现；普通独立 Three.js 网页、资源示例、Native Attach 演示需要先适配，不误认为可以直接执行。默认只加载仓库自带受信任代码，现有共享作品审批策略不变。

## 使用

- `/examples/` 与 Studio 的代码世界目录共享清单。
- 独立示例自动注入 Studio 深链接；Studio 列表可打开独立体验。
- 首次打开下载生成的代码项目；已有本机作品则直接打开本机版本。导入期间也再次检查本地副本，IndexedDB 版本检查处理并发写入。目录升级不覆盖本机创作。
- 兼容源项目：Beyond Reality、Portal、Standard Three.js、Eldermere Academy、Semantic Workshop。
- 世界运行后点击工具栏“世界交互”。交互目录按实体分组，根据 SceneFacade 的 capabilities 生成参数表单；支持字符串、数字、整数、布尔、枚举、范围、默认值和复杂参数 JSON。动作执行仍走同一个 invoke Job。动作可用性采样仅检查当前显示的最多 8 个实体；注册、注销与状态变更事件触发刷新。动作结果明确区分已验证、未验证、失败、取消。真实物理操作仍使用原有物理检查器和命令队列。

## 下一轮验收（本轮只写代码，不运行）

先执行定向 Vitest：`npx vitest run tests/studio/example-world-catalog.test.js tests/studio/project-action-arguments.test.js tests/integration/semantic-capabilities.test.js`。再运行生产构建，检查生成目录五个 JSON 与各 HTML 路由。用 Ego Lite 实际打开 /examples/，Beyond Reality 进入 Studio，执行三个不同实体动作，保存刷新验证；检查 Eldermere 原有本机副本不被覆盖，以及动态注册/注销、动作暂停和状态证据。最后全量回归、typecheck、architecture:validate、生产 smoke。浏览器专项源文件 tests/browser/studio-example-worlds.spec.js。

新增 P0 不包含真实世界缩略图生成、任意网页自动转译、沉浸全屏布局或第三方模型评测，这些作为后续独立工作。
