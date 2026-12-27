# 数字工作台：Three.js 屏幕与独立浏览器

仓库已安装正常开发依赖并有 Playwright Chromium 时运行：

```sh
node dev/build-sdk.mjs --core
node examples/digital-workspace/demo.mjs          # 自动验收，输出前后帧摘要
node examples/digital-workspace/demo.mjs --show   # 打开可交互预览窗口
```

在预览中选 **Desk browser**、点击显示器，另一个 Chromium 上下文里的台灯开关会改变，然后屏幕重新取一帧。**Local card** 切回本地画布。这里是真实浏览器渲染，但只打开随附的离线示例页面，不打开用户浏览器、个人账户、任意网址、终端或云 GPU。示例默认启动一个只监听回环地址的 HTTP 服务。宿主通过带凭据的 HTTP 接口取得 PNG、发送点击，再将像素交给 Three.js；浏览器中的展示页只持有两个受限绑定，不持有服务凭据。它不是 WebRTC 或 60 FPS 推流。

**各自负责什么**

- Three.js 宿主自己创建 mesh、相机与渲染器；Core 只注册对象与管理插件安装/卸载。
- extras 的 `display` 负责单材质、带 UV 的屏幕。连接新源成功后才切换；旧源晚到不会覆盖新源。若切换后上一个源释放失败，`connect()` 会抛出 `DisplayCleanupError`（`committed === true`，`cause` 为原始错误）；新源仍可用，不应回退或重连。只释放插件自己创建的材质和纹理，不释放视频、canvas、mesh、借来的会话或宿主材质。不注册 RAF。显示/隐藏不会改动宿主 mesh.visible。
- `elementSource('image'|'canvas'|'video', element)` 借用当前元素；图片/canvas 内容更改后由宿主调用 `display.refresh()`。视频播放/静音/权限由宿主决定。本版输入只处理标准、未平铺/裁切的平面 UV 和单击；多材质模型请选独立屏幕子网格，不支持键盘、滚动或文本编辑。
- `browserSource(session)` 只读取登记会话的 PNG 帧并转成纹理；当一个刷新还没完成时共享该请求。不可见/未提供输入的屏不会自己执行网页代码。显示偏好 codec 版本 1 仅保存 `{visible:boolean}`，不会从存档恢复登录、网络会话、地址或权限。
- `workspace` 发放单会话句柄，默认只读；Pixel 坐标限于该视口，关闭后旧结果失效。宿主必须在退出时 `await session.close()`，即使显示器已卸载。该 JS 引用不是跨网络身份验证，也不是运行不可信插件的沙盒。
- `services/workspace-providers/local-browser.mjs` 为每次 open 新建全新 Chromium context，使用固定离线 HTML/CSS，无脚本、服务工作线程、对外请求或通用命令。浏览器服务是可替换的，SDK 不导入 Playwright。
- `textureSource(renderTarget.texture)` 可以接入宿主相机或已有 Three.js 纹理。宿主负责渲染到目标、排除递归采样和释放纹理。插件不会改纹理参数或增加 RAF。
- 服务端 `screenWorkspaceProvider(transport)` 可使用任何实现了 createScreen/readFrame/click/closeScreen 的传输。`httpScreenTransport(endpoint,{token})` 是真正的 HTTP 客户端，仅接受 HTTPS 或回环 HTTP；禁止凭据跟随重定向。
- `modalHttpWorkspaceProvider(endpoint,{token,key,secret})` 使用相同协议，在**宿主服务器**发送应用 Bearer 和 Modal Proxy Auth 请求头；现有注入式 `modalWorkspaceProvider(transport)` 仍兼容。这不等于已部署 Modal，验收未使用云计算或真实密钥。

```js
import { attach } from 'agentscape3d';
import { displayPlugin, elementSource } from 'agentscape3d-extras/display';

const world = attach(scene);
world.register(monitor, { id: 'monitor' });
let display;
const uninstall = world.use(displayPlugin, mount => { display = mount(monitor); });
await display.connect(elementSource('canvas', myCanvas));
renderer.render(scene, camera); // 仍由宿主驱动
uninstall();                    // 还原 monitor.material
```

安装一次插件，可在同步安装回调中 mount 多个屏幕。新增可选入口位于仓库 `sdk/extras`，不表示 npm 已发布。已发布的旧包没有这些入口，请通过本地打包或对应发布版本使用。

## 独立运行浏览器服务

默认 demo 会自动开关临时本地服务。要让服务与预览进程分开，先给两个终端设置同一个仅限本次运行的 `AGENTSCAPE_SCREEN_TOKEN`（至少 24 个字符，不放入世界文件或网页），然后：

~~~sh
# 终端 A：默认仅监听 127.0.0.1:8787，可用 PORT 改端口
node examples/digital-workspace/serve.mjs
# 终端 B：打开真正可交互的 3D 预览
node examples/digital-workspace/demo.mjs --local-backend --show
~~~

服务也可从命令行接收一个**宿主选定的静态 HTML 文件**；不接受客户端 URL/文件路径/脚本。预览页只在本地记住“浏览器”或“卡片”偏好；重新打开会显示本地卡片，不自动发起远程调用。已关闭的会话在下次点击时回退到卡片。文档在新的离线、禁 JavaScript 的 Chromium context 显示。默认回归 demo 以随附的开关页面为测试对象；传自定义页面不保证点击后一定改变画面。

