# 音频运行时与自适配音乐

音频能力使用实体 ID 与场景对象关联。宿主提供 `AudioListener`，它持有宿主的 `AudioContext` 和输出链路。AgentScape 管理实体关联的空间发声体和短生命周期音符，不创建、接管或关闭宿主的音频上下文，也不修改宿主渲染器和帧循环。

## 当前实现

`WorldRuntime` 接受可选的 `audioListener` 和 `audioThree`。未提供 `audioListener` 时不会创建音频系统，现有 Runtime 和原生 Three.js 场景保持原有行为。

原生场景注入支持下面的实体音频闭环。

```js
const component = host.scene.native.addComponent({
  id: 'bell',
  object: bellMesh,
  audio: true,
  audioOptions: { refDistance: 4, rolloffFactor: 1 },
});

host.scene.native.audio.scheduleNote('bell', {
  frequency: 440,
  duration: 0.5,
  gain: 0.2,
});

component.remove();
```

`audio: true` 会把实体注册为 Three.js `PositionalAudio` 发声体，并将实体阶段推进到 `audio-registered`。`scheduleNote()` 使用宿主 `AudioContext` 创建振荡器和包络，音频节点连接到该发声体的空间 Panner。实体移除和 Runtime 关闭会停止音符、断开节点并移除发声体。Runtime 只释放自己创建的节点。

## 实体乐器

`createInstrument()` 提供命名音符到 `scheduleNote()` 的显式映射。它只保存音符配置，不创建音频上下文，也不直接操作 Three.js 对象。

```js
const instrument = host.scene.native.audio.createInstrument('piano', {
  notes: {
    C4: 261.63,
    D4: 293.66,
    E4: { frequency: 329.63, duration: 0.6 },
  },
  duration: 0.4,
  gain: 0.2,
});

instrument.play('C4');
instrument.trigger('E4', { waveform: 'triangle' });
instrument.dispose();
```

乐器可以绑定到 GLB 导入后的实体，只要该实体已经通过 `addComponent({ audio: true })` 注册发声体。交互、碰撞或自定义脚本应在自己的事件处理器中显式调用 `play()`，避免音频系统监听全局事件。发声体注销时，绑定它的乐器会自动失效并释放注册关系。

`Instrument` 支持数字频率和音符配置对象。音符对象可以覆盖乐器默认的时长、增益和波形。频率、时长、增益、开始时间和波形仍由 `AudioSystem.scheduleNote()` 统一校验。

## 错误与生命周期

音频系统拒绝不存在的实体、对象不匹配、重复注册和无效音符参数。没有宿主 `AudioListener` 时请求音频组件会返回 `NATIVE_AUDIO_UNAVAILABLE`。未知音符返回 `AUDIO_NOTE_UNKNOWN`，已销毁乐器返回 `AUDIO_INSTRUMENT_DISPOSED`，已销毁音频运行时返回 `AUDIO_RUNTIME_DISPOSED`。

## 文件声音槽与配乐

交互式音乐厅位于 `/examples/music-hall/`。示例包含三个本地合成的 PCM WAV 文件。宿主加载音频字节后调用 `audio.loadSlot(entityId,name,arrayBuffer,{loop:true})`。每个槽独立播放、暂停、续播和停止。实体通过 `audioOptions.bus` 选择 music、ambience、sfx 或 voice，默认使用 sfx。通过 `setBusVolume(name,volume)` 控制该世界的分组音量。

`audio.createMusicDirector({calm,bright},{bpm:120,fade:0.25})` 接受已加载的声音槽。世界事件可以调用 `transition('bright')` 在下一拍交叉淡化，调用 `stop()` 停止所有乐段。

宿主浏览器仍需遵守 Web Audio 的用户手势策略。Runtime 只使用宿主已创建的上下文，不在后台自动恢复或启动上下文。

## 采样乐器与 MIDI

宿主调用 `await audio.createSampleInstrument(entityId, bytes, {rootMidi:60})` 加载单音采样。每个音符独立移调、设置力度和时长，可同时发声。采样播放到文件末尾时自然结束。调用乐器的 `dispose()` 会停止其已调度的声部。

音乐厅默认使用本地合成的中央 C 单音 WAV。选择「钢琴单音采样」可换入自己的中央 C 录音。选择 MIDI 文件后点击「播放 MIDI」，各轨的音符按文件中的速度变化和力度，由当前采样乐器演奏。「停止配乐」同时停止乐段和 MIDI。首版将各轨映射为同一音色，仅处理音符事件。
