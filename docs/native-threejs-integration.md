# 在现有 Three.js 项目中使用 AgentScape（实验性）

本集成复用项目既有 `SceneFacade`、`WorldRuntime`、物理和交互系统。AgentScape 只向宿主 `THREE.Scene` 挂载自己负责的子树；不接管原项目的 renderer、Shader、Composer、动画循环、其他 Mesh 或原始源码。

如需打开源码目录、检查未绑定对象、分析部件或采集模型无关的视觉证据，请参阅[原生工程导入与物品语义](modules/native-semantics.md)。

## Studio 导入与持续编辑

从「代码世界 → 项目管理」导入 HTML、ZIP 或源码目录。打开「工程兼容性」查看入口类型、外部地址和模块提示。静态检查不执行项目，无法判定 GPU 驱动、远端资源可用性或运行时逻辑。仅运行可信工程。

| 入口 | Studio 中的编辑方式 | 保存范围 |
|---|---|---|
| 完整 HTML | 修改 HTML、CSS 和本地脚本，在独立 iframe 中预览 | 原文件、带 id 的普通表单输入值和已发现对象的变换覆盖 |
| 可识别的 Three.js 入口 | 保留原文件并生成适配入口，可编辑已识别对象 | 源码、对象覆盖、运行时状态 |
| 自带 createProject 的工程 | 使用原工厂，通过 registerEditable 指定可编辑属性 | 源码、对象覆盖和 serialize / restore 提供的状态 |

原生入口的自动对象 ID 取自顶层变量，如 `source_box`。移动行号可保持 ID，重命名变量会改变 ID。动态创建、同名或需要长期稳定身份的对象应显式注册。可在「工程兼容性」预览将位置、四元数、缩放和可见性以赋值语句写回原文件，检查批次后再应用。已保存的覆盖仍有效，动画也可能在下一帧改写属性。手改生成入口可能触发冲突保护。

运行后可勾选 Ctrl+S 热重载。保存源码时重建实例，沿用可序列化状态。闭包、GPU 缓冲和任意 DOM 状态不会自动恢复。网页脚本异步报错会在预览区提示。网页使用仅允许脚本的沙箱，不能依赖同源存储或父窗口 DOM。网页仍可能联网，普通输入值可能随项目导出，请勿输入敏感信息。

网页支持内联和本地脚本、常见静态资源及字面量模块引用。保留作者指定的外部 import map，提供内置 Three.js、WebGPU、TSL 和部分 Addons。显式 CDN 版本仍需联网。循环依赖、任意 fetch、构建插件、服务端接口及 Worker 需单独适配。遇到打包后的独立网页，修改其他源码不会自动重新打包。网页运行后切换到「场景编辑」，在对象列表选择，或按住 Alt 点击画布里的网格。输入位置、旋转或缩放，点击「应用变换」。修改可撤销，保存世界后随工程恢复。

网页对象发现依赖可访问的 Three.js Scene 渲染回调，适用于通过 import map 加载的 three、three/webgpu 和部分全局 THREE 页面。私有打包副本、自定义回调和离屏渲染可能无法发现。每页最多发现 4 个场景；每个场景最多扫描 4096 个对象、最多同步 1024 个对象（每条消息最多 256 条记录，经完整修订校验后一起更新）、最大层级深度为 24。超过限额时显示已发现对象数及已知总数；扫描/深度限额或场景限额使总数不确定时显示未知及已扫描数。大型列表按名称或稳定 ID 搜索、分页查看；超限对象须拆分场景或减少层级，当前不会无限扩大扫描。对象标识取决于场景首次渲染顺序、父级路径、类型、名称和同名序号。重排同名对象可能导致覆盖错位。函数、循环或异步加载生成的对象可设置 `mesh.userData.agentScapeId = 'desk-42'`。该字段在同一场景内应为唯一、非空且不超过 128 个字符的字符串。冲突的对象及其子树会暂时从编辑列表隐藏。面板显示发现时的变换，动画仍能改写属性。选中对象后点击「开启网页三轴」，即可用 W、E、R 切换移动、旋转、缩放。拖动控件后松开提交，Esc 取消，退出三轴后继续操作原网页。控件使用独立透明画布，对齐网页相机与画布边界。分屏、后处理裁剪、CSS 旋转以及动画改变的对象位置可能产生偏差。

在「源码 → 工程兼容性」点击「预览写回 网页源码」，检查差异再应用。当前支持内联模块和本地 JS、TS 模块里的顶层 const 对象，要求从 three 或 three/webgpu 导入支持的构造器，并通过唯一的独立单参数 add 语句挂载。写回会在挂载语句后插入带标记的变换赋值。若后续脚本再次设置同一属性，它仍可覆盖写回值。动态生成、重复挂载或无法确认来源的对象继续使用编辑覆盖。

