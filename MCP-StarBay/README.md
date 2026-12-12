# 星盘湾 · Studio MCP 回归测试

在仓库根目录运行 `npm run test:mcp:starbay`。需要已安装项目依赖和 Playwright Chromium。测试在临时目录启动本机服务，自动生成一次性凭据，完成后关闭并清理。无需配置生产仓库或模型密钥。

测试通过 MCP 创建草稿、写入 StarBay.js、运行、截图、操作三个实体、保存和重开。共享仓库通过单独的授权 HTTP 接口测试，检查过期写入冲突和服务重启后的完整内容。timings.json 记录常驻客户端调用耗时，不含浏览器启动、截图和仓库接口。运行 `node dev/test-mcp-starbay.mjs --export` 会在通过后更新此目录中的项目包、两张截图、验收记录和计时。

## 打开项目

在 Studio 的「代码世界」里选择「导入项目 JSON / ZIP / HTML」，导入 StarBay.json 并运行。项目包是关灯、落帆、停转后的存档。StarBay.js 是默认开启三个设备的源码。

## 联合启动

沿用 apps/mcp-server/README.md 中 AGENTSCAPE_MCP_TOKENS 的配置，运行 `npm run mcp:studio`。使用终端输出的完整 Studio 地址和 MCP 地址。本机浏览器桥只允许联合启动的实际来源。AGENTSCAPE_STUDIO_PORT 默认 5173，端口被占用时自动顺延。AGENTSCAPE_MCP_PORT 默认 39015。

此入口专用于本机 Studio 和 MCP 验收，使用独立的 Vite 配置，无热更新，未启动模型网关。凭据从进程环境读取。共享仓库默认只读，如需主动发布，单独设置 AGENTSCAPE_WORLD_REPOSITORY_TOKEN（至少 20 字符），不要复用 MCP 凭据。保存代码项目不会自动发布。
