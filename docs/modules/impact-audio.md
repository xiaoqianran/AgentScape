# 接触声插件

在项目初始化后绑定，项目卸载时调用 bridge.dispose()。无需改动 WorldRuntimeKernel。
以下示例假设 cup 已注册空间发声器，bytes 是项目自备的短音效 ArrayBuffer。

```js
import { attachImpactAudio } from '../../modules/world/runtime/systems/ImpactAudio.js';

const slot = await audio.loadSlot('cup', 'glass-wood', bytes);
const materials = new Map([['cup','glass'], ['desk','wood']]);
const bridge = attachImpactAudio({
  simulation: world.simulation,
  physics: world.physics,
  sources: [{ id: 'cup' }],
  materialOf: p => materials.get(p.objectId ?? p.environmentId),
  onImpact: event => world.events.emit(event.type, event),
  slotFor: event => event.materials.join('-') === 'glass-wood' ? slot : null
});
```

无头运行时去掉 loadSlot 和 slotFor。居民感知端可按声源实体位置、距离及遮挡筛选 acoustic.impact。事件不包含居民反应。宿主负责释放发声器。

- 每步仅查询 sources 指定的刚体，可指定 partName。成本随监听刚体和接触数量增长。请用 accepts(hit) 排除项目中的触发器或静音对象。
- 同一对部件首次接触触发一次，分离后可再次触发。首次绑定或 reset 后已接触的物体也会触发。恢复存档或切换场景时调用 reset 或重新绑定。
- impulse 为当步该部件对的最大可用碰撞体冲量，Jolt 几何接触返回 null。接触开始并不保证发生强烈撞击。默认未做音量估算。
- 音频跟随已注册实体，未计算精确接触点。AudioSystem 的同一 slot 播放期间不会叠加。
- 测试命令为 `node node_modules/vitest/vitest.mjs run tests/world/impact-audio.test.js tests/world/physics-events.test.js`。

## 接入居民听觉和表面状态

需要居民听觉时使用下面的组合替代上面的单独监听。模块均位于 modules/world/runtime/systems。
建议先挂载表面状态，再挂载接触声。若没有音频设备，省略 slotFor 即可。

```js
import { attachContactAcoustics } from '../../modules/world/runtime/systems/ContactAcoustics.js';
import { attachSurfaceConditions, bindHeater } from '../../modules/world/runtime/systems/SurfaceConditions.js';

const surfaces = attachSurfaceConditions(world, [
  { id: 'cup' }, { id: 'desk', exposed: false }
]);
const sounds = attachContactAcoustics(world, {
  sources: [{ id: 'cup' }],
  materialOf: p => materials.get(p.objectId ?? p.environmentId),
  wetnessOf: surfaces.wetnessOf,
  slotFor: e => e.category === 'contact.impact' && e.materials.join('-') === 'glass-wood' ? slot : null
});
// 可选，仅对已经注册热学属性的设备启用
const heater = bindHeater(world.thermal, 'plate', { watts: 500 });
heater.setPowered(true);
// 项目卸载时
heater.dispose();
sounds.dispose();
surfaces.dispose();
```

- 声音在下一仿真步进入 WorldTimeline，沿用其射线遮挡、距离衰减、过期和居民听觉上限。听觉类别仅含 contact.impact、contact.slide、contact.roll。无行为指令。卸载取消尚未发出的提示，已发出的自然过期。
- 首次接触包括初始静止接触。Jolt 不提供冲量时使用固定 0.5 强度。材料半径、湿度衰减均为可调玩法近似，不是分贝。radiusOf(material) 可覆盖默认半径。半径只影响居民听觉，音频样本由项目提供。
- 持续接触约每 150 ms 采样。切向速度超过 0.05 时判定滑动。仅给球形源提供 rollingRadiusOf(source) 后才按轮缘速度与切向速度近似判滚动，未验证旋转方向。建议监听运动物体，避免同时监听静态承托物。用 accepts(hit) 排除传感器。
- 表面按时间线降雨、风速、湿度及物体温度估算干湿。exposed 由项目指定，不推断屋顶。不会修改摩擦系数。用 surfaces.snapshot() 保存，重建时作为 surfaces 参数传回。接触缓存不持久化，恢复时重置 sounds。
- 加热器独占一个热节点的功率增量。断电或卸载恢复原功率，外部已改写时保留外部值。它不模拟电路或电池。存档若已包含通电功率，请先断电保存，避免重建时重复计入增量。
- 联调测试见 tests/world/contact-acoustics.test.js。