网页场景支持编辑单一材质的颜色、金属度、粗糙度和不透明度，灯光的颜色与强度，以及相机的缩放和透视视场角。只显示对象实际提供的参数。首次编辑材质会为该网格复制材质。多材质数组、贴图编辑和自定义着色器参数暂不支持。未加入场景树的活动相机会单独列出。对于顶层声明并传给独立 render 调用的相机，写回会在渲染前更新投影矩阵。

「工程兼容性」列出常见媒体标签和加载器字面量引用的静态 HTTPS 资源。选择「下载并预览本地化」会请求该网址，确认差异后才把资源放入 assets 目录并替换引用。仅下载允许使用的资源。单次上限 32 MiB，需支持跨域，不发送凭证，不跟随重定向。含查询参数的地址、动态 URL、脚本和 CDN 模块需要单独处理。

Agent 可通过 `studio_project.read` 的 compatibility 字段检查导入，调用 `studio_files` 的 `preview_repair` 规范化受支持的 Addons 路径或补齐扩展名，使用 `preview_visual` 预览写回。传入当前 expectedRevision，确认差异后使用 apply_batch。其他依赖或业务逻辑修复仍需 Agent 提交 preview_batch。

本机 IndexedDB 对 Base64 长度达到 4 MiB 的单个资源按 4 MiB 文本分块，以 SHA-256 校验并复用上一版相同块。每次仍会读取和计算资源摘要，ZIP 导出仍生成完整归档。目录与 ZIP 上限为 256 MiB，工程文档上限为 384 MiB。开发时运行 `npm run libraries:build` 生成离线库和网页模块。

## React Three Fiber 项目

已有 React Three Fiber 工程可继续使用自己的开发服务器、依赖和渲染循环。以下使用 Engine SDK 的 `/fiber-vite` 入口。请确保已有工程与 SDK 共用一份 Three.js。

### 在 Vite 项目发现画布

将下面的插件加入原有 Vite 插件数组。默认只处理当前启动目录下 src 内的客户端模块。使用 monorepo 时可以传入绝对路径。

~~~js
import {agentScapeFiber} from 'agentscape3d-engine/fiber-vite';

export default {
  plugins: [agentScapeFiber({projectRoots:['src']})]
};
~~~

普通业务组件仍从 `@react-three/fiber` 导入 Canvas。插件在画布内放置一个无可视节点的观察组件，使用宿主的 React 和 Fiber。它不会接管渲染，也不会为按需渲染的项目额外启动动画循环。首个 Fiber 帧回调发布场景，后续帧刷新相机。renders 为该观察组件经历的帧回调数，不代表 GPU 已完成绘制。

插件默认分析所选目录中的 JSX 和 TSX。若顶层具名函数或箭头组件直接返回 mesh、group 或 instancedMesh，编译时为根节点添加 onUpdate，记录源文件、行号和组件名。带有显式 onUpdate 或展开属性的根节点会跳过，子节点也不会自动继承该分类。原始文件和 Three.js 对象的 name、userData 保持不变。可用 `agentScapeFiber({sourceHints:false})` 关闭。以[示例中的 CoffeeCup](../examples/native-fiber/src/World.jsx) 为例，网格没有名称，扫描仍返回 source 类别依据及 cup 推测。多个同名组件需要额外的唯一身份才能跨运行关联。

~~~js
import {createSceneObserver, listNativeScenes, subscribeNativeScenes} from 'agentscape3d-engine';

function read(candidate) {
  if (candidate.source !== 'fiber' || !candidate.isActive?.()) return;
  const observer = createSceneObserver(candidate);
  const page = observer.semantics({limit:32});
  console.table(page.items.map(({name,category,source,worldPosition}) =>
    ({name,category,source,worldPosition})));
}
listNativeScenes().forEach(read);
const unsubscribe = subscribeNativeScenes(read);
// 在应用的清理函数中调用 unsubscribe()。
~~~

订阅只报告新出现的根场景。状态变化后再次调用 semantics 即可读取当下的节点。多画布使用 candidate.id 分别寻址。卸载时自动移除对应候选，旧观察器返回 SCENE_CLOSED。角色和物理需要显式 attachNativeScene，并由应用负责在卸载前关闭会话。按需渲染时应用需主动请求渲染来展示运行时的改动。

没有使用 Vite 的应用也可以自行包装 Canvas，二选一即可。手动包装只发现运行时对象，不执行 JSX 源码分析。

