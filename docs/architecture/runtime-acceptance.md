# AgentScape Runtime Host 验收交接

**状态：测试源码已准备，尚未执行。** 以包含本交接文件的 Git 提交为基线，验收人员先记录 commit、Node 版本、操作系统和浏览器版本。只验收本阶段单宿主能力，不扩展需求或修改业务代码；发现缺陷时记录复现与证据。

## 1. 自动化（CNB 或 PC2）

先安装仓库锁定的依赖（已有一致环境则跳过）。顺序执行，任一命令失败即记录阻断原因：

```bash
npm run test:runtime
npm run typecheck
npm run architecture:validate
npm run sdk:verify:packages
```

最后一条命令包含 Studio 生产构建及 SDK 打包边界检查。必须真实通过，不能仅检查源码或构建目录是否存在。必要时再执行全量 npm test；不需要同时重复执行多个 build。

专项测试共八个文件，覆盖以下 P0 项：

| 编号 | 测试项 | 通过标准 |
| --- | --- | --- |
| R01 | 编译器 | JS/TS、多文件、循环依赖、Shader、已安装 npm 依赖可编译；共享 Three；越界虚拟导入被拒绝 |
| R02 | 动态注册 | 同一 HTTP 宿主中新增、修改、删除世界；无需重启；无效清单不阻断有效世界 |
| R03 | 错误恢复与并发 | 相同进行中编译合并；坏源码返回 500，其他世界可读；修正后同一宿主恢复 |
| R04 | CLI | 真实进程执行 list/run/open，使用同一地址；导入不改原文件、不覆盖已有项目，未知世界失败 |
| R05 | 权限和数据 | 外部本机项目须显式执行；现有本机编辑不覆盖；冲突 slug/ID 拒绝；HTTP 不接受写入；动态宿主仅 loopback |
| R06 | 兼容性 | 原有 Code Project、MCP/Studio 执行、保存恢复、审批策略和 npm 包边界的已有回归仍通过 |

## 2. 真实宿主 + Ego Lite（PC2）

不启动 Vite。使用自动化阶段生成的 dist。如果 dist 尚未生成，先执行 npm run build。两个终端均在仓库根目录；使用新的临时目录名（下面示例为 .tmp/runtime-acceptance），不要清空真实用户世界目录。

终端 A：启动唯一宿主，整个验收过程保持运行。

```bash
node -e "require('node:fs').mkdirSync('.tmp/runtime-acceptance/worlds',{recursive:true})"
npm run runtime -- start --worlds .tmp/runtime-acceptance/worlds --host 127.0.0.1 --port 4173
```

终端 B：在宿主启动后添加测试世界，再通过 CLI 导入第二个实例。

```bash
npm run runtime -- list
node -e "require('node:fs').cpSync('tests/fixtures/runtime-worlds/runtime-portal','.tmp/runtime-acceptance/worlds/runtime-portal',{recursive:true,force:false,errorOnExist:true})"
npm run runtime -- list
npm run runtime -- open runtime-portal --no-open
npm run runtime -- run tests/fixtures/runtime-worlds/runtime-portal/main.ts --slug runtime-portal-copy --worlds .tmp/runtime-acceptance/worlds --no-open
npm run runtime -- list
```

在 PC2 的 Ego Lite 打开 CLI 输出的 Studio 地址，先访问世界库，再打开作品：

| 编号 | 测试项 | 通过标准 |
| --- | --- | --- |
| R07 | 真实动态发现 | 新增前后目录均可读取；两个新增作品在同一端口出现，重新进入代码世界分类或重新聚焦窗口即可刷新；无每世界 Vite 进程 |
| R08 | 真实渲染及操作 | 第一次打开本机作品时不自动执行；明确运行后出现蓝色传送门。通过世界交互面板执行 toggle，变金色且返回已验证 |
| R09 | 保存、恢复与隔离 | 保存金色状态并刷新，重新明确运行后状态仍为金色；第二个实例初始为蓝色。保存或运行其中一个不改变另一个 |
| R10 | 切换及资源释放 | 两个实例间来回切换 10 轮；每次运行成功后活动代码世界视口只有一个 Canvas，无未处理页面异常、残留输入或持续增加的活动 GPU 资源；记录浏览器内存及 GPU 指标，不能单凭 Canvas 数判定无泄漏 |

可复用已有 Playwright 用例确认原生示例与 MCP 兼容（该命令使用独立测试服务，勿混同为 R07-R10 的单宿主证据）：

```bash
npx playwright test tests/browser/studio-example-worlds.spec.js tests/browser/studio-code-project.spec.js
```

R10 是基础稳定性检查；如果需要宣称长时间运行无泄漏，另做 100 次切换并记录堆、GPU 和上下文资源数据。没有真实指标就标记未验证。验证完成后只停止本次启动的测试宿主，保留必要日志、截图和报告。

## 3. 验收反馈

每项填写 PASS / FAIL / BLOCKED，附命令输出或截图；FAIL 必须有复现步骤。R01-R10 全通过且生产构建、包检查通过，才可标记本阶段通过。若 MCP 浏览器回归无法执行，兼容性不能标记全通过。

交付：一份结果表 + 失败日志 + 两个不同状态的世界截图 + 资源检查记录。未执行项不得写通过。

不验收尚未实现的通用 HTML 隔离运行、持久编译缓存、自动安装依赖、源码自动热替换或多世界同时渲染。
