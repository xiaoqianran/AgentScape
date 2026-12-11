# 听雨园 · V2

原创江南庭院，独立 Three.js Code Project。启动仓库 Vite 后打开 `/examples/tingyu-garden/` 或 `/studio/?page=world&codeWorld=tingyu-garden`。

- 镜像相机和斜截面裁剪生成水面倒影，Fresnel 混合与动态扰动着色；静态视角缓存反射和阴影，视角、分辨率、世界 revision 或模拟对象变化时刷新。
- 亭榭斗拱、镂空窗格、连续桥拱、程序化纹理和实例化叶片；在可编辑根节点内部合批，不合并显式碰撞网格。
- 保留三个自定义动作及状态保存恢复。未引入外部素材或引擎修改。

## 2026-12-11 PC2 对照

基线 `06d4b034`；RTX 4060 / Chromium ANGLE D3D11，1440×900，DPR 1，固定默认机位（V2 调整了构图），12 帧预热后 60 个 RAF 间隔样本。绘制统计为稳定帧的 renderer.info.render（包含当帧实际阴影绘制，不含已缓存的独立倒影更新）。

| 指标 | V1 | V2 |
| --- | ---: | ---: |
| Mesh | 2839 | 194 |
| Draw calls | 5677 | 194 |
| Triangles | 665322 | 369672 |
| 默认 60 Hz RAF P50 | 16.7 ms | 16.7 ms |
| 请求关闭帧率限制及 GPU vsync 后 RAF P50 | 11.4 ms | 1.1 ms |
| 同上 RAF P95 | 15.0 ms | 1.9 ms |
| 直接 render + gl.finish P50（5 次预热，30 次采样） | 10.5 ms | 0.6 ms |

关闭帧率限制的结果是浏览器回调和提交耗时，不等同于实际显示帧率或精确 GPU timer；未覆盖相机运动、冷启动、4K 或其他设备。SwiftShader 软件渲染的短样本中位值从 583.3 ms 增至 666.7 ms（V2 同时运行集成测试），不能据此声称软件后端加速。Studio 画布加载成功，但 PC2 可选 bridge 与 agent host 健康检查端口未监听；不将其记为远程 MCP 联动通过。

验证：`node node_modules/vitest/vitest.mjs run tests/integration/tingyu-garden.test.js tests/integration/tingyu-garden-visual.test.js tests/studio/example-world-catalog.test.js`（10 项通过），仓库架构校验通过，独立浏览器日夜/灯笼/水波动作通过，真实 RTX 4060 渲染封面。

## V3 沉浸式雨景（2026-12-11）

- 漫游沿预设三维园路，支持 W/S、滚轮、拖动观察、自动往返与进度定位；非自由碰撞导航。
- 2400 条 GPU 雨线，雨滴涟漪、湿润材质、分视角雾量、竹林风动和 6 条着色器锦鲤（非独立物理实体）。
- 保存恢复包含天气、锦鲤、漫游进度与行进方向。端点折返、越界拒绝、雨滴周期边界及恢复均有回归测试。
- PC2 RTX 4060 / ANGLE D3D11，1920×1080，解除帧率限制，动态雨景与自动漫游，20 帧预热、120 个 RAF 样本：P50 0.8 ms、P95 1.7 ms；最后采样帧 106 draw calls、174284 triangles，倒影有效。RAF 不是 GPU timer 或显示帧率；未完成 4K、完整路线物理碰撞及长期压力验收。
- 实际复查日间桥上雨景、夜间桥上雨景和雨景全景；修正全景雾量和雨线跨周期长度。独立浏览器键盘、自动游园、天气、锦鲤和视角切换通过。
- 4 个测试文件 13 项通过，architecture:validate 通过。Vite 启动时已有 8788 端口占用，独立园林不依赖该 LLM Gateway；本轮未验收远程 MCP。