~~~js
import * as React from 'react';
import * as Fiber from '@react-three/fiber';
import {createFiberCanvas} from 'agentscape3d-engine';
export const Canvas = createFiberCanvas(React, Fiber);
~~~

当前验证边界为浏览器端 Canvas、WebGL、React 19 和 Fiber 9.8.2。直接调用 Fiber createRoot、第三方库内部创建的 Canvas、服务器渲染和 React Native 未覆盖。插件运行在已有工程内。Studio 尚不能通过拖入 JSX/TSX 目录自行安装依赖并启动 React 应用。

### 复验两个独立画布

在已经安装仓库依赖和 Playwright Chromium 的工作区运行。命令使用 .tmp 中的独立测试项目与 SDK 快照，测试只在该副本里加载本地 SDK。参见[示例工程](../examples/native-fiber/src/main.jsx)和[浏览器验收脚本](../dev/benchmarks/native-fiber.mjs)。

~~~powershell
node dev/build-sdk.mjs --engine --snapshot .tmp-sdk-fiber
New-Item -ItemType Directory -Force .tmp/fiber-host | Out-Null
if (!(Test-Path .tmp/fiber-host/package.json)) {
  '{"private":true,"type":"module"}' | Set-Content -Encoding ascii .tmp/fiber-host/package.json
}
npm install --prefix .tmp/fiber-host --legacy-peer-deps --ignore-scripts --no-audit --no-fund --save-exact @react-three/fiber@9.8.2
node dev/benchmarks/native-fiber.mjs --dev
node dev/benchmarks/native-fiber.mjs
~~~

检查两个画布、按需更新、物品分类和支撑候选。再把桌面作为静态碰撞体，让物理杯子从 1.9 米落向 0.8 米桌面。关闭会话后核对原对象身份和渲染函数，最后卸载并重建其中一张画布。

## 不写代码也能试运行：原生场景可视化引导

启动本项目示例服务器后，访问 `/examples/native-scene/`。这是一个 **原生 Three.js 工程与 AgentScape 注入层相互独立** 的演示，不会修改 `examples/native-scene/project/main.js`。

1. **连接场景**：从已发现的可信 Three.js Scene 中选择目标，挂载 AgentScape。宿主渲染器、Shader、动画和原始 Mesh 继续运行。
2. **注入资产**：点击“注入柜子、杯子和 Agent”，验证这些实体加入同一场景以及物理落地。此时仍是未保存的修改。
3. **保存注入层**：点击“保存注入层”，先在 OPFS 写入不可变内容块并完整校验，然后在 IndexedDB 原子发布最新存档指针。出现“已保存注入层”才视为保存成功。
4. **刷新后恢复**：重新打开页面并连接同一个原生项目，自动寻找并恢复最新存档。也可以点击“恢复最近存档”，主动丢弃当前未保存的 AgentScape 修改，回到已发布版本。

本机 MCP 属于**可选的独立连接**：需要真正启动并认证 MCP 服务，然后勾选“连接本机 MCP”。不勾选 MCP 时，手动注入、保存和恢复仍然能运行。示例中的所有操作反馈都来自真实 SDK 返回值，不模拟“已保存”或“已连接”。

保存失败不会发布新的最新指针；恢复失败会展示错误，并依赖 Runtime 的回滚机制维持原世界。宿主原项目的几何、材质、Shader、动画、源码和渲染循环从不进入 Overlay 存档。OPFS/IndexedDB 是当前浏览器来源的私有存储，清除站点数据或换设备不具有自动备份效果。生产项目请按下面章节提供自己的存储后端和权限规则。
## 1. 显式接入（推荐）

在已经安装 `agentscape3d-engine three` 的可信 Three.js 项目中：

```js
import { AgentScape } from 'agentscape3d-engine';

// scene / camera / renderer / floor 由原项目创建和管理。
const session = await AgentScape.attach({
  scene,
  camera,
  renderer,
  autoStart: false, // 宿主已有动画循环时，由宿主驱动 Runtime
  walkableMesh: floor, // 从静态地面 Mesh 创建碰撞体与导航来源
});
await session.scene.addModel({ id: 'cup_01', asset: 'builtin://cup', position: [0, 2, 0] });

// 原项目已有的 requestAnimationFrame 回调中：
// session.scene.frame(timestamp);
// renderer.render(scene, camera); // 或原本的 composer.render()

// 原项目仍在运行时，可以安全移除 AgentScape 的整个注入层：
// session.close();
```

