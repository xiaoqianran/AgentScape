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