协议：`POST /screens` 创建，`GET /screens/:id/frame` 取 PNG，`POST /screens/:id/click` 传视口整数像素，`DELETE /screens/:id` 释放。每次请求都从宿主认证回调取得 owner 和输入权限。仅会话所属 owner 可读；写入还需创建时允许输入且当前仍有输入权限。默认每个进程最多 8 个（含正在打开及正在关闭的）会话，寿命 60 秒，单会话同一时间只有一个取帧/点击。到期/退出都会清理上下文。释放失败的槽位保持占用，服务仍可处理其他会话，关停时向宿主报告错误；宿主负责关闭底层浏览器实例。示例没有公网开放、租户配额计费、键盘、终端或持久登录。

部署端必须把一个会话的请求路由到拥有它的实例；这个单进程示例不提供分布式会话存储。真实 Modal 部署还需配置服务端身份与配额；没有代理认证并不表示可以相信客户端提供的 owner。离线测试不替代这些运维要求。

## Modal CPU 模板（可选，未在线验收）

[app.py](../../services/runtimes/modal/app.py) 不进入 npm 包、不请求 GPU。只有人工部署才会创建 Modal 资源，可能产生计算费用。需要 Modal 环境内的 `agentscape-screen` Secret（键 `AGENTSCAPE_SCREEN_TOKEN`，至少 24 字符）和单独的 [Proxy Auth](https://modal.com/docs/guide/webhook-proxy-auth)；不要把它们写入仓库。已自行准备资源且确认费用时，可从仓库根目录执行：

~~~sh
modal deploy services/runtimes/modal/app.py
~~~

宿主 **Node.js 服务端**调用 `modalHttpWorkspaceProvider(deployedUrl,{token,key,secret})` 后交给 `openWorkspace`。不要将此配置打包到浏览器。模板使用 [Modal Web Server](https://modal.com/docs/guide/webhooks) 和最多一个 CPU 容器，Chromium 只显示固定离线页面；容器回收会丢弃会话，调用方需重新打开。它**不是**在运行任意不受信任 Agent 代码的专属 Sandbox，也不支持恢复私人浏览器会话。

### 复验

`node node_modules/vitest/vitest.mjs run tests/integration/digital-workspace.test.js tests/integration/workspace-http.test.js` 检查源生命周期、有效和过期权限、所属用户、视口限制、容量、关停与失效回收。集成示例默认使用 Playwright 管理的 Chromium，也可通过 `CHROMIUM_PATH` 指定独立的测试可执行文件（不能传用户配置目录）。

12 月 25 日，独立服务进程与预览进程实测通过；Chromium 158.0.8127.0、320×180、PNG HTTP。单击后桌面帧与实际渲染像素改变，另一个只读上下文未改变，重开页面未读取远端帧，关闭会话后回到本地卡片，无页面异常。Modal 1.7.1 仅验证了模块定义可加载、HTTP 客户端的双层认证头和本地协议；未构建远端镜像、部署或测云端延迟。

## A dynamic screen without a sandbox

The lamp remains the default static document with JavaScript **off**. A trusted host may instead open `localBrowserProvider(browser,{app:'note'})`. This one bundled note app runs a single CSP-hashed script, offline, with service workers and downloads disabled. It accepts no URL, custom document, script or controls. It does not execute agent-generated HTML or open a remote computer.

```js
const session = await openWorkspace(localBrowserProvider(browser,{app:'note'}),{width:320,height:180,input:true});
const desk = createWorkspaceControl(session); // from agentscape3d-extras/workspace
try {
  const agent = desk.take('agent',{ttlMs:30000});
  await agent.click({x:40,y:46}); await agent.text('Draft');
  const human = desk.take('user'); // revokes agent, does not resume agent on release
  await human.text(' reviewed'); await human.press('Enter');
  human.release();
} finally { await desk.close(); }
```

The trusted host authenticates the person/agent and hands each **only its lease**, not the arbiter, original input-enabled session or a transport token. The actor label is not authentication. Another user is not a co-owner of the HTTP session. `capture` is independent of input ownership: forward frames only to authorized viewers. Do not save handles/credentials in world state. Authorized host routing may connect Three's `browserSource` to `{width,height,capture}` for passive viewing, or forward clicks with the current lease.

A lease expires after at most five minutes. Closing, release, cancellation or takeover invalidates old calls and ignores late replies. Writes through the arbiter are ordered; relinquishing control **cannot undo a write already accepted** by the page or a remote provider. A lost transport reply is not proof a write failed: refresh; do not retry automatically. Text is limited to 128 code units per event; `press` accepts Enter, Tab, Backspace, Delete, ArrowLeft/Right, Home, End or Escape (no shortcuts). The optional HTTP routes use the existing owner/input authentication. Providers without these methods remain click-only.

**Repeat the offline end-to-end acceptance:** pack `sdk/extras` and the installed `node_modules/three` with `npm pack`; in a **separate** new directory run `npm init -y` and `npm install --offline --ignore-scripts --no-audit <extras.tgz> <three.tgz>`. From this repository run `node examples/digital-workspace/controlled-note.mjs <that-directory>`. The script exercises authenticated HTTP, an independent host browser page, the consumer's installed display package and real Three/WebGL canvas pixels. It does not contact Modal or start a GPU job.


## Reusable managed worlds

[Research station and library workspaces](./worlds/README.md) compose the same
fixed offline note provider and passive displays into two independent authored
Engine worlds, including role isolation, actual rendered pixels, archive
reopen and environment replacement. No new provider or cloud service.