- `autoStart: false` 时必须在宿主帧循环中持续调用 `session.scene.frame(timestamp)`，否则物理模拟/Agent Job 不会自行推进。默认 `autoStart: true` 使用独立的 requestAnimationFrame；两种方式只选择一种，不要重复驱动同一 Runtime。
- `colliders` 描述参与 AgentScape 物理引擎的宿主环境。原生可见 Mesh 不会被自动扫描。`walkableMesh` 显式指定静态地面，提取世界坐标碰撞三角网格并作为导航来源；`staticMeshes` 用于其他明确选定的静态障碍物。
- 仅支持可信、保持静止的普通 Mesh；拒绝 SkinnedMesh、InstancedMesh、Morph Mesh、动态标记或过大几何。最多 32 个 Mesh、100,000 个三角面、200,000 个顶点。仍可使用 `navigationRoot` 指定导航根，导航是否成功以 Runtime 真实作业验证为准。
- 必须复用同一份 `three` 构造器。`NATIVE_THREE_INSTANCE_MISMATCH` 说明项目存在不兼容或重复实例；先检查打包器去重，不能靠转换原生对象绕过。
- 仅在可信项目中注入；不要把浏览器内执行任意外来代码当成不可信代码沙箱。

## 2. 原生组件和语义注入

原生模式提供 `native.addComponent()`，用于把宿主创建的任意 Three.js `Object3D` 挂载到指定父节点，并可同时注册语义实体。组件被移除时只解除场景挂载和语义注册，不会调用几何体、材质或纹理的 `dispose()`。

`onAttach` 适合在绑定完成后初始化语义和组件，回调可以直接使用宿主传入的 Three.js 实例。

```js
const session = await AgentScape.attach({
  scene, camera, renderer, autoStart: false,
  onAttach({ scene: api, native, three }) {
    const material = new three.MeshPhysicalMaterial({
      color: 0x5577ff, metalness: 0.75, roughness: 0.2, transmission: 0.25,
    });
    const mesh = new three.Mesh(new three.SphereGeometry(1, 32, 16), material);
    native.addComponent({
      id: 'energy-core', object: mesh,
      semantic: { label: '能量核心', read: () => ({ material: mesh.material.type }) },
    });
    api.registerAction({
      target: 'energy-core', name: 'setIntensity',
      parameters: { type: 'object', properties: { value: { type: 'number' } }, required: ['value'], additionalProperties: false },
      execute({ value }) { material.emissiveIntensity = value; },
    });
  },
});
```

## 3. 完全不改原项目源文件的可选发现路径

`examples/native-scene/project/main.js` 是没有 AgentScape 引用的独立原生项目。Vite 启动阶段配置 `nativeScenePlugin({projectRoots:[...]})`，仅对选定目录下的 `import ... from 'three'` 提供模块 shim，以观察 `WebGLRenderer` 渲染过的 Scene。随后由独立启动文件调用 `listNativeScenes()`、`attachNativeScene()`。

- 这种 shim **不是**对任意项目、任意模块路径或 WebGPU 渲染器的通用拦截。应只对可信、明确配置的项目目录启用。
- 如果愿意在应用入口显式调用 `AgentScape.attach()`，不需要自动发现 shim。
- 本地 MCP 的 HTTP Bridge 是独立服务，浏览器使用本机受限 origin 与自动会话连接；远程部署不得默认开放自动注册。

## 3. 持久化与能力边界

原生模式仍拒绝 `scene.save()`、完整原生项目导入/导出及 `setStyle()`，这些能力会错误地把宿主项目伪装成 AgentScape 项目。现在提供独立的 AgentScape 注入层 Overlay 持久化：

```js
import { AgentScape, WorldStorage, WorldDirectory } from 'agentscape3d-engine';

const session = await AgentScape.attach({
  scene, camera, renderer,
  hostProjectId: 'com.example.my-three-game',
  hostRevision: 'world-layout-v3', // 地面/障碍/导航布局改变时更新
  walkableMesh: floor,
});
const directory = await window.showDirectoryPicker();
const storage = new WorldStorage(new WorldDirectory(directory));

// 保存只包含 AgentScape 管理的实体、状态与资产。
const root = await session.scene.saveOverlay(storage);
// 宿主应用必须把 root 引用保存到自己的项目配置/数据库中。

// 新进程或新挂载后，使用相同 hostProjectId / hostRevision：
const prepared = await session.scene.prepareOverlay(storage, root);
// 先校验和准备所有依赖；原世界此时尚未改变。
await prepared.commit();
// 或直接调用 await session.scene.restoreOverlay(storage, root)。

// 需要搬运时，使用既有 ASWORLD 分块归档协议：
await session.scene.exportOverlay(storage, root, writer);
const importedRoot = await session.scene.importOverlay(storage, source);
```

