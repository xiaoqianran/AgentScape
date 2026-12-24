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
