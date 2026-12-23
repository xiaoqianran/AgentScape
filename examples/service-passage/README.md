# 检修站：单车道通行与连续路线

打开当前构建的 `/examples/service-passage/`。两个巡检员从相对的侧边等候区出发。实体设备柜形成 1.14 m 宽、5.6 m 长的单车道，彩色等候区对应本次实际注册的区域。用 `?traffic=authored` 可对照手工登记的版本。

## 自动发现如何接入

给 `attachNativeScene` 或 Code Project 的 `createProject` 返回值加 `autoTrafficPassages: true`。只读取已登记的静态物理环境，不使用场景名称、装饰标记、角色起点或目标。给了非空 `trafficPassages` 或显式 `navigationRoot` 时跳过自动发现。默认不开启，不改变其它场景。

1. 从两个对齐的静态实心箱体之间取候选，宽度须足够标准角色单独通过，但不足以让两个并排。三角网格只识别六面完整的轴对齐立方体，不直接拿任意网格的外接框当墙。
2. 查询实际物理地面和连续胶囊外包络净空；Recast 要证实中心线双向可达，不能绕到别处或吸到另一层。
3. 验证两个口都有离开车道的等候区。侧向连接及湾内有物理净空，地面有同层支承，并验证等候点与入口间双向路线。任一端不满足就不登记。
4. 复用现有 `PassageTraffic` 让行机制。宿主可通过 `scene.native.trafficPassages()` 读取独立副本；这些是静态定义，不是实时占用记录或角色私有信息。

仍可为任意其他场景手工登记 `trafficPassages: [{id,min,max,waitingAreas,margin}]`。min/max 与 waitingAreas 是世界坐标系 3D 边界，横向 margin 默认 0.45 m。场景作者应考虑实际角色及载物的净空。

## 让行规则

- 每段运动路径检测所有相交车道，按实际物理占用与队列抢占。已在等候区的角色停下让行，不在等候区则报告 `PASSAGE_WAIT_POSE_REQUIRED`，不会把角色瞬移到湾。取消时人仍在通道内则保持真实占用，闲置阻挡可返回 `PASSAGE_OCCUPIED`。
- 角色可用 `scene_interact({requestId,interaction:{action:"navigate_route",positions:[[0,0,0],[-2.5,0,4.9]]}})` 执行 2–8 个已知路点。每段重新规划，任一段未真实到达即停止；总导航预算 45 模拟秒，仍受现有墙钟超时和角色动作限额约束。
- 自动发现目前是一个启动时、标准胶囊尺寸、轴对齐平直静态通道的有界扫描。它不泛化到斜向墙、弯道、楼梯、可移动隔断或超宽货物，也不自动把任意位置的等待者引导进湾。现场碰撞仍由物理角色控制器处理。

## 验证

`tests/integration/native-passage-discovery.test.js` 覆盖自动让行、偏移且正交换向的高楼层、独立下层路径、宽道、过窄、通道阻挡、入口没有安全湾、低净高、显式 NavMesh 代理和斜墙降级。`tests/integration/service-passage.test.js` 与 `tests/world/passage-traffic.test.js` 保留原手工门控、取消及无门控对照。`tests/browser/service-passage.spec.js` 在生产 Chromium 页面，由两个独立授权 HTTP MCP 客户端验证自动发现、连续路线和等待中取消。
