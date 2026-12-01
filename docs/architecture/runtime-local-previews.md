# 独立宿主服务状态与真实代码世界封面

## 独立宿主

SDK Studio HTTP 服务在 `/api/capabilities` 和 `/api/capabilities/health` 返回真实的独立模式声明及未配置的能力。前端只在明确识别到 `hostMode: standalone` 时改变默认行为，旧开发/完整服务部署保持兼容。

- MCP 默认关闭自动连接；独立模式保存独立的用户偏好。显式 MCP 端口或用户启用可连接，手动关闭优先。
- Agent Host 不在独立模式启动时探测；选择 Pi/DSH 时按需检查，同一进行中的请求复用，可取消。
- 共享仓库明确未配置，不进行无效 HTTP 请求；本机草稿不受影响。
- 生成连接器仍允许显式配对，不虚构生成能力。

## 本机封面

原生 WebGL 代码世界在成功运行、显式保存后发出可取消的封面捕获请求。等待有效可见帧，复用现有渲染入口，不推进模拟时钟、不新增渲染上下文；裁切 16:9，最大 1280×720，不放大源画面，WebP 编码（浏览器回退 PNG 时保持实际 MIME），拒绝空透明帧和超过 1 MiB 的结果。

封面单独存入 `agentscape-world-previews` IndexedDB。绑定 ID、运行版本与持久化版本，拒绝过期结果；失败保留最后有效封面。首页、Studio 和 Examples 优先使用本机封面，已发布封面继续保留。没有封面时显示占位，不请求不存在的本机图片。

当前实现不宣称支持所有 WebGPU、Gaussian Splatting 或可视化创作世界的自动封面；这些路径需要各自的渲染完成/读回验证。内置世界仍使用真实截图批量生成脚本，不受概念素材影响。

## 复现验收

```sh
npm run build
node dev/acceptance/runtime-previews.mjs dist
```

脚本启动真实独立 SDK 宿主，注册传送门 fixture，使用真实 Chromium 运行并从 IndexedDB 读取图片、解码并检查蓝色传送门像素，验证保存版本、失败编译保留旧封面以及三处列表读取。检查实际 HTTP 请求、默认外部探测、HTTP 错误与页面脚本异常。它不等同于物理 GPU 显存压力测试。
