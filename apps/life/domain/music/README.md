# Life 音乐厅 · Open Grand 自动演奏
普通浏览器打开 `/apps/life/`，步行到音乐厅，启用声音后选择自己的 MIDI 或未压缩 MusicXML（包括 DAW / AI 作曲软件导出的 MIDI）。点击播放：居民走近钢琴，仅提交一次 `play_score`，不需要逐键执行。五线谱、88 个独立琴键、实例化琴锤和三个踏板与音频时钟同步。Worklet 使用同一版 Open Grand 原生演奏规划与 Lune 物理音源，音乐厅聚焦时接原有音乐总线保留双声道，离开时切回实体空间音频；不创建第二音源。不加载原站、预置曲库或模型服务。乐谱留在当前页面，不写进存档也不向其他客户端广播。

**Life 界面。** 首页的音乐厅入口是 `/apps/life/#music-hall`。角色仍需真实步行；到达后使用同一台钢琴和相机，离开时恢复原街区视角。导入后五线谱自动展开，可折叠，窄屏排在播放控制下方。`MusicHallControls.js` 只负责文件、谱面和播放控件，`MusicHallCamera.js` 只负责取景；两者都不创建音源、时钟或新世界。琴体细节默认自动：实际硬件渲染器聚焦时按需加载原版压缩的琴体、88 键及 243 弦，按世界碰撞代理缩放；软件或无法识别的渲染器默认轻量，可在琴体细节中显式选择原版精细或轻量。步行离开前立即恢复轻量原代理并取消未完成模型请求，避免渲染阻塞世界步进。原版独立灯光、光照纹理和机械切面观察器未移植。

**其他世界复用。** 项目内可使用 `modules/world/content/PianoInstrument.js` 的 `createRehearsalPiano(THREE,{id,object})` 绑定已有三角钢琴，`await piano.bindAudio(audio,listener)` 后用 `piano.scorePlayer().load(score)`、`.play()`。宿主负责把 `piano.update(dt)` 接入场景循环，销毁时调用 `piano.dispose()`。普通 Life 提供完整导入界面；不是已发布的 npm 插件或 Studio 一键安装项。

MIDI 阅读谱采用 4/4、十六分音符网格量化；演奏保留实际时间与力度。MusicXML 使用原谱刻印。暂停保留实际物理振动状态并平滑恢复；跳转 worker 预滚动最多 8 秒，恢复音频帧边界的物理状态（更早的共鸣为近似；worker 不可用时退回上游快速恢复）。MIDI/ABC 无法表达或恢复原始音频所有细节，不能把 MIDI 导出等同于 FLAC 音频转录。离线居民训练保留旧存档格式及中央键实际行程验证，不能把自动播放回执当作居民练琴成功。Hosted 练习回放也按需使用同一个 Lune 后端。琴锤/琴键是动画，不宣称真实手指接触力。排练阁楼仍允许使用授权的本地采样包；通用多轨和其他乐器不变。

上游固定版本及署名见 [完整许可](../../../../public/licenses/open-grand.txt)。不包含官方曲库、压缩网页、实录或原生插件。资源和代码均同源按需加载；需要支持 Web AudioWorklet、WebAssembly SIMD 的现代浏览器及 HTTPS 或 localhost。

“导出 MIDI”产生标准 0 型钢琴演奏文件（1 ms 时间精度），包含当前乐谱的音符、力度和三踏板；不是对原多轨 MIDI 或 MusicXML 排版的无损备份。
