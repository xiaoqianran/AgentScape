# Core / Extras 第二轮实证与清理 (2026-12-24)

基线 33079bdb（源码树 e6c16d2f），PC2 Windows Node 24.24.0。
修复前实际复现：

- async subscriber 的 rejected Promise 在 strict Node 退出码 1；Core 同 ID
  注册通知重入导致第二订阅者收到两次新对象的注册；发现 read 回调替换 ID 返回旧行。
- 100 次已完成 invoke 共用一个 signal 并遗留 100 个 abort 监听，注销触发全部。
  两个插件共用同订阅函数时，卸载其中一个会删掉另一插件订阅。
- 两个真实 Three Group 互相 add 构成 parent cycle，inspect 超时（外部进程被安全终止）。
- scope 异步 cleanup、BVH/点快照异步 filter 均可能泄漏 unhandled rejection；
  Promise<boolean> 被错误当 true。点快照 refresh 重入可覆盖新记录或在 dispose 后重新存储。
- Trail NaN 位置导致 6 个非有限属性值，1e100(Float32 溢出)导致 2 个；
  geometry dispose 异常令 material 没有释放；粒子 destroy listener 异常令另一个
  emitter 留在场景、batch 留在 layer。
- 两个 Mesh 共享 BoxGeometry，translate 后只 refit 第一个：实际射线命中第一2、
  第二0；第二也 refit 后恢复2+2。现共享 geometry tree，refit/rebuild 一次生效。

共享 geometry 数值对照：80 个 Mesh 共用 3968 三角面的 SphereGeometry，
每次新 Node 进程、expose-gc；构建旧索引两次 77.009 / 86.861ms，
修复后 7.014 / 7.158ms（约11x）。单 Mesh 旧 7.286 / 7.617ms、新
7.897 / 6.904ms。旧80对象 GC 后 ArrayBuffer 差值 15.06MB / 3.54MB，
新80对象均 44,256B；GC 指标波动，非峰值/显卡内存。同一材质/几何、
无渲染/GLB/solver。可复现：创建 SphereGeometry(1,64,32)，Array.from
生成80个 Mesh 并传 createSpatialIndex，计时后 dispose；数组缓冲估计使用
process.memoryUsage().arrayBuffers 前后差值。

去重范围为共享同步回调 / thenable 观察、best-effort cleanup、BVH per geometry
而非 per Mesh；不删除仍有真实入口/使用的 Core 与 Extras 模块。async invocation
仍为合作式取消，操作并发不提供事务，可信宿主业务副作用不能回滚。