- 持久化需要显式提供稳定的 `hostProjectId`；可选但建议提供 `hostRevision`，它必须在宿主几何、碰撞或导航布局变化时更新。身份或版本不匹配时拒绝恢复。
- Overlay 复用 `WorldStorage` 的内容寻址块、哈希校验和流式归档。保存返回的 root 引用必须由宿主另行持久化；内容块不会替宿主保存项目文件或配置。
- 仅保存 AgentScape 的实体、资产、实体状态和必要运行配置；不保存宿主源码、Mesh、材质、Shader、动画、相机、渲染器或宿主环境状态。
- `prepareOverlay()` 在独立资源与 Runtime 状态中完成检查；只有 `commit()` 才替换当前 AgentScape 注入层。提交失败由现有 `WorldRuntime.installWorld()` 回滚。准备对象不用时调用 `dispose()`。
- Overlay 是宿主项目的附属数据，不是完整 Three.js 项目备份。宿主仍负责保存自己的源码、模型、相机、灯光和渲染配置。

### 可靠存档指针与自动恢复（PR-05）

`saveOverlay(storage)` 仍提供底层显式 API。推荐使用 `openNativeOverlayCheckpoint` 将存档的完整流程包起来：

```js
import {
  AgentScape, WorldStorage, WorldDirectory,
  IndexedDBNativeOverlayHeadStore, openNativeOverlayCheckpoint,
} from 'agentscape3d-engine';

const session = await AgentScape.attach({
  scene, camera, renderer,
  hostProjectId: 'com.example.my-three-game',
  hostRevision: 'world-layout-v3',
  walkableMesh: floor,
});
const storage = new WorldStorage(
  new WorldDirectory(await navigator.storage.getDirectory())
);
const heads = new IndexedDBNativeOverlayHeadStore({
  key: 'com.example.my-three-game:world-layout-v3'
});
const checkpoint = await openNativeOverlayCheckpoint(session.scene, storage, heads);
// 默认读取并恢复最新存档；没有存档时不改变世界。
await checkpoint.saveLatest(); // 写内容块、验证依赖、最后原子发布 head
```

- 内容块存于浏览器 OPFS，最新 root 引用存于 IndexedDB 的读写事务中。浏览器重新加载时重建 `storage`、`heads`，再调用 `openNativeOverlayCheckpoint()` 即可恢复；无需全量 JSON 和重新导入宿主 Three.js 项目。
- `saveLatest()` 先读取预期 root，再生成新内容块，在隔离环境中完整准备并验证，最后以 compare-and-swap 发布；未准备成功或其他标签页抢先更新 root 时，旧的最后有效存档保持不变。
- `restoreLatest()` 如果 root 的内容块损坏、身份/版本不匹配或提交失败，会抛出明确异常，而不是覆盖当前场景；宿主决定告警、重试或回退。提交失败的 Runtime 回滚使用 PR-04 既有机制。
- 只针对通过 `hostProjectId` 标识的可信原生场景，不替宿主保存其源代码、物理网格或动画。不同浏览器、浏览器配置文件和清空站点存储后的 OPFS/IndexedDB 彼此隔离；若需要跨设备备份，可使用 `exportOverlay` 导出分块归档并由宿主保存。
- 无法使用 IndexedDB 或 OPFS 的非浏览器环境，可注入自定义 `WorldStorage` 块后端和实现 `read()/publish(expected,next)` 的持久 root 后端。`MemoryNativeOverlayHeadStore` 只适合测试，不可当作跨进程持久存储。指针后端的 `publish` 必须具备原子 CAS 语义。

场景的可视显示、物理注册与 Agent 动作验收是不同条件：`scene.addModel()` 成功不保证导航或动作执行成功，应继续观察 `scene.observe()` 和 Job 验证证据。

## 4. 本仓库真实验收

```sh
npm ci
npx playwright test tests/browser/native-scene.spec.js
npx vitest run tests/integration/native-scene.test.js tests/integration/native-scene-plugin.test.js tests/integration/native-scene-overlay.test.js tests/integration/native-overlay-checkpoint.test.js
npm run sdk:verify
```

浏览器测试使用真正的 MCP HTTP 服务、Playwright/Chromium 和物理 Runtime，验证 Shader、InstancedMesh、原生动画、对象注入、Agent 导航、卸载及旧会话失效。SDK 验收额外在干净 npm 消费项目中验证模块实例身份和生命周期。不需要 Docker 或模型供应商密钥。
