# Agent 自己的电脑（本地离线工作台）

宿主为每个 Agent 注册身份。Agent 可以直接打开并操作**自己的**独立 Chromium 上下文，不需要人逐次批准。这里的电脑不是用户桌面，也不是通用网页浏览器。当前应用只有台灯复选框和便签输入框。

```js
import {chromium} from '@playwright/test';
import {createAgentComputerHost} from './apps/agent-host/AgentComputer.mjs';

const browser = await chromium.launch(); // 新的专用进程，不附着用户浏览器
const principal = {};                   // 身份由可信宿主持有和选定，不收自模型
const host = createAgentComputerHost(browser, {owners:[{actorId:'ada', principal}]});
const act = command => host.dispatch(principal, {...command, actorId:'ada'});
try {
  await act({action:'open'});
  const {view,elements} = await act({action:'observe'});
  const lamp = elements.find(e => e.role==='checkbox' && e.label==='Desk lamp');
  if (lamp && !lamp.checked) await act({action:'click', view, element:lamp.id});
  const next = await act({action:'observe'}); // 独立读取真实 DOM；sent 不是任务成功
  const note = next.elements.find(e => e.role==='textbox');
  if (note) await act({action:'type', view:next.view, element:note.id, text:'已查看台灯'});
} finally {
  try {await host.close();} finally {await browser.close();}
}
```

- **授权位置：**只把绑定好身份的 `act` 交给策略。不要把宿主、浏览器、`principal`、验证器交给模型，不要从请求 JSON 或世界存档恢复身份。访客即使知道 actorId、控件名及 view，也不能读写、关闭或重开别人的工作台。
- **动作范围：**只能点击本次实际观察到的复选框，或填写实际观察到的单行便签（最多 120 个 UTF-16 单元，不接受控制字符）。无 URL、任意选择器、脚本、命令、文件、剪贴板、真实账号、网络或付费服务。页面由宿主固定提供，不开 HTTP 监听。
- **会话：**每人最多一个上下文，默认 60 秒硬超时；关闭或过期后须显式重新打开，得到干净页面。新观察或派发动作会使旧 view 失效；view 不是凭证。写入后丢失回执会返回 `WORKSPACE_OUTCOME_UNKNOWN`，重新观察，不自动重试。外部页面状态不是世界撤销/存档的一部分。
- **集成边界：**这是仓库内可选的 Node 宿主能力；不改变公共 MCP 工具表、Core 或 Runtime，不把电脑操作隐式下发给现有 Studio 代理。支持点击和文字输入不等同于能操作任意网站。已有面向人的 3D 显示器仍使用其独立的授权路径。

实际验收：`node dev/acceptance/agent-own-computer.mjs`（依赖现有开发环境的 Playwright Chromium）。覆盖真实 DOM 和帧变化、文字写入、访客隔离、失去回执、过期重开、无页面网络请求/授权弹窗及资源释放。
