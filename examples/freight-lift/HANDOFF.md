# 资产交接 · 夜班货运

打开 `/examples/freight-lift/handoff.html`。作者可直接保存程序箱版本，也可以先点击「换成实物 GLB」。把导出的 `.agentscape.json` 交给第二位使用者。对方在同一页选择「打开接力文件」，无需原始模型文件、Poly Haven 或额外下载，即可继续运行任务。触发代码执行使用本示例内置的已知代码；它不是通用代码项目导入器。

- **替换范围**：只替换 `freight_crate` 的视觉子树，按已有箱体尺寸适配。保留实例根、6 kg 动态刚体、盒状碰撞体和其他对象状态。碰撞不是由扫描木箱网格重新生成的。
- **存档边界**：在底层或已卸货的停稳状态保存。不保存进行中的任务、占用权或旧动作回执。恢复使用项目内附的 GLB 字节与 Runtime 原生刚体快照，需要重新执行才得到本次运行的动作证据。
- **版本兼容**：支持此货运模板使用固定步执行器前的已发布版本（代码按 `9579db67` 的已知摘要核对）。只恢复其数据与资产，用当前受信任的声明重开，不运行存档中的旧脚本。未经认可的脚本版本或更改、篡改的 GLB 均拒绝。
- **外部来源**：[CheeseBox_01](https://polyhaven.com/a/CheeseBox_01)，Gabriel Radić，CC0。使用 [Poly Haven 文件接口](https://api.polyhaven.com/files/CheeseBox_01) 的 1K glTF 与三张贴图；下载逐文件对照提供方 MD5，用仓库现有 glTF-Transform 重新封装为单个 GLB，未重绘网格或贴图。产物 492,280 字节，SHA-256 `0f6f780dc125c6fbe39991da49f7a435a5a91fc5e656a3808a204ea3258dea53`。

浏览器验收：`npx playwright test tests/browser/freight-handoff.spec.js`。它从生产构建走真实导出文件，拒绝损坏的档案，再在阻断原始 GLB URL 的干净浏览器上下文中重开和卸货。
