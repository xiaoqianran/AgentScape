# 第三方依赖与架构参考

AgentScape 自身代码独立实现，并使用 `package.json` 和服务端 `requirements.txt` 中声明的依赖。

## 直接使用

- Three.js
- RobotExpressive — CC0；Three.js 示例角色，调整尺寸为 1.7 m 并对齐朝向，来源：https://threejs.org/examples/models/gltf/RobotExpressive/RobotExpressive.glb
- VRoid Vita — CC0（源 VRM 内嵌授权元数据）；来源：https://github.com/madjin/vrm-samples/blob/master/vroid/beta/Vita.vrm；发布模型使用 dev/optimize-player-textures.mjs 无损重编码 PNG，保留所有 VRM 元数据与非纹理数据。
- Quaternius Universal Animation Library — CC0；`apps/studio/assets/player/player-motion-library.glb`，通过 https://github.com/norio/ecctrl-vrm/blob/main/public/AnimationLibrary.glb 获取；待机、行走、奔跑动画重定向至 VRM 标准骨骼。 发布资源仅保留 A_TPose、Idle_Loop、Walk_Loop、Sprint_Loop 四个动作；使用 dev/optimize-player-motion.mjs 从原始 GLB 可复现生成，并校验骨骼层级及保留关键帧完全一致。原始资源：https://quaternius.com/packs/universalanimationlibrary.html
- Rapier (`@dimforge/rapier3d-compat`)
- three-mesh-bvh
- glTF-Transform — MIT
- `@recast-navigation/core` / `@recast-navigation/generators` — MIT；其 WASM 包含 Recast/Detour 原始实现并保留 Mikko Mononen 的 zlib 风格许可声明
- CoACD — MIT，可选服务端依赖
- yourdfpy — MIT，可选服务端 URDF 解析依赖
- python-multipart — Apache-2.0，可选服务端 binary/multipart 接收依赖

## 架构研究

- HorizonRobotics/EmbodiedGen — Apache-2.0
- nepfaff/scenesmith — MIT
- generalholography/gizmo — Apache-2.0
- allenai/objathor — Apache-2.0
- syndicalt/limina — AGPL-3.0，仅研究架构思想，没有复制源码
- wrc356/Auto-Threejs — 研究时未发现许可证，仅研究思想，没有复制源码
- vlongle/articulate-anything — 研究时未发现许可证，仅研究思想，没有复制源码

详细映射见 `docs/research/`。

## 新增架构研究

- SAPIEN — Apache-2.0
- ManiSkill — Apache-2.0
- GAPartNet — CC BY-NC 4.0，仅研究，不作为默认依赖或资产源

## 外部可选 Provider（不随 AgentScape 分发）

- Hunyuan3D-Part / P3-SAM — Tencent Hunyuan 3D-Part Community License。仅作为外部 Part Segmentation Provider 研究与协议兼容对象；默认仓库不包含其源码、权重或模型。使用者需自行遵守地域、用途与分发条款。

- Poly Haven `Solitude Interior` HDRI / `Marble 01` PBR — CC0；用于 Monument Hall 的环境光与地面材质，来源见 `docs/asset-sourcing.md`

- Poly Haven `Mossy Cobblestone` / `Mossy Sandstone` / `Courtyard` HDRI — CC0；用于 Ruined Courtyard，来源见 `docs/asset-sourcing.md`

- Poly Haven `Clean Asphalt` / `Concrete Pavement` / `Urban Street 01` HDRI — CC0；用于 Grand Urban Block，来源见 `docs/asset-sourcing.md`

## Open Grand optional piano
Selected browser code and Lune Physical solver: [o-zhu/open_grand](https://github.com/o-zhu/open_grand/tree/8f903739cf8bd0d9ed19c35a2953fc8e74f1d0dd) (MIT); fitted parameters: CC BY 4.0. The optional score viewer uses OpenSheetMusicDisplay.
[Shipped attributions and licenses](public/licenses/open-grand.txt). No upstream repertoire or recordings are bundled.

## Cloud Lab cumulus scaffold

[lovisdotio/cloud-lab](https://github.com/lovisdotio/cloud-lab/tree/ca81df11147cdfc32b9a65cac83fc8c7dc6e5ba3/engine) (MIT, Lovis Odin). Adapted cumulus form generation only; [shipped license](public/licenses/cloud-lab.txt). No external runtime dependency or upstream noise data.
