# AgentScape 创作工作空间

默认入口 `/` 与 `/home/` 共享现有 Spline Home 的 React/Vite、字体及基础组件，不创建第二个运行时或额外后端。

## 产品边界

- 首页：原创概念主视觉、实际场景、作品入口、最近的本机草稿。
- 世界图鉴：复用内置世界元数据及运行时目录接口；新增目录读取失败时显示最近有效目录；本机新世界没有截图时直接使用图标。
- 灵感宇宙：`/imagination/` 独立入口，五个原创世界构思；包含世界观、交互、实现方向与命名草稿入口。程序化插画仅为概念构图，不能冒充真实世界截图。
- 本机作品：复用 AuthoringWorldStore 的元数据查询，同时读取创作草稿和代码世界。无复制、删除、重写存档的行为。
- 学习与开发：连接现有 Starter、Examples、Studio 生成与智能体及 Observatory。
- Studio 继续独占渲染、编辑和执行；作品封面沿用真实渲染结果。独立宿主的自动服务探测和动态封面捕获属于后续运行时专项。
- 历史 Spline 模拟界面保留在 `/?prototype=1`，只用于原型研究；默认工作区不显示模拟账户、账单、试用期和未接入服务的生成控件。

## 可用性

响应式侧栏及小屏底部导航，键盘 Ctrl/⌘+K 全局搜索、原生 modal 对话框、Esc、焦点恢复、减弱动画、跳至内容、空态、错误态、目录刷新和命名草稿。

## 验收

```sh
npm run typecheck
npm run architecture:validate
npx vitest run tests/studio/product-navigation.test.js tests/studio/runtime-world-catalog.test.js tests/studio/example-world-catalog.test.js
npx playwright test tests/browser/product-workspace.spec.js tests/browser/home-interactions.spec.js
npm run build
```

历史原型交互测试显式使用 `?prototype=1`，默认工作区采用独立的真实目录和导航验收。
