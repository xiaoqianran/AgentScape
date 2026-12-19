# 实验批 2 正式验收结论

- 验收日期：2026-12-19
- 验收对象：“值得开展的 20 个实验”中的 05、06、08、09
- 实验汇总：`docs/verification/experiments-batch2-2026-12-19.md`
- 基线提交：`8c22a5bc`（工作区包含本批新增的未提交实验脚本与包命令）
- 执行环境：Linux 容器、Node.js 24.24.0；物理实验覆盖 Rapier 与 Jolt 两个生产后端；第二批实验均为无头 CPU/物理验证，不使用真实 GPU。

## 一、总体结论

**验收通过。** 第二批 4 个实验的可执行检查全部通过，脚本退出码均为 0；相关既有回归测试 4 个文件、21 项全部通过。未发现阻塞性问题或需要修改生产逻辑的缺陷。

本批验收只确认实验设计、检查项和当前代码基线行为一致，不代表跨机器性能承诺或真实 GPU 验收。

## 二、分项结论

| 编号 | 实验 | 验收结论 | 验收证据 |
|---|---|---|---|
| 05 | 碰撞体与视觉模型分离 | **通过** | 视觉 halfExtent 1、碰撞体 halfExtent 0.25 的物体落地后，Rapier 中心 y=0.2499、Jolt y=0.23，符合碰撞体高度 0.25 而非视觉高度 1.0；物理射线命中距离 2.75，视觉射线命中距离 2.0 |
| 06 | 摩擦力、弹性与质量 | **通过** | friction 0 / 0.2 / 0.5 / 0.9 下，Rapier 滑行距离 12.000 / 4.069 / 1.623 / 0.896 m，Jolt 12.000 / 4.044 / 1.598 / 0.873 m；restitution 0.2→0.8 弹起高度 Rapier 0.056→1.330 m、Jolt 0.114→1.454 m；相同冲量 4 下质量 1 与 4 的速度分别为 4 与 1 |
| 08 | Raycast 射线检测 | **通过** | 视觉与物理查询在普通方块上一致（距离均 4.5）；圆环中心孔洞仅物理盒代理命中；纯视觉 ghost 仅视觉命中；物理 `excludeIds` 正确跳过近物；两种距离限制语义符合各自 API；BVH 保持对象级作用域且未修改 `Mesh.prototype.raycast` |
| 09 | BVH 加速查询 | **通过** | 47,232 三角面场景、768 条射线、301 条命中；普通射线 157.7 ms、对象级 BVH 8.0 ms，本地样本约 19.8×；静态与父节点变换后命中对象、距离、点均在 1e-5 内一致；释放后 12 个 mesh 的 `raycast` 与 boundsTree 恢复，计数归零 |

## 三、执行的检查

```sh
npm run experiment:collider-proxy
npm run experiment:physics-response
npm run experiment:raycast
npm run experiment:bvh
npx vitest run tests/world/three-bvh-runtime.test.js tests/world/physics-raycast.test.js tests/world/spatial-system.test.js tests/world/physics-collider-mass.test.js
```

结果：

- 4 个实验脚本退出码均为 0。
- 既有测试：4 个测试文件全部通过，共 21 项通过。

## 四、验收边界与保留事项

1. **性能数据边界**：09 的 19.8× 加速比是该容器内单次样本结果，受 CPU 负载和 JIT 影响，不作为跨机器性能承诺；验收只对“BVH 命中一致性、加速趋势、对象级所有权恢复”作结论。
2. **物理数值边界**：05/06 使用固定薄墙、方块和地面场景，验证行为趋势与 Rapier/Jolt 一致性；不覆盖所有碰撞体形状、摩擦组合规则或高速 CCD 场景（CCD 属于第一批 07）。
3. **渲染边界**：本批不包含 WebGPU/WebGL 像素对照，该项属于第一批 16。
4. **回归建议**：后续若修改 `ThreeBvhRuntime`、`SpatialSystem.raycast`、`PhysicsSystem.raycast` 或物理材质参数传递，应重跑本批四个脚本与上述 4 个测试文件。
