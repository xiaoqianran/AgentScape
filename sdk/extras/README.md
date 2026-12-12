# agentscape3d-extras

独立 ESM 扩展。仓库根目录执行 npm ci 会生成离线模块和隔离版粒子着色器。若安装时禁用了脚本或修改过扩展源码，运行 npm run libraries:build。使用 npm pack ./sdk/extras 生成本地安装包。尚未发布到 npm。

宿主提供 three 0.187.x。按需安装 meshline 3.3.1（轨迹）、three-mesh-bvh 0.9.18（查询）。粒子运行时代码已随包提供，TypeScript 工程还需 three.quarks 0.18.0 的类型。所有模块均由宿主驱动，时间单位为秒。

~~~js
import { createScope } from 'agentscape3d-extras/scope'
import { createTrail } from 'agentscape3d-extras/trail'
import { createSpatialIndex } from 'agentscape3d-extras/spatial'

const scope = createScope()
const trail = scope.own(createTrail({target, capacity:128, lifetime:0.6}))
scene.add(trail.object)
const index = scope.own(createSpatialIndex(staticMeshes))
const hits = index.intersect(raycaster, {exclude:target})
// 在宿主完成本帧目标移动之后、绘制之前调用
const needsAnotherFrame = trail.update(deltaSeconds)
// 在卸载时调用
scope.dispose()
~~~

- scope 接收同步函数或有 dispose 的实例，逆序调用，失败继续并汇总。不要重复登记同一资源。
- trail 返回值表示轨迹仍需后续帧。当前帧仍应绘制，才能清掉最后一段。零时间不采样，容量为 2 至 32768，不允许奇异变换。轨迹是视觉对象，不参与拾取。
- spatial 只索引显式传入的静态 Mesh。顶点位置变化调用 refit(mesh)，替换几何体或拓扑变化调用 rebuild(mesh)。查询按世界距离排序，调用者可传 filter。不会添加全局原型方法。
- particles 的 createParticleLayer() 每场景创建一个批次管理对象。将 layer.object 和 layer.add(options) 返回的系统的 emitter 挂入场景，随后在宿主循环调用 layer.update(dt)。该入口面向 WebGL，材质、纹理、输入几何体由调用者管理。释放时调用 layer.dispose()。粒子参数可用同一入口导出的 ConstantValue、ConstantColor、Vector4。

完整示例位于仓库 examples/code-project/extension-orbit/main.js。普通工程可用 scope.own 代替示例中的 onDispose，保留自己的 renderer 和绘制循环。
