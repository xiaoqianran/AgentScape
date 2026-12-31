# 创作资源：发现统一，执行分离

这是 AgentScape 的可复用创作目录，不是第二个引擎、固定世界模板或新的插件运行时。

| 类型 | 发现 | 执行 |
|---|---|---|
| asset | 来源、版本、许可证、实际字节哈希 | 按需取本地/已授权内容，经现有 GLB 编译与导入 |
| generator | 可调整参数 schema、上游版本 | 受信任的独立生成器输出嵌入式 GLB，再走同一资产路径 |
| recipe | 自著 StylePack 与 ScenePresentation | 通过现有 setStyle / setPresentation；不经过资产编译 |
| effect | 现有运行时效果、参数和后端边界 | 由 RenderingSystem 按需启用；headless 不宣称渲染了像素 |

`creative_catalog` MCP 是只读工具；Studio Agent 的 `searchCreativeResources` 也从同一目录检索。SDK 允许任意创作组合，不将这些组件设为强制依赖。

## 使用示例（Engine SDK）

```js
import { AgentScape, searchCreativeResources, buildCreativeAsset, loadCreativeAsset } from 'agentscape3d-engine';

const scene = await AgentScape.open({canvas: '#world'});
const entries = searchCreativeResources({query:'masonry',kind:'generator'});
await scene.addModel({
  id:'archway',
  asset:await buildCreativeAsset(entries[0].id,{span:2.4,height:3.4,profile:'segmental'},{materialId:'poly-haven/rock-wall-08'}),
  level:'visual'
});
await scene.addModel({
  id:'moss',
  asset:await loadCreativeAsset('poly-haven/rock-moss-set-01'),
  level:'visual',position:[2,0,0]
});
const [look] = searchCreativeResources({id:'creative/render/golden-hour'});
await scene.setStyle(look.stylePack);
await scene.apply({operations:[{type:'setPresentation',presentation:{
  ...scene.observe().presentation,...look.presentation
}}]});
const saved=(await scene.save()).value;
```

浏览器默认从当前站点加载目录指定资源；独立宿主需提供对应 `public/assets` 内容的 baseUrl 或 readBytes 回调。独立 PBR 材质可通过 loadCreativeMaterial 返回浏览器 Three.js 材质；生成器可选择 materialId 后将纹理嵌入 GLB，不把 PBR 贴图误当作 GLB。每次读取验证实际大小与 SHA-256，禁止以错误内容冒充稳定版本。SDK 不强制把内容与运行时整个打包。参数化生成支持源代码中保留参数；managed bundle 实际保存编译产物而不要求重开时重新运行原生成器。可视物不自动具备碰撞和动作；交互实体仍由原有 physics/affordance/admission 路径证明。配方内部状态走现有 SceneSerializer，与物理状态分离。

首轮内容：Poly Haven 的真实 CC0 苔石组及旧木箱、1.8 m 石墙三图 PBR；three-live Apache-2.0 v2.0.1 拱门轮廓的 r188 本地最小适配；四套原创照明配方；已存在的动态积云效果。第三方源码及资源证据分别存放于 creative 子目录。未声称集成完整 upstream 产品；无额外 npm 依赖。

后续验收标准：真实近景/广角截图、至少两种不同世界组合、素材/生成产物冻结重开、物理动作与遮挡独立验证。真实 Headless 通道现已去掉 256² 解码限制，复用 ResourceBudget 的单纹理 8192 边长和每 GLB 512 MiB 预算；1K 资产真实保存重开验证通过。新材质创作加载需浏览器，已嵌入 GLB 的 PBR 可由 Headless 解码。WebGPU 专有效果须明确标记，不为通过 headless 测试降质，更不虚构 GPU 性能。

验收记录及实际截图见 [creative-resources-20261231](../evidence/creative-resources-20261231/)。可用运行中的 Vite 源站执行 node tests/browser/creative-resources-dev.mjs 重现带材质拱门保存和离线重开；它默认使用 SwiftShader，不报告 RTX 帧率。

## 第二轮：按内容扩充，不扩充引擎

- 资产包增加真实灰色木板（1.5m）、砂砾地面（3m）、灰泥墙（4m）、花箱、盆栽以及两张 1K 纯天空 HDRI。均逐项记录官方 CC0 来源、哈希及实际尺寸；无需运行时外网。HDRI 卡驱动 ScenePresentation 验证、Studio 选择器和渲染路径；新的 preset ID 对应本地不可变天空，存档重开需已安装相应内容。
- 参数化生成器增加开洞墙、古典柱、阶梯和可复现树木（阔叶/针叶/灌木）；真实几何由现有资产管线编译。另新增直接固定官方 three-live 2.0.1 Architecture/Furniture ESM 的窗、屋顶和灯具。官方两入口 253,512 字节、无需重复 Three；薄适配规范化第三方包围盒。源文件哈希、许可保存在 vendor 目录，不安装 42 MB 主包。
- 视觉配方新增海岸黄昏、薄雾清晨，使用本地纯天空 HDRI。绘制天空不代表气象仿真。
- 装饰几何仍无自动物理/交互声明；窗扇视觉节点不等于真实开启关节。树高度/冠幅允许到现有场景坐标边界，分枝和叶数才受实际几何预算约束。

源 SDK/MCP 仍使用原入口 searchCreativeResources / creative_catalog 与 buildCreativeAsset / loadCreativeAsset / loadCreativeMaterial，无需为每个内容作者另造接口。
