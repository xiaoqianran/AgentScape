# Interactive Home · 独立 Three.js 示例

一个开放式四区住宅，使用普通 Three.js、已安装的 AgentScape Engine、随包的柜子和机器人 GLB。Vite 只负责打包，主程序不导入仓库内部文件。没有 API key、在线模型或云服务。

## 启动

本例要求 AgentScape Engine **1.1.0 或更新的兼容版本**（`createSeatPosture` 从 1.1.0 开始支持）。正式版本可直接在本目录副本运行 `npm install`、`npm run assets` 和 `npm run dev`。验收本地开发版本时：

1. 在仓库根目录完成常规 `npm ci`，运行 `npm run libraries:build` 和 `node dev/build-sdk.mjs --engine`。
2. 在 `sdk/engine` 运行 `npm pack --ignore-scripts`，记下生成的 tgz 绝对路径。
3. 将本目录复制到**仓库外的空目录**，在副本内运行：
   ```sh
   npm install --no-save /absolute/path/to/agentscape3d-engine-<version>.tgz
   npm run assets
   npm run dev
   ```
   不要把本地开发版覆盖到 npm Registry。

打开 Vite 输出的 localhost 地址，点击 **Run scripted agent**。三个布局：“kitchen”会直接找到杯子；“living room”会先搜索厨房再去客厅；“no cup”不会假装完成任务。卧室仅作区域示意，不宣称所有家具均有交互。

## 实际验证了什么

- `home.js` 创建宿主的场景、灯光、桌椅和原生杯子；`AgentScape.attach` 接管的是物理和交互，不接管宿主的摄像机或渲染循环。柜门与机器人为真实 GLB，柜门是已审过的内置关节，不是从任何 GLB 自动推理出来的。
- `mission.js` 的脚本知道房间观察点，**不知道杯子在哪**。角色本人进入房间，用有距离、视野和遮挡限制的 `observeAgents({view:'actor'})` 找杯子。没看见只代表本观察点未见，不等于搜遍整座住宅。
- 每个动作都等待终态；桌面必须有该杯对应的求解器接触和正确的几何关系。灯开关读回真实 `PointLight.visible`。坐姿需要真实骨骼切换、骨盆与座位支撑和双脚落点；不是全身承重物理。脚本不评估语言模型自主规划能力。
- **Save and reopen** 用引擎 overlay 保存兼容宿主上的物理状态，宿主自己保存灯光。临时起一个新的运行时、新网格和绑定，重新检查杯/桌接触、柜门角度和灯。只有验证通过才保存新入口并切换；刷新带 `saved=1` 的地址可再打开。保存仅在当前浏览器和同一来源有效，需要 localhost/HTTPS、OPFS 与本地存储。不会序列化代码、运行中的任务、占座锁或旧动作凭据。重新打开后是站姿。
- `createSeatPosture(session, {actorId,seatId,slot})` 目前只覆盖水平固定座位及兼容的、有 Sitting/Standing 骨骼动作的机器人。将控制器的 `update` 接入 `onFixedStep`；关闭前 `dispose()`。不支持任意未绑定骨骼的模型。

## 重跑真实浏览器验收

在独立安装副本运行 `npm run build`，然后从仓库根目录运行：

```sh
node dev/acceptance/interactive-home.mjs /absolute/path/to/installed-copy
```

需仓库测试环境的 Playwright Chromium。验收从实际网页点击，检查两条成功路径、缺杯负例、两次新运行时恢复和页面刷新；不是 mock，也不是截图对比。

## 书房工作屏（可选入口）

`desk.html` 在同一住宅增加一块真正的 Three.js 屏幕。只看本地 Canvas 卡片不需要工作区服务；显示网页时，由可信宿主显式打开独立的 Chromium 会话。示例网页是固定的离线台灯开关，不访问个人浏览器、外网或付费沙盒。

1. 在仓库根目录运行 `npm run libraries:build`、`node dev/build-sdk.mjs --core --engine`。分别对 `./sdk/typescript`、`./sdk/engine`、`./sdk/extras` 运行 `npm pack <包目录> --ignore-scripts`。
2. 将本示例复制到仓库外的新目录，在副本中运行：
   ```sh
   npm install --no-save <Core.tgz> <Engine.tgz> <Extras.tgz>
   npm run assets
   npx vite build --config desk.vite.config.js
   ```
3. 在仓库根目录运行 `node dev/acceptance/home-workspace.mjs <副本目录> --show`。先点 **Find and place cup**，再点 **Connect new desk**，最后直接点三维桌面上的屏幕。住宅任务由确定性脚本完成，没有调用语言模型。

**Save and reopen** 写入 OPFS 并重新载入整个页面。杯子、柜门、厨房灯和屏幕显隐保留；桌面网页内容、令牌及输入权限不保存。重新授权会打开一个初始状态的新网页，而不是复用旧会话。过期后首次点击回到本地卡片，不重试该次输入。演示默认用临时浏览器，关闭整个演示进程会清空其临时配置；不要将它当作跨设备云存档。

