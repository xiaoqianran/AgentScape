# Studio 第三轮启动性能与 WASM 交付验收

基线 1108a928；候选 9e0d8f0e。PC2 本地生产构建 Vite Preview / Chromium。每个入口各一次冷、热启动；不是统计分位数或生产 SLA。

| 入口 | 缓存 | 基线 ready ms | 候选 ready ms | 基线传输 MiB | 候选传输 MiB |
|---|---|---:|---:|---:|---:|
| first-world | cold | 1581 | 1098 | 4.758 | 2.942 |
| first-world | warm | 788 | 1304 | 0.043 | 0.044 |
| starter | cold | 2074 | 1905 | 4.384 | 2.567 |
| starter | warm | 1107 | 2370 | 0.031 | 0.031 |
| examples | cold | 178 | 275 | 0.225 | 0.225 |
| examples | warm | 215 | 156 | 0.004 | 0.004 |
| build | cold | 965 | 1092 | 4.777 | 2.961 |
| build | warm | 428 | 532 | 0.044 | 0.044 |
| agent | cold | 595 | 676 | 4.758 | 2.942 |
| agent | warm | 544 | 590 | 0.043 | 0.043 |
| observatory | cold | 229 | 410 | 3.626 | 1.809 |
| observatory | warm | 784 | 750 | 0.014 | 0.014 |
| assets | cold | 803 | 1188 | 4.790 | 2.974 |
| assets | warm | 653 | 864 | 0.045 | 0.045 |
| worlds | cold | 377 | 510 | 0.864 | 0.864 |
| worlds | warm | 305 | 617 | 0.021 | 0.021 |

## 结论

- Rapier 3,082,103 → 1,175,669 bytes；Recast 340,097 → 131,797 bytes。gzip 解压后逐字节等于原厂 WASM。使用内容哈希的不透明二进制载荷、浏览器原生解压与流式编译；缺少支持、网络失败、损坏或编译失败时回退原始 WASM。生产本地浏览器真实 Starter 验证未请求原始 WASM。
- 默认 Build、Agent、Assets 启动不申请 GPU context/adapter，首次进入编辑器才激活同一 canvas；CPU 场景、物理、持久化及工作台仍正常运行。显式 GPU/渲染场景、需要 GPU 的资产等保持兼容路径；这不是彻底移除 CPU 世界和全部渲染 JS 的 headless 服务器。
- 单轮对照中主要入口冷传输约减少 1.82 MiB；本地延迟部分上升（包括 Build、Agent、Assets），不能据此声称普遍提速。真实公网吞吐、GPU 驱动编译时间和长期缓存未测。
- 157/157 定向单元测试（13 文件），19/19 定向浏览器回归；TypeScript、架构校验、生产构建通过。未运行全仓库全部测试。
- 压缩交付不依赖 CDN 自动压缩，但实际线上 cache-control、静态文件可达性仍需部署后验证。保留 raw 兼容产物会增加构建目录体积。

复现：node dev/benchmarks/studio-route-startup.mjs <baseline-dist> <candidate-dist>
