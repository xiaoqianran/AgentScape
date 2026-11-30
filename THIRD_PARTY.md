# 第三方依赖与架构参考

AgentScape 自身代码独立实现，并使用 `package.json` 和服务端 `requirements.txt` 中声明的依赖。

## 直接使用

- Three.js
- KayKit Character Pack: Adventurers（Kay Lousberg）— CC0 1.0；`public/assets/agent-knight.glb` 由 Knight 角色改制：移除手槽武器网格、仅保留 Idle/Walking_A/Running_A/Interact/PickUp 五个动画、根节点缩放 0.70 并绕 Y 旋转 180° 对齐世界前方 -Z。来源：github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0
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