自动验收（需要仓库测试环境的 Playwright Chromium）：
```sh
node dev/acceptance/home-workspace.mjs <副本目录> --evidence episode.json
```
验收分别读取固定网页的真实复选框、只读访客的独立页面及物理引擎的实时桌面支撑；房间中的监视器实际渲染、点击前后有变化。单独的只读评分器可处理输出 JSON。此例是按需 PNG，不是远程桌面、视频流或任意网址浏览器。

2026-12-25 本地验收：[六个阶段的原始读数](../../docs/evidence/home-workspace-p1-2026-12-25.json) · [实际画布截图](../../docs/evidence/home-workspace-p1-2026-12-25.png)。从空目录用 npm 离线安装本地 Core 1.1.0、Engine 1.1.0、Extras 0.1.0 tarball 和缓存依赖，Three 0.187.0 / Vite 8.4.6 / Chromium 159.0.8154.6。测试中发生 3 次显式授权、4 次按需取帧、0 个页面异常。桌面支撑从 0 个接触变成 1 个接触且几何吻合，柜门角约 −1.35 rad；主人网页灯由关变开，访客页未变。不是 GPU 性能或吞吐基准。


### Agent 私有创作页面

可选宿主把同一主人私有创作空间的 PNG 传给书房屏幕，用户可以点 **Show private page / Refresh private page** 查看。只有宿主明确绑定的页面才有这个入口，访客没有；这一屏只读，不能代理点击、文件写入或登录。Agent 的创作工具与普通屏幕开关仍是独立授权路径。支持离线静态 HTML/CSS 片段，不是通用浏览器或运动视频。保存房间时不把创作文件及浏览器权限混进世界快照。

```js
// Node 宿主（不是浏览器代码），principal 是可信身份，受限工具已创建/预览作品。
import {bindHomeArtifactViewer} from './artifact-viewer.mjs';
await bindHomeArtifactViewer(page,{origin:localHomeOrigin,
  capture:()=>host.dispatch(principal,{actorId:'resident',action:'artifact.frame'})});
```

同样按上述流程构建 desk.html，再运行：

```sh
node dev/acceptance/home-artifact-screen.mjs <副本目录> [截图路径]
```

2026-12-25 Chromium 159.0.8154.6 实测：[实际房间屏幕截图](../../docs/evidence/home3-creative-room-2026-12-25.png)。Agent 工具先写入 “First draft”，再修改为 “Revised notebook”，验证真实离线浏览器文字及书房 monitor 的 10×10 屏幕区域平均 RGB 从 [209,37,36] 变为 [36,124,67]（分别对应创作 CSS 红色与绿色），截图 SHA256 分别为 `6eb8a772b33a69c467300ded8cde9620222e51fbcd21c23518005d3d56da4987` 和 `c85ad862b4cd82311123b323a4076968f815f69eb2bf2b01d22bff15302169d7`。访客无桥接、点击只读屏幕不会发输入、关闭主人租约后回退本地卡片，页面异常 0。使用前次独立 npm 消费环境（只读复用依赖）重新构建生产页面，并将旧六段 Home 工作屏验收全部重跑通过（3 次授权、4 帧、0 页面异常，仍真实验证杯子接触、台灯和恢复）。

### 把作品发布到指定电视

同一个居民换模型或框架，不需要换人、换房间或迁移草稿。居民在私有工作区写 HTML/CSS；主人决定把哪个已发布版本放在哪块屏幕上。发布后即使继续改草稿，电视也不会跟着变。仓库里的这个演示只切换框架配置并实际读写工作区，不调用 Pi / DSH 云模型。

按上面“书房工作屏”步骤构建独立副本后，查看两台电视：

```sh
node dev/acceptance/home-published-tvs.mjs <副本目录> --show
```

客厅 A 显示新写的《Late light》，卧室 B 显示 **No signal**。这是实际住宅里的两个 Three.js 网格，不是把网页弹到单独的窗口。点 **Refresh room TVs** 只刷新各自有权读取的 PNG；没有输入、外部网址或私有编辑器。关闭浏览器结束演示。不要传 `--show` 即自动跑跨进程验收；第二个参数也可以是要保存的截图路径。[实际画面](../../docs/evidence/home4-two-tvs.png) · [两次进程读数](../../docs/evidence/home4-two-tvs.json)。

宿主使用 `bindHomeTVs(page,{origin,capture})` 安装两条固定的只读取帧路径，不要将它绑定到外部网页。先在宿主 `await pub.revoke(owner,'tv-a')` 阻止新读取，再调用绑定返回的 `await clear('tv-a')` 让已打开的画面立即退回本地卡。两台电视只在可信宿主绑定后出现，普通书房不变。重启仅恢复作品、居民和摆放意图，不复用旧会话或授权；宿主需显式恢复授权，已过期或撤销的意图不能恢复。撤权不能回收用户之前已经看到的像素。
