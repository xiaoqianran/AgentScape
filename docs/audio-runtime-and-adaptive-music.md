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

音乐厅默认使用本地合成的中央 C 单音 WAV。选择「钢琴单音采样」可换入自己的中央 C 录音。选择 MIDI 文件后点击「播放 MIDI」，各轨的音符按文件中的速度、力度和音轨音色设置演奏。「停止配乐」同时停止乐段和 MIDI。


## 音乐厅多乐器与实录音色试验

在浏览器打开 /examples/music-hall/，点「启用声音」后，可以直接点「四轨试听」，也可以载入自己的 MIDI。会列出文件的每一组音轨/端口/通道/Program，可以对单轨指定钢琴、大提琴、长笛或鼓组。鼓键按 MIDI 通道 10 与键号匹配，踏板按端口与通道处理。无音色包时，页面明确显示后备音色。传统中央 C 文件选取、世界音量及配乐播放仍保留。

选择「实录音色包目录」需要一个根目录 manifest.json（version 1）。它包含 name、attribution 和 instruments；每个乐器指定 id（piano/cello/flute/drums）、label、zones；每个采样区指定 WAV 相对路径 file、rootMidi、keyRange 和 velocityRange。音高、力度区间含边界（0–127）。只解码当前曲目使用的采样，解码缓存上限 96 MiB。超出预算会提示而不是静默降级；局部缺音则显示实录覆盖率，并使用明确的后备音色或静音。音色文件留在用户本地，刷新后重新选择目录，不会打入世界存档。

PC2 实验中的音色原始清单放在 .tmp/music-hall-audio/，不是 Git 发布资产。若已有这两份经核验的原始清单及相邻素材，可以运行：

~~~sh
node examples/music-hall/prepare-local-pack.mjs
~~~

脚本校验原文件哈希、用本机 FFmpeg 将钢琴 Ogg 解码成 PCM WAV，同时保留其他 WAV 原字节。默认输出 .tmp/music-hall-audio/concert-pack/，带 SOURCES.json 记录授权、署名、裁选/转码和哈希。验收版的 bitKlavier Steinway D 仅取 Piano Bar 的 C4、D♯4、F♯4 三个根音、原 v4/v12 两层；只覆盖 MIDI 59–67 的示范音域，不是全键盘采样。原录音 [bitKlavier Grand](https://bitklavier.com/the-bitklavier-grand/) 和 Notefall 转制衍生源按 CC BY 4.0 署名；大提琴和长笛来自 [VSCO 2 CE](https://versilian-studios.com/vsco-community/)，三个鼓来自 [VCSL](https://versilian-studios.com/vcsl/)，均 CC0。品牌型号说明录音来源，不表示厂商背书。

浏览器回归默认仅执行内置后备音色用例；将 AGENTSCAPE_MUSIC_PACK 指向已准备的目录，可另外验证四轨全部使用实录采样的解码与播放调度。无头测试不代表通过人工听感验收。
