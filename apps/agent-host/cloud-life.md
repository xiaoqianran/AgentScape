# Life 云电脑工作室

PC2 从 AgentScape 根目录运行。独立本地入口只向本次签发的创作者和审核员授权，普通 Life 与公共 MCP 不会自动分配资源。Chrome、Node、项目依赖、含 Modal 1.7.1 的 Python 以及独立 App、v2 Volume 是前提。模型使用 .env.local 中的 AGENTSCAPE_TEST_LLM 配置。.env.cloud.local 保存 MODAL_HOST_PYTHON、AGENTSCAPE_MODAL_APP、AGENTSCAPE_MODAL_VOLUME 和 HOME_BROWSER_DOMAINS（逗号分隔的精确域名，空值关闭浏览器）。勿提交这两个文件。

```powershell
.\node_modules\.bin\vite.cmd build --outDir .tmp/cloud-life-dist
node --env-file=.env.local --env-file=.env.cloud.local dev/cloud-life.mjs --live
```

前端有修改时才需要重新构建。工作室通过回环地址打开 Life 页面。授权有效期 15 分钟，到期退出重启。模型请求和 Modal 运行产生费用。低权限沙盒中的程序可修改本人的云文件，请勿在此存放重要文件。草稿与版本保存在用户目录下 .agentscape/cloud-workshop。

| 命令 | 行为 |
| --- | --- |
| make 画一张月光花园音乐会邀请函 | 模型编写 Python，在隔离沙盒执行，关机重开并逐字核对 gallery.html |
| read https://example.com/ | 独立 Chromium 读取允许的 HTTPS 页面。无登录态，禁用网页 JS，不挂载私人文件 |
| research https://example.com/ | 模型提取摘要，以转义后的纯文本生成卡片，保存并重读 |
| import | 导入最后一次成功生成的作品并检查静态预览 |
| publish | 创建不可变版本 |
| show | 展出刚发布的版本 60 秒 |
| offer | 发给审核员，打开独立只读预览 |
| reply changes-requested 或 reply approve | 操作者代表审核员回复并核对回执 |
| mirror | 私人 Linux 桌面授权给本地 3D 屏幕 60 秒 |
| input {"action":"type","text":"Hello"} | 输入后自动刷新。先执行 frame 或 mirror |
| input {"action":"key","key":"save"} | 向当前应用发送保存按键 |
| frame | 重新抓取 960×540 画面，更新当前获授权的视图 |
| share | 向审核员共享最新桌面 60 秒，独立只读窗口。观看与房间展示互斥 |
| hide | 撤下画面，关闭只读窗口 |
| close | 释放计算会话，保留已保存的云文件 |
| quit | 关闭本地工作室及会话 |

共享仅按操作推送 PNG。审核员无鼠标键盘权限。桌面、命令行各有独立目录。不要把发送按键当成保存成功。关机前在应用中保存。拒绝公开远程控制端口。

验收可在启动命令后追加 --verify --browser-test，使用独立测试身份和模拟退修，仍会产生真实费用及测试文件。浏览器验收要求允许 example.com。

## 自由创作班次

在同一命令行输入 `shift 用 Canvas 和渐变制作星空花园`。每次只执行一份任务。居民 A 从街区走到桌前，进入逻辑入座状态，模型自由选择生成 Python、Node、npm、HTML、CSS、JS 等项目。新沙盒可访问 npm 和 PyPI，结束即释放。项目源文件以随机名 JSON 保存在用户目录 .agentscape/cloud-workshop 内，云端安装的依赖不持久化。请勿将私密信息写入任务。审核员接收作品像素，展示授权 60 秒，居民随后离开。送达不代表审核通过。展示为截图，交互程序仅在云端运行。

使用 --live --verify --shift-test 可进行一次计费验收。旧 make/import 路径用于兼容工作室静态存档。
