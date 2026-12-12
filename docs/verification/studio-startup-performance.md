# Studio 启动性能验收（2026-12-13）

基线：0352b8d3；在 PC2 使用同一 Chromium（SwiftShader）、同一 Vite 生产预览环境测量。每个入口创建独立浏览器上下文，随后在同一上下文重复导航。首屏时间取目标页面就绪，完整 Studio 额外等待 workspace-ready。网络传输为 Resource Timing transferSize（MiB）；统计窗口含就绪后的 250 ms，并等待已发起的人物资源请求。单轮数据不代表稳定的延迟分位数。

| 入口 | 冷启动前/后 (ms) | 冷传输前/后 (MiB) | 暖传输前/后 (MiB) |
|---|---:|---:|---:|
| 首个世界 | 1780 / 1613 | 23.483 / 3.350 | 20.098 / 0.043 |
| Starter | 2107 / 2256 | 2.976 / 2.976 | 0.031 / 0.031 |
| Examples | 173 / 176 | 0.225 / 0.225 | 0.004 / 0.004 |
| Build | 1292 / 1044 | 23.483 / 3.369 | 20.098 / 0.043 |
| Agent | 1146 / 1038 | 23.483 / 3.349 | 20.098 / 0.043 |
| Observatory | 212 / 380 | 0.646 / 2.218 | 1.586 / 0.014 |
| Assets | 1452 / 1076 | 23.500 / 3.381 | 20.100 / 0.045 |
| Worlds | 429 / 409 | 0.894 / 0.864 | 0.019 / 0.021 |

- 完整 Studio 默认启动的人物资源请求从 2 降为 0，冷启动减少约 20.1 MiB。
- 原始人物模型保持不变；动作库从 6,671,104 字节缩减到 1,037,984 字节，四个保留动作的 636 条通道输入/输出关键帧哈希一致，骨骼层级一致，矩阵最大绝对误差 3.075e-7。
- Build、Assets、Worlds、Runs 的 React 界面按当前路由加载，保留一个持久世界 Runtime。Build/Agent/Assets 仍依赖真实世界能力，不以禁用物理或渲染换取启动性能。
- Observatory 仅测量外壳可见，后续实验异步加载可能进入不同采样窗口；Starter/Examples/Observatory 未进行功能重构。远端 CDN、真实 GPU 和付费外部服务不在本轮基准范围。

复现：分别在基线与候选版本执行 `npx vite build --outDir <目录>`，再执行：

```sh
node dev/benchmarks/studio-route-startup.mjs <baseline-dist> <candidate-dist>
```

浏览器资源回归：`npx playwright test tests/browser/studio-startup-resource-budget.spec.js`。
