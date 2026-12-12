# Studio 第二轮启动与资源性能验证

## 验证范围

- 基线：b8973d7e；候选：32de158d。PC2 本地 Chromium、SwiftShader、Vite 生产构建预览。
- 使用 dev/benchmarks/studio-route-startup.mjs 对八个入口各测一次冷、热启动；以下为单轮观察，不是统计分位数或远程生产 SLA。
- Runtime 并行初始化独立前置资源，等待所有分支结束后才清理失败资源。非世界入口延迟首次 SceneExplorer/ArtifactTray 挂载；PostFX 图延迟到首次绘制并复用。实际世界运行时仍保留。

## 实测

| 路由 | 缓存 | 基线 ready ms | 候选 ready ms | 基线 MiB | 候选 MiB | 请求数 |
|---|---|---:|---:|---:|---:|---:|
| first-world | cold | 1669 | 929 | 3.350 | 4.758 | 151 → 152 |
| first-world | warm | 702 | 705 | 0.043 | 0.043 | 151 → 152 |
| starter | cold | 1756 | 1994 | 2.976 | 4.384 | 108 → 109 |
| starter | warm | 1147 | 1106 | 0.031 | 0.031 | 108 → 109 |
| examples | cold | 190 | 273 | 0.225 | 0.225 | 14 → 14 |
| examples | warm | 284 | 117 | 0.004 | 0.004 | 14 → 14 |
| build | cold | 1092 | 604 | 3.369 | 4.777 | 152 → 153 |
| build | warm | 503 | 489 | 0.043 | 0.044 | 152 → 153 |
| agent | cold | 800 | 629 | 3.349 | 4.758 | 150 → 151 |
| agent | warm | 521 | 522 | 0.043 | 0.043 | 150 → 151 |
| observatory | cold | 215 | 345 | 2.218 | 3.626 | 47 → 48 |
| observatory | warm | 763 | 649 | 0.014 | 0.014 | 47 → 48 |
| assets | cold | 979 | 664 | 3.381 | 4.790 | 157 → 158 |
| assets | warm | 496 | 512 | 0.045 | 0.045 | 157 → 158 |
| worlds | cold | 339 | 324 | 0.864 | 0.864 | 72 → 72 |
| worlds | warm | 292 | 226 | 0.021 | 0.021 | 72 → 72 |

本地 Vite preview 的 WASM 传输为原始二进制；旧内嵌 JS 经过压缩，因此候选的冷启动实际传输增加约 1.4 MiB。首个世界和 Build 等入口的 ready 时间改善不能代表低带宽生产环境。Starter、Examples、Observatory 本轮冷启动未改善。

## 资源与交付

- Rapier 浏览器主 JS：4,344,493 → 233,841 字节；独立官方 WASM：3,082,103 字节。构建插件验证原内嵌数据与官方二进制一致，否则保留原始初始化。Node/SDK 不改变。
- Recast compat JS：728,138 → 274,918 字节；独立官方 WASM：340,097 字节。
- 本地 gzip level 6 离线试算，两个引擎主资源合计：1,866,683 → 1,392,689 字节（约 -25.4%）；不含其他小型辅助模块。此为潜在压缩传输量，并非已部署 CDN 实测。
- Avatar：14,359,044 → 10,664,028 字节。28 张纹理解码像素哈希全部一致；182 个非纹理 buffer view 字节一致。详见 player-textures-lossless.json。
- 两个人物 GLB 使用内容哈希路径；保留原稳定 URL 作为兼容别名，构建产物内会重复存储两份文件，但新客户端只请求哈希路径。
- Vercel 配置仅对哈希 JS/CSS/WASM/GLB 设置一年 immutable；旧人物别名必须重新验证，capabilities API 保留 no-store。实际生产缓存和 WASM Content-Encoding 仍需部署后核验。

## 测试

- 定向单元/契约测试 12 文件、137 项全部通过；TypeScript、架构、资产校验和生产构建通过。
- 浏览器：首轮 15 项通过，最后一项使用不存在的 world 导航定位器而中止；修正定位器后单独复测通过，共 16/16 项通过（两轮）。
- Starter 验证两种独立 WASM 的 HTTP 200、application/wasm、真实导航、拿取/放置和存档恢复。
- 尚未全量回归全部浏览器用例，也未验证 RTX 4060 原生 WebGPU 的编译耗时、跨会话 shader 持久缓存和 CDN 压缩命中。Build/Agent/Assets 完全 headless 解耦不在本次提交完成范围。

复现：node dev/benchmarks/studio-route-startup.mjs <baseline-dist> <candidate-dist>
