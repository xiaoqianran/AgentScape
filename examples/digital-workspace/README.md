# 数字工作台：Three.js 屏幕与独立浏览器

仓库已安装正常开发依赖并有 Playwright Chromium 时运行：

```sh
node dev/build-sdk.mjs --core
node examples/digital-workspace/demo.mjs          # 自动验收，输出前后帧摘要
node examples/digital-workspace/demo.mjs --show   # 打开可交互预览窗口
```

在预览中选 **Desk browser**、点击显示器，另一个 Chromium 上下文里的台灯开关会改变，然后屏幕重新取一帧。**Local card** 切回本地画布。这里是真实浏览器渲染，但只打开随附的离线示例页面，不打开用户浏览器、个人账户、任意网址、终端或云 GPU。示例用 Playwright 作为两端的进程内桥接，不是公网浏览器服务、WebRTC 或 60 FPS 推流。

**各自负责什么**

- Three.js 宿主自己创建 mesh、相机与渲染器；Core 只注册对象与管理插件安装/卸载。
- extras 的 `display` 负责单材质、带 UV 的屏幕。连接新源成功后才切换；旧源晚到不会覆盖新源。只释放插件自己创建的材质和纹理，不释放视频、canvas、mesh、借来的会话或宿主材质。不注册 RAF。显示/隐藏不会改动宿主 mesh.visible。
- `elementSource('image'|'canvas'|'video', element)` 借用当前元素；图片/canvas 内容更改后由宿主调用 `display.refresh()`。视频播放/静音/权限由宿主决定。本版输入只处理标准、未平铺/裁切的平面 UV 和单击；多材质模型请选独立屏幕子网格，不支持键盘、滚动或文本编辑。
- `browserSource(session)` 只读取登记会话的 PNG 帧并转成纹理；当一个刷新还没完成时共享该请求。不可见/未提供输入的屏不会自己执行网页代码。显示偏好 codec 版本 1 仅保存 `{visible:boolean}`，不会从存档恢复登录、网络会话、地址或权限。
- `workspace` 发放单会话句柄，默认只读；Pixel 坐标限于该视口，关闭后旧结果失效。宿主必须在退出时 `await session.close()`，即使显示器已卸载。该 JS 引用不是跨网络身份验证，也不是运行不可信插件的沙盒。
- `services/workspace-providers/local-browser.mjs` 为每次 open 新建全新 Chromium context，使用固定离线 HTML/CSS，无脚本、服务工作线程、对外请求或通用命令。浏览器服务是可替换的，SDK 不导入 Playwright。
- `services/workspace-providers/modal.mjs` 是**主机侧接口适配器**：注入 `createScreen(options,signal)`、`readFrame(key,signal)`、`click(key,pixel,signal)`、`closeScreen(key)`。密钥只在外部服务；生产部署还须自行实施身份绑定、输入授权、截止时间、配额、空闲回收和消息限额。这一版本只做离线契约测试，未部署或调用真实 Modal。

```js
import { attach } from 'agentscape3d';
import { displayPlugin, elementSource } from 'agentscape3d-extras/display';

const world = attach(scene);
world.register(monitor, { id: 'monitor' });
let display;
const uninstall = world.use(displayPlugin, mount => { display = mount(monitor); });
await display.connect(elementSource('canvas', myCanvas));
renderer.render(scene, camera); // 仍由宿主驱动
uninstall();                    // 还原 monitor.material
```

安装一次插件，可在同步安装回调中 mount 多个屏幕。新增可选入口位于仓库 `sdk/extras`，不表示 npm 已发布。已发布的旧包没有这些入口，请通过本地打包或对应发布版本使用。
