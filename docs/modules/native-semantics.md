# 原生 Three.js 工程导入与物品语义

| 手里的项目 | 推荐入口 | 能验证什么 |
| --- | --- | --- |
| 普通 Three.js 源码目录、ZIP 或含单个内联模块的 HTML 工程 | Studio 打开目录或导入 ZIP | 解析源码、生成入口、检查首帧和动画，保留原件 |
| 使用插件的工程 | 用本地已有依赖预打包 | 以构建成功、资源就绪、运行无错误分别验收 |
| React Three Fiber Canvas | [Engine 的 Vite 插件或画布组件](../native-threejs-integration.md#react-three-fiber-项目) | 已运行应用内的多画布发现、语义扫描、状态更新和卸载。物理会话由宿主按需挂载 |
| 已运行的复杂应用或框架项目 | [显式挂载](../native-threejs-integration.md)并提供场景、相机、渲染器 | 读取活跃场景树。原应用负责初始化和渲染，无法自动还原所有源码逻辑 |
| 单个自包含 GLB | Studio 打开 GLB 场景 | 浏览模型层级、识别与修正物品，缺失的应用行为需要另行定义 |

以沙发为例，模型里的 sofa 名称提供分类线索，子网格提供尺寸和空间位置。四视角模型另给出 studio couch 候选。作者可以修正名称并随工程保存。sit 只是动作建议，能否坐还取决于运行时是否提供了相应能力及当前条件。检查分类有分歧的对象时，在面板中展开分类依据，逐一核对来源。

## 从 Studio 开始

可直接打开[书桌示例目录](../../examples/code-project/native-reading-desk)。这是一个没有 createProject 的普通 Three.js 入口。运行后搜索 book 验证「植物图鉴」来自 userData，搜索 mug 查看杯子与 Oak desk 的支撑候选。

1. 打开 Studio 的「代码世界 → 打开源码目录」，或导入 ZIP。只对可信代码点击运行，Studio 在浏览器同源上下文执行项目。
2. 如果文件列表中出现 `agentscape-entry.js` 或 `agentscape-entry.ts`，它就是生成的运行入口。原始入口仍保留。生成入口是转换时的副本，修改原始入口后需重新导入。相对路径依赖仍由工程共享。
3. 点击运行，切换到「场景编辑 → 物品语义与空间关系 → 扫描场景」。留空即可列出未注册节点。选择对象后可修改名称和类别、查看来源、包围盒关系、候选动作以及局部网格分析。点击「保存世界状态」后，身份唯一的修正随工程保存。也可以在源码中声明 `mesh.userData.semantic = {label:'茶杯',category:'cup'}`。
4. 输入假设质量，点击「分析部件」。几何与质量预检对当前物体无副作用。正式绑定后，实时能力由 Runtime 决定。

### 从已有 GLB 房间开始

在空白代码世界点击「打开 GLB 场景」或拖入单个自包含 GLB。Studio 生成可编辑的 Three.js 工程，用内置加载器处理 Meshopt 和 KTX2，自动取景并支持轨道观察。约束沿用内嵌资产检查，单个 GLB 上限 32 MiB、256 个节点、层级深度 16，不允许外部缓冲和图片 URI。SDK 自行部署时需要提供 /basis/ 解码资源。场景中的静态外观不会自动注册为可操控刚体。

复验样本来自 [Tevy Furnished Apartment Room v2](https://tevy.dev/models/apartment-room)，授权 CC0 1.0。以下命令按固定 SHA-256 获取文件到 .tmp，并在浏览器里检查房间显示、9 个命名对象的分类、关节候选诊断以及沙发标注重开。

~~~powershell
node dev/benchmarks/fetch-native-room.mjs
$env:AGENTSCAPE_ROOM_GLB = '.tmp/native-room.glb'
node node_modules/@playwright/test/cli.js test native-room.spec.js
~~~

![Studio 中直接打开的 Tevy 公寓，含书架、盆栽、沙发、茶几、地毯和落地灯](../assets/native-room-preview.png)

命名对象的检查只测规则匹配，不计作视觉模型成绩。组节点使用可测子网格包围盒的并集，partOf 指向最近的已知语义祖先。遇到变形、不可测或超过预算的子网格，包围盒可能不完整。

### 保存和恢复人工修正

保存时按显式 userData.semantic.id、注册实体 ID、源码变量或带祖先层级的唯一名称依次选择身份。无稳定标识、重名和不可读取几何的标注仅留在当前会话，保存结果 diagnostics 提供跳过原因。优先给反复使用的同名物体分配不同的显式 ID。

保存内容包含工程源码和资源摘要、对象身份摘要、几何摘要以及人工修正值。对象 UUID、数组下标、视觉推测、物理回执都不能充当重新绑定的依据。打开工程或 ZIP 时检查源码、资源、身份和几何，发生变化时跳过并报告 semanticRestore。对于整组标注，几何摘要涵盖子树中网格的顶点、索引及子节点的相对变换。移动整组仍可恢复，更换内部网格或重排内部结构会跳过。即使只改注释也会使源码摘要变化。代码分支合并会像其他运行状态一样排除旧修正。此处的自动保存范围是代码工程，独立宿主的 Overlay 不会持久化这批记录。

### 能导入什么

- 原有 createProject 工程继续使用自己的入口。普通 JS/TS 模块可识别从 three 导入的构造器、唯一 Scene、PerspectiveCamera 或 OrthographicCamera、WebGLRenderer。支持顶层变量或同步初始化函数内对顶层变量的赋值。自动适配部分 render、RAF、setAnimationLoop、事件监听、画布挂载和本地 TextureLoader 引用。
- 目录入口优先匹配 main、world、index 和 src/main、src/index 的 JS/TS 文件，只有一个脚本时直接采用。仍有多个候选时，尝试 index.html 或唯一 HTML 中的单个模块，读取本地 src 或提取内联模块。HTML 里的 CSS、页面布局、远程脚本、import map 与任意 DOM 逻辑不自动重建。
- 普通 Vite 工程中，如果 WebGLRenderer 的 canvas 直接来自简单的 querySelector 或 getElementById，生成入口会创建项目专用画布。按 window.innerWidth 和 window.innerHeight 设置尺寸的项目改为跟随预览区。相对路径的纯 CSS 副作用导入保留为资源，不应用到 Studio 页面。
- Three.js 附带的 OrbitControls 和 lil-gui 可以由宿主管理，支持单独命名导入和单次顶层构造。多次构造、嵌套函数内构造或其他插件仍可能需要预打包。
- 浏览器不会自动安装依赖。含已安装 npm 包或 Three addons 的入口可运行 `node dev/build-code-project.mjs src/main.js output.json my_world`，再将 JSON 导入 Studio。可选第四个参数为资源清单文件路径，格式见 [Code Project](code-project.md)。
- 对多个场景、任意框架、后处理、复杂控制器、全局写入和特殊生命周期，请保留宿主，按[原生接入指南](../native-threejs-integration.md)显式挂载。入口转换只覆盖常见语法，不能阻止项目或依赖中的任意副作用。

## 查询、修正与验证

~~~js
import {createSceneObserver} from 'agentscape3d-engine';

const native = session.scene.native;
const observer = createSceneObserver(native);
const page = observer.semantics({limit: 12});
const item = page.items.find(row => row.type === 'Mesh');
if (item) {
  const target = {nodePath:item.nodePath, objectUuid:item.objectUuid};
  const parts = observer.parts({...target, proposedMass:0.3});
  console.log(item.evidence, item.relations, parts.carryPreview);
  // 配对展示人工审核结果。实际值应来自用户输入。
  observer.reviewSemantic({...target, label:'样例物品', category:'sample'});
  console.log(observer.semantics(target).items[0]);
  observer.reviewSemantic({...target, reset:true});
}
~~~

MCP 使用 `scene_query`，operation 为 `semantics`、`parts` 或 `probe_joint`。先传运行项目的 expectedRevision，再沿用结果中的 expectedRuntimeId 和 expectedSceneRevision。定向查询或分析部件需同时传 nodePath 和 objectUuid。路径是当前场景中的子节点下标链。对象被替换后需要重新扫描。搜索最多 8,192 个节点、128 层和 200 万顶点，每页最多 64 条。分页会重新读取当前帧，动态场景如需稳定视图请先暂停。

| 字段 | 读取方式与限制 |
| --- | --- |
| category / evidence | 修正、原生绑定、userData、高分视觉结果、节点名和源码变量依次参与。规则分数未经概率校准 |
| code | 转换入口里的变量、行号和修改变换的函数名。基于语法线索，未验证函数用途 |
| binding / live | 绑定 ID 和物理登记情况。指定单个绑定目标时才读取实时状态及能力，状态摘要最多 32 个标量。完整信息用 scene.inspect |
| relations | 每个对象最多 12 条世界轴对齐包围盒关系。Y 向上，支撑容差 0.015，邻近阈值 0.5 世界单位。内部、邻近与支撑都需要独立验收 |
| bounds | 静态 Mesh 自身顶点的世界包围盒。蒙皮、实例、形变等未测对象可见于目录，缺失计入 missingBounds。GPU 位移不会反映到 CPU 包围盒 |
| parts | 对共享完整边的三角形作连通分析，精确相同坐标合并。单网格最多 10 万三角形、256 块，返回最大的 32 块。门板两侧转轴或抽屉滑动方向为局部坐标假设 |
| candidates | 一律不可直接执行。几何连通块不必然对应功能部件，真实关节需要锚点、限位、碰撞和运动验证 |

### 在独立物理场景验证关节

选择 door 或 drawer，输入大于 0 且不超过 100 kg 的假设质量，再点击「验证关节」。SDK 使用 `await native.probeJoint({nodePath,objectUuid,proposedMass:1})`。门优先检查靠近边缘的原始枢轴，缺少时分别尝试两侧。抽屉沿估计深度方向试滑。求解器检查正反方向、目标误差、碰撞、停稳及回位。临时试验只测试指定角度或行程，没有测量完整运动限位。

当前支持世界坐标下无初始旋转、单位缩放的刚性目标，可选择模型原有的枢轴组。移动部分使用定向包围盒或连通块盒，其他可见宿主网格按静态三角形处理，最多 32 个障碍网格、10 万三角形。动态环境、宿主材质形变与后来注入的运行时对象不在本次试验范围内。报告只描述采样帧的临时试验，不会注册实际关节或自动启用动作。即使临时试验通过，实际交互仍需绑定、执行和验收。

公寓样本的门具有可识别的边缘枢轴，但代理碰撞体在初始姿态已与房间几何重叠，正反 60° 均未通过。保留此负例，避免把已识别的门误当成可执行的开门动作。

### 把通过的候选关节绑定到原物体

仅在宿主确认质量、方向及固定底座后调用。要求原对象有名称，默认父节点是 Group，兄弟节点是静止的叶子网格。先从 report.trials 选定通过的序号，再把同一会话的原始报告交回 SDK。复制、过期或已用过的报告无效。

对于带嵌套部件的家具，可以在绑定时提供 fixedSiblingUuids，逐一指定当前会话中允许固定的全部直接兄弟节点。该模式支持 Group 或普通 Object3D 父节点，固定部分按网格连通块生成盒状碰撞体，保留搁板间的空隙。若兄弟节点还需要独立活动，应使用显式多关节定义。已标为动态的部件不能作为固定底座。见[双开门柜工程](../../examples/code-project/native-cupboard/assembly.js)。

~~~js
const report = await native.probeJoint({nodePath, objectUuid, proposedMass:0.5});
// 例中作者指定第一个方向。其他场景需检查方向及底座。
if (report.trials[0]?.passed) {
  native.bindProbedJoint({id:'cabinet', report, trialIndex:0});
}
~~~

试验使用静态三角形环境，现场绑定使用底座网格的盒状代理，现场其他障碍物仍需由宿主登记。绑定之后要用实际角色执行并检查运动结果，见[柜门执行测试](../../tests/integration/native-joint-probe.test.js)。

### 宿主明确授权搬运

对于可独立移动且不受宿主动画控制的叶子 Mesh，开发者可在接入后调用 `native.bindScannedCarryable({id:'parcel',nodePath,objectUuid,mass:0.3})`。质量以千克计，由作者提供。该操作会注册动态刚体并将变换交给物理系统，返回原生绑定句柄。代码工程应在 setup 中重新定位并绑定，避免跨运行复用 UUID。被遮挡、超出可达距离、角色持有其他物体等执行条件仍由 Runtime 检查。参见[真实拿取和支撑接触测试](../../tests/integration/native-carry.test.js)。

## 可选的本机四视角分类

从仓库根目录启动下列服务。把 origin 改成地址栏中实际的本地 Studio 来源。需要 uv、curl 和 Python 3.12。首次运行会安装脚本依赖，并下载校验过摘要的模型和标签到 .tmp。关闭服务可按 Ctrl+C。

~~~sh
uv run --python 3.12 dev/semantic-vision.py --origin http://127.0.0.1:5173
~~~

选择具有包围盒的物品，点击「本机四视角识别」。浏览器将四张隔离渲染的 JPEG 发给 127.0.0.1:4199。服务在 CPU 上使用 [ONNX MobileNetV2](https://github.com/onnx/models/tree/main/validated/vision/classification/mobilenet)，平均四个视角的分类概率，无需上传工程。ImageNet 是固定类别集，简模、抽象物体和合成材质可能误判。低于 0.7 的结果仅展示候选。分数较高也不授予任何动作。宿主可通过 `observer.recognize(target, async frames => ...)` 自行接入模型，返回 category、confidence 以及可选 label、actions、model。

### 家具只看图像能认出多少

房间场景可选用 [CLIP ViT-B/32 的 ONNX 量化版本](https://huggingface.co/Xenova/clip-vit-base-patch32/tree/6b7c523703ae26e39be4b03774966f8571c7f523)。本地服务执行以下命令，首次启动下载约 156 MB 模型和分词器，固定摘要校验后缓存。两个服务共用端口，同时只启动一个。

~~~powershell
uv run --python 3.12 dev/semantic-vision.py --origin http://127.0.0.1:5173 --model clip
~~~

服务端将[预设词表](../../dev/semantic_clip.py)中 50 种物品与一个未知选项分别编码，每种使用三个英文描述。四张图像分别匹配词表，取各视角分数的均值。只有第一候选非未知、平均分至少 0.7 且至少 3 个视角首选一致，才参与类别判定。分数取决于候选词表，不能当作正确概率。已有人工标注、绑定和明确声明优先。点击候选只填充类别输入框，点击「修正语义」才写入人工标注。

同一场景的 [24 张截图对照报告](../../dev/benchmarks/room-vision-comparison.json)记录了图片摘要、预设宽类和两个后端的原始结果。名称只用于选择对象和评测。两模型词表不同，测试比较的是两种实际可用的分类方案。

| 物体 | MobileNet 第一候选 | CLIP 第一候选 | 四视角首选一致数 | CLIP 参与类别判定 |
| --- | --- | --- | --- | --- |
| 书架 | bookcase | bookshelf | 2 | 否 |
| 沙发 | studio couch | sofa | 2 | 否 |
| 茶几 | parallel bars | table | 3 | 否 |
| 落地灯 | lampshade | lamp | 3 | 是 |
| 盆栽 | vase | plant | 4 | 是 |
| 地毯 | tray | unknown | 3 | 否 |

按预定宽类统计，MobileNet 命中 3 项，CLIP 命中 5 项。CLIP 仅采纳 2 项。样本来自同一房间，且选择词表时已知房间物品类型，仍须在陌生空间验证。复验对照报告时按下文在 4178 端口运行测试。服务命令加上 `--model clip`，浏览器测试前设置 `$env:AGENTSCAPE_ROOM_VISION = 'clip'` 和 `$env:AGENTSCAPE_CACHE_TEST_VIEWS = '1'`。测试通过后运行以下命令从 .tmp 回放相同 JPEG，生成 .tmp/room-vision-comparison.json。只在固定公寓测试开启截图缓存。

~~~powershell
uv run --python 3.12 dev/benchmarks/compare-native-vision.py
~~~

### 在第二个房间隐藏名称

[办公室茶水间](https://tevy.dev/models/break-room)使用 Tevy CC0 v2 资源。[浏览器测试](../../tests/browser/native-break-room.spec.js)固定 CLIP 后端源码和模型摘要，导入前把节点、网格和材质替换为编号并移除它们的 extras。每次调用前确认类别来源为 unknown。统计的是 6 个场景节点，四把连在一起的椅子只算一个目标。

[首次视觉测试](../../dev/benchmarks/native-break-results.json)只命中椅子这一组。冷冻室门、冰箱门和微波炉门都被识别为把手，灯和墙都返回未知。自动采纳 0 项，误采纳 0 项。三扇门按部件本身评分，不能用家电整体类别替代。页面未要求人工修正，因此没有人工耗时数据。

观察失败后新增了独立几何提示。完整、可见的非网格组若呈竖直薄板状，且原点靠近侧边，扫描结果会带有 geometryHint，提供世界坐标中的轴向和枢轴候选。在同一房间回归时，三扇门都出现了提示，另外三个目标没有出现。这个结果属于针对已知样本的回归，未计入首次盲测。侧边对齐的窗扇和静态装饰也可能触发提示，旋转后的世界包围盒可能漏报。需要作者确认类别，再单独进行关节试验。

先在一个终端运行以下命令。

~~~powershell
node dev/benchmarks/fetch-native-room.mjs --office
uv run --python 3.12 dev/semantic-vision.py --origin http://127.0.0.1:4178 --model clip --limit 6
~~~

在另一个终端运行测试，查看 .tmp/native-break-results.json。

~~~powershell
$env:AGENTSCAPE_BREAK_ROOM = '.tmp/native-break.glb'
$env:AGENTSCAPE_TEST_PORT = '4178'
node node_modules/@playwright/test/cli.js test native-break-room.spec.js
~~~

### 默认轻量模型单独复验

[公寓实测记录](../../dev/benchmarks/native-room-vision.json)中，浏览器用名称定位物品，发给模型的请求体只有四张 JPEG。事先给每件物品规定可接受的 ImageNet 近似标签，记录原始第一候选。书架、沙发、落地灯命中宽类，其中落地灯识别为灯罩。茶几被识别为双杠，盆栽为花瓶，地毯为托盘。六项均未达到 0.7，自动采纳为零。这个小样本反映了合成外观和固定词表的限制，不能代表通用识别准确率。

复测时先下载上述公寓样本，在一个终端运行以下服务。

~~~powershell
uv run --python 3.12 dev/semantic-vision.py --origin http://127.0.0.1:4178 --limit 6
~~~

在另一终端运行以下测试，结果写入 .tmp/native-room-vision.json。

~~~powershell
$env:AGENTSCAPE_ROOM_GLB = '.tmp/native-room.glb'
$env:AGENTSCAPE_ROOM_VISION = '1'
$env:AGENTSCAPE_TEST_PORT = '4178'
node node_modules/@playwright/test/cli.js test native-room.spec.js --timeout=240000
~~~

## 外部样本复验

### 两个独立 Vite 仓库

两个样本使用仓库固定提交中的非隐藏文件，不执行 npm 安装或项目脚本。脚本获取文件后，浏览器测试会在运行项目前验证目录摘要。重新运行时检查旧画布已移除，控制器恢复了旧画布的触摸行为。

| 工程 | 验收范围 |
| --- | --- |
| [nkthuan/threejs-vite](https://github.com/nkthuan/threejs-vite/tree/5e15e277cd9dd7e66788711010f677128cac045c) | 省略扩展名的控制器导入、六面材质立方体动画、窗口尺寸与预览区适配 |
| [stnwlls/threejs-vite-starter](https://github.com/stnwlls/threejs-vite-starter/tree/7ab0e67884a15c5d8b8d247c75b166643fc73add) | 原始模板只有相机，验证独立画布、OrbitControls、GUI 和重复运行时的面板数量 |

~~~powershell
node dev/benchmarks/fetch-vite-samples.mjs
$env:AGENTSCAPE_VITE_SAMPLES = '.tmp/vite-samples'
node node_modules/@playwright/test/cli.js test three-source-adapter.spec.js -g "Vite folder"
~~~

### Three.js 官方示例

[静态报告](../../dev/benchmarks/native-three-r180.json)涵盖 [Three.js r180 examples](https://github.com/mrdoob/three.js/tree/r180/examples) 中 10 个 HTML 模块。6 个生成了语法有效的适配入口，另外 4 个涉及无法接管的生命周期、全局写入或场景识别失败。静态报告不执行下载代码。单仓库样本不代表通用兼容率。

[浏览器测试](../../tests/browser/three-source-adapter.spec.js)验证了官方 Cube 的目录与贴图导入、动画变化，Shapes 的 Stats 插件预打包与 Mesh 扫描，以及 Instancing Dynamic 的一万个动态实例。后者作为一个 InstancedMesh 节点列出，尚未拆成逐实例语义。入口内常见的 setTimeout 和 setInterval 回调随项目时间运行，跳帧时每个定时器每帧最多触发一次。三个样本都检查原件摘要。使用下列 PowerShell 命令复验。若要同时测试真实视觉服务，先在另一终端按上述方式启动服务，将 origin 指向 http://127.0.0.1:4178 并设置 AGENTSCAPE_TEST_VISION=1。

~~~powershell
$base = 'https://raw.githubusercontent.com/mrdoob/three.js/r180/examples'
$env:AGENTSCAPE_THREE_SURVEY = '.tmp/three-survey'
$env:AGENTSCAPE_THREE_R180 = '.tmp/native-three-r180'
New-Item -ItemType Directory -Force .tmp/three-survey,.tmp/native-three-r180/textures
$report = Get-Content dev/benchmarks/native-three-r180.json -Raw | ConvertFrom-Json
foreach ($sample in $report.results) {
  $file = $sample.file
  curl.exe -fsSL "$base/$file" -o ".tmp/three-survey/$file"
  if ((Get-FileHash ".tmp/three-survey/$file").Hash -ne $sample.sha256) { throw $file }
}
Copy-Item .tmp/three-survey/webgl_geometry_cube.html .tmp/native-three-r180/index.html
curl.exe -fsSL "$base/textures/crate.gif" -o .tmp/native-three-r180/textures/crate.gif
curl.exe -fsSL "$base/textures/uv_grid_opengl.jpg" -o .tmp/three-survey/uv_grid_opengl.jpg
curl.exe -fsSL "$base/textures/edge3.jpg" -o .tmp/three-survey/edge3.jpg
node dev/benchmarks/native-compatibility.mjs .tmp/three-survey
node node_modules/@playwright/test/cli.js test three-source-adapter.spec.js native-scene-query.spec.js
~~~
