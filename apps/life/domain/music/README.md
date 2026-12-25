# Life 音乐厅 · 首个真实乐器

同一个受控 Life managed scene 中放置 `music_hall_piano`（`builtin://grand_piano`，固定刚体代理）。既有排练阁楼钢琴和音乐厅共用几何、键盘控制及采样清单解析器；不另外构造世界、渲染器或音频引擎。

- `mountLifeMusicHall(scene,{actorId})` 注册实际钢琴的本地可信 project action `press_key`。它只能供指定玩家/所有者本地操作；并未扩张 actor bearer 的动作授权。
- 用户点击后调用 `enableAudio()`，显式创建同一 Runtime 的空间音源。调用 `pressKey(midi,velocity)` 前先使用原本的导航任务到琴键前。真实琴键行程≥6mm 触发 Web Audio 音源，回弹后再验证 Job。
- 视觉为88枚琴键，当前可按 MIDI 59–67（9枚）。默认三角波合成后备音色，不能称为真实施坦威。选择已获授权的本地仪器采样目录 `loadSamplePack(files)` 后，沿用采样区的音高/力度匹配；返回覆盖数，未匹配音键/力度自动使用合成音色。此模块不分发采样包。
- 钢琴固定碰撞代理和角色导航是物理求解；键程是项目定义的实测几何行程，不声称手指接触、承重、力反馈或真人盲听。音频/采样选择是短期播放状态，不保存播放动作或在恢复档案时重放。
- `dispose()` 停止声音、解除订阅和动作、释放该乐器的空间 emitter；同一场景关闭时释放 listener。

验收：`node dev/acceptance/life-music.mjs`。可通过环境变量 `AGENTSCAPE_MUSIC_PACK` 指定之前授权的本地孤立音符采样包。这一步验证实际 Chromium 音源启动与输出波形，不评估音乐作品质量。
