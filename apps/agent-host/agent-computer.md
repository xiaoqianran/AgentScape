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

## Optional creative tool (Node host)

Enable `creative:true` when registering a trusted actor. Bind the principal in the host; give the model only the tool definition and its execute callback. No human approval is needed per operation on that actor's private files. The motion policy and public MCP catalog do not change.

```js
import {createAgentComputerHost} from './AgentComputer.mjs';
import {bindAgentCreativeTool} from './AgentCreativeTool.mjs';
const principal = {}; // host authentication result, never model input
const host = createAgentComputerHost(browser, {creative:true, owners:[{actorId:'writer', principal}]});
const {definition,execute} = bindAgentCreativeTool(host,{principal,actorId:'writer'});
try {
  await execute({action:'open'});
  await execute({action:'write',path:'desk/page.html',content:'<h1>My desk</h1><p>First draft</p>'});
  await execute({action:'write',path:'desk/theme.css',content:'body { background-color: #174d71; color: white; }'});
  const {text} = await execute({action:'preview',path:'desk/page.html',stylePath:'desk/theme.css'});
  const png = await execute({action:'frame'}); // image block, never render as HTML
} finally { await host.close(); }
```

- `write` creates or replaces. `list/read/delete` operate only on this owner's in-memory text files. Allow-listed paths are relative, ASCII, ≤96 characters, ending in .html/.css/.txt/.md/.json. Limit: 32 files, 16 KiB/file, 128 KiB total (UTF-8). No host disk, shell, downloads, external URL, browser login or paid provider.
- Preview accepts static HTML fragments and small stylesheets: e.g. headings, paragraphs, lists, tables, class/id, simple tag/class/id selectors, colors, font size, margins and padding. Scripts, links, images, embedded frames, forms, arbitrary style rules and external references are not supported. Chromium runs offline with JS disabled. Only freshly constructed allowed nodes reach the preview. After writing or deleting, explicitly preview again before requesting a frame.
- Authoring, snapshots and capture need the actor's live lease. Closing/expiring releases the browser and its previews; files survive that lease only in the same host. A **trusted host**, not the model tool, can call `dispatch(principal,{actorId,action:'artifact.export'})` and later `artifact.import` with `snapshot:{version:1,files:[{path,content}]}` after opening a new lease. Invalid imports leave existing files intact. Snapshots are plain owner-authored content, not confidential storage; never include credentials or store them in a public world checkpoint. They do not automatically persist sessions, handles, pixels, world state or agent memory.
- For a 3D screen, the trusted host transfers only the PNG Blob returned by `artifact.frame` into `browserSource({width:480,height:250,capture})`; never put the principal inside the page. This is a pull on demand, not a video stream. `node dev/acceptance/agent-artifacts.mjs` exercises the tool, checks actual screen pixels with `createDisplay`, restores a page on a fresh host and tests expiry/isolation.

### Durable private artifacts (host opt-in)

An application may persist these files without giving the model or browser a filesystem grant.

```js
import {bindAgentArtifactFile} from './AgentArtifactFile.mjs';
// The host supplies an application-private directory, stable world/actor identity,
// and its authenticated principal. Open a lease before either operation.
const store = bindAgentArtifactFile(host,{directory:privateDataDirectory,
  worldId:'home', actorId:'writer', principal});
await store.load(); // {status:'missing'} or {status:'restored'}
// ... agent authors files ...
await store.save(); // {status:'saved'}; no implicit save on every action
```

On restart, provision a new principal for the same trusted world/actor and load. The hashed filename and validated envelope bind files to that scope. Reads and writes are bounded (1 MiB serialized JSON), saves use a temporary private file and atomic replacement; malformed, oversize and wrong-scope loads do not replace live files. The same 32-file/128 KiB raw content quotas apply on import. Missing snapshots leave the current workspace unchanged. Use one writer per world/actor and do not run loads concurrently with authoring. Choose a directory inaccessible to untrusted users/processes (POSIX private modes, Windows private ACL); this is not a sandbox against hostile local filesystem changes or an encrypted secrets vault. It persists only the authored file contents and scope envelope, never session IDs, browser state, principal or credentials. Do not author credentials/secret contents in this store. A model has no access to the store itself, OS directory, or arbitrary imports.

Run `node dev/acceptance/agent-artifact-persistence.mjs` for a full fresh-process author/restore gate: both Node processes launch new Chromium, the restored page and PNG are identical, cross-actor/world files are isolated, mis-scoped and damaged snapshots are rejected, and expired/closed leases cannot load.

### Publish a static artifact to a specific display (trusted Node host)

`createHomePublication(host, {directory, worldId, actorId, principal, displays})` in
`HomePublication.mjs` takes a private host-owned directory outside the web root. Each
registered display is `{worldId, displayId, principal}` with its own fresh object credential.
The owner publishes a selected HTML fragment and optional CSS, not the workspace:

```js
const {version} = await publications.publish(owner, {path:'notice.html', stylePath:'sheet.css'});
await publications.grant(owner, {displayId:'tv-a', version, expiresAt:Date.now()+60_000});
// Bind just this capture callback to the explicitly allowed, read-only viewer.
const captureA = () => publications.frame(tvAPrincipal);
```

The capture is a fixed Chromium PNG. Editing the draft, closing the author's desk or
publishing a second version does not replace TV A's assignment. Another TV has no
access by default. The live private preview is not replaced during publication.
On process restart construct a new host, owner and display credentials; explicitly
`restore(owner)`, then `resume(owner,'tv-a')` only for a saved, still-valid assignment.
`revoke(owner,'tv-a')` removes that placement; `withdraw(owner,version)` removes the
publication and all its placements. Both are asynchronous: await the receipt. A viewer
can keep pixels it already received; revocation denies subsequent and in-flight frame
reads. Neither source text, live input, browser handles nor credentials go to viewers.

One trusted writer at a time per owner/world directory (no multi-process writer lock).
Up to 32 versions and 32 display placements. Each frame is at most 1 MiB. The private
CAS deduplicates frames within that owner; withdrawal releases unreferenced blocks,
and explicit restore or the next new publication sweeps abandoned blocks. Restore
validates the version and frame hashes before granting anything. No JavaScript,
network access, live webpage, or video stream is implied. Run
`node dev/acceptance/home-publication.mjs` for the two-process Chromium acceptance.
