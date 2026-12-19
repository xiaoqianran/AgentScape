# 实验批 1：旋转约定、高速 CCD、保守遮挡剔除与后端对照

日期：2026-12-19。对应“值得开展的 20 个实验”中的 02、07、14、16。脚本均为独立可执行实验，退出码非零表示检查失败；本轮没有修改运行时或物理/渲染生产逻辑。

## 复现

```sh
npm run experiment:threejs
npm run experiment:ccd
npm run experiment:occlusion
npm run experiment:webgpu-compare
```

WebGPU 对照在软件环境可显式开启 SwiftShader：

```sh
AGENTSCAPE_WEBGPU_SOFTWARE=1 npm run experiment:webgpu-compare
```

## 本地结果

环境：Linux 容器、Node 24.24.0、无硬件 GPU。

### 02 · 欧拉角与四元数

`dev/experiments/threejs/001-euler-quaternion.mjs` 全部检查通过：

- 同一组角度使用 Euler `XYZ` 与 `ZYX`，朝向相差 93.841°。
- pitch = 90° 时，不同 XYZ 组合可得到相同朝向，观察到表示自由度丢失。
- 0°→270° 的旋转中，slerp 中点位于 45°，Euler 线性插值中点位于 135°，两者相差 180°；slerp 选择最短弧。
- 父旋转 × 本地旋转与反序结果相差 120°，前向向量分别为 `[0,1,0]` 和 `[-1,0,0]`。
- 连续 10,000 次四元数乘法后归一化误差归零。

### 07 · 高速碰撞与 CCD

`dev/experiments/physics/003-high-speed-ccd.mjs` 在薄墙场景（墙厚 0.04 m、弹体边长 0.1 m、固定步长 1/60 s）对比 Rapier 与 Jolt：

| 后端 | CCD 关闭 | CCD 开启 |
|---|---|---|
| Rapier | 本场景即使关闭 CCD 也在墙前被截住（x = -0.075） | 墙前停止（x = -0.075） |
| Jolt | 240/480 m/s 时穿透墙并持续前进 | 在墙前停止（x = -0.0575） |

结论：Jolt 的 CCD 开关在本场景产生可重复差异；Rapier 当前版本在测试速度范围内由自身离散路径截住，不能据此推断其他尺寸/速度组合不会穿透。CCD 开启时所有后端、所有测试速度均未穿墙。

### 14 · 视锥与保守遮挡剔除

`dev/experiments/rendering/001-frustum-occlusion.mjs` 用 240×135 CPU 射线栅格化生成参考深度，再复用生产 `isDepthRectOccluded` 规则：

- 目标 7 个，剔除 3 个（2 个 Hi-Z、1 个视锥外），误剔 0 个，漏剔 0 个。
- 墙后的两个目标被遮挡剔除；左右、前方以及从墙边露出一部分的 3 个可见目标均保留；屏外目标被视锥剔除。
- 深度金字塔 8 级、10,902 个样本，约为原像素数的 0.3365；CPU 参考栅格化约 29.6 ms。
- 边界：该实验验证 CPU 参考规则和保守性，不替代真实 GPU compute 路径与像素对照。

### 16 · WebGPU 与 WebGL 对照

`dev/experiments/rendering/002-webgpu-webgl-compare.mjs` 使用生产 `createRenderer` 在同一页面构建相同确定性场景（标准材质、InstancedMesh、多几何体），比较像素、draw 统计和提交至完成耗时。

本容器结果：

- WebGL2（WebGPURenderer `forceWebGL`）成功渲染并读回非空像素：10 次 draw，平均亮度 58.86，亮度标准差 41.52。
- WebGPU 自动模式可创建 adapter（SwiftShader fallback），但在首次提交时设备实例失效，报错 `A valid external Instance reference no longer exists.`；因此 WebGPU 对照退出码为 2，未产生像素比较结果。
- 需要带可用 WebGPU 设备的机器（建议真实硬件）执行 `npm run experiment:webgpu-compare` 获取双后端像素差异与耗时。
