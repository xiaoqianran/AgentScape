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
