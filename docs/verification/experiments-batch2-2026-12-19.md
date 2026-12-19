# 实验批 2：碰撞代理、物理参数、射线语义与 BVH 加速

日期：2026-12-19。对应“值得开展的 20 个实验”中的 05、06、08、09。均为独立实验脚本，不修改生产逻辑。正式验收结论见 [实验批 2 正式验收结论](experiments-batch2-acceptance-2026-12-19.md)。

## 复现

```sh
npm run experiment:collider-proxy
npm run experiment:physics-response
npm run experiment:raycast
npm run experiment:bvh
```

## 本地结果

环境：Linux 容器、Node 24.24.0；物理实验同时运行 Rapier 与 Jolt。

### 05 · 碰撞体与视觉模型分离

`dev/experiments/physics/004-collider-visual-separation.mjs`：

- 视觉立方体边长 2 m（halfExtent 1），碰撞体 halfExtent 0.25；从 y=3 落到地面（floor top y=0）。
- Rapier 最终中心 y=0.2499，Jolt y=0.23，符合碰撞体 resting height 0.25，而非视觉 resting height 1.0。
- 同一位置射线：物理 raycast 命中 x≈-0.25（距离 2.75），视觉 SpatialSystem.raycast 命中视觉面 x≈-1（距离 2.0）。
- 两个后端全部检查通过，证明接触与查询按各自几何契约工作，视觉网格不定义碰撞真值。

### 06 · 摩擦力、弹性与质量

`dev/experiments/physics/005-friction-restitution-mass.mjs`：

| friction | Rapier 滑行距离 x | Jolt 滑行距离 x |
|---:|---:|---:|
| 0 | 12.000 | 12.000 |
| 0.2 | 4.069 | 4.044 |
| 0.5 | 1.623 | 1.598 |
| 0.9 | 0.896 | 0.873 |

- 滑行距离随摩擦系数增大而单调下降，双后端一致。
- 回弹：restitution 0.2→0.8 时，Rapier 弹起高度 0.056→1.330 m，Jolt 0.114→1.454 m。
- 相同冲量 4 作用于质量 1 与质量 4，双后端立即速度均为 4 与 1，步进后保持不变。

### 08 · Raycast 射线语义

`dev/experiments/spatial/001-raycast-semantics.mjs` 在双物理后端下均通过：

- 普通方块：视觉与物理命中一致，均为距离 4.5。
- 圆环中心孔洞：视觉射线穿过孔洞不命中；物理盒代理命中 ring（距离 4.5）。
- 纯视觉 ghost：视觉命中（4.5），物理查询返回 null。
- 近处物体排除：物理 `excludeIds` 跳过 solid，命中后方 solid-behind（距离 7.5）；视觉查询返回完整排序列表。
- 距离限制：视觉使用 `maxDistance`（4 不命中、5 命中）；物理 API 以 origin→target 线段定义距离（4 不命中、5 命中）。
- BVH 保持对象级作用域，未污染 `Mesh.prototype.raycast`。

### 09 · BVH 加速查询

`dev/experiments/spatial/002-bvh-acceleration.mjs`：

- 场景 47,232 三角面、12 个球体 + 1 个 TorusKnot、768 条相机网格射线，301 条命中。
- 无 BVH：157.7 ms；对象级 BVH：8.0 ms；约 **19.8×** 加速（单次本地样本，不作为跨机器性能承诺）。
- 静态与父节点旋转/平移后，BVH 与普通 Three.js raycast 的命中对象、距离、点全部在 1e-5 内一致。
- 构建 14.8 ms；释放恢复 12 个 mesh 的 `raycast`、清理 boundsTree，加速对象计数归零。
