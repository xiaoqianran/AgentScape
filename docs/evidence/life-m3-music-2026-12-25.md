# Life M3：真实钢琴垂直切片

基于 956b5dce、PC2 Windows、实际 Chromium（SwiftShader），使用独立开发分支中的原 Life managed-world fixture（在 x=-7 放置真实钢琴；五地点正式街区 x=-14 待集成复测）。不启动模型/GPU 服务、不下载音色。

执行 `node dev/acceptance/life-music.mjs`，通过 `AGENTSCAPE_MUSIC_PACK` 选择先前已授权的本地孤立音符采样目录。实际退出码 0，51.437s（包括开发服务器启动与浏览器资源加载）。

| 验证 | 结果 |
|---|---|
| 钢琴实体 | solver fixed，2 实体碰撞代理 |
| 输入限制 | 过远直接 invoke 和 MIDI99 拒绝，声音事件 0 |
| 角色接近 | z=0.7 → 0.277708，真实导航 |
| C4 / velocity=.7 | 键程 6.452mm，回弹归零，verified；真实 oscillator start 1、实际 Web Audio peak 0.088465，synthetic |
| MIDI63 / velocity=.35 | 键程 8.413mm，回弹归零，verified；真实 AudioBufferSource start 1、输出 peak 0.001187，sample-pack |
| 施坦威 D 采样覆盖 | 三根音 × 两真实力度共6采样，匹配 MIDI59–67 × 128 力度=1152/1152 组合（不是1152份实录） |
| 释放及恢复 | emitter/voice/instrument 0，listener 脱离；新 scene reopen 同一个钢琴固定刚体，revision 0、audio unavailable、没有重放演奏 |

音频波形取自实际 browser AudioContext 主输出的旁路 AnalyserNode，测试仅两枚独立音符，不包含受版权保护曲目。不声称人工听感或手指接触/承重。既有多轨 MIDI/采样音乐厅例子继续复用同一个清单解析模块；此首切仅实例化钢琴。

历史包：对真实 956b5dce 生成的 M2 fixture（builtins lock f80672410189a2e97257d344b463b4a76682bb1629a1a99a9b65e07db9361847）执行新 openScenePackage，成功保留9个对象、咖啡订单 completed、库存2、余额4和两笔交易收据。拒绝旧 lock 搭配后来新增钢琴对象或 commerce 配方引用。没有放宽原 content 校验。
