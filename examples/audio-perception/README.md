# 音频感知实验室

五类用法：**对话结束判断、语气识别、环境音分类、TTS 候选质评、TV 媒体音频理解**。共享一个 `createAudioDecisionClient`，先跑一条准备请求，再将六条业务请求集中送入同一 provider。TTS 用两个候选，1–5 分数按 `scoreValues` 显式映射，优先推荐值得试听的一条，不自动替换素材。

```sh
node dev/acceptance/audio-perception.mjs
node dev/acceptance/audio-perception.mjs --browser
```

浏览器也可在 `npm run dev` 后打开 `/examples/audio-perception/`。点击运行，不请求麦克风。若依赖用 `--ignore-scripts` 安装过，先运行 `npm run libraries:build`；浏览器模式需要 Playwright Chromium，或指定 `CHROMIUM_PATH`。

- **真实引擎：** AgentScape 原生房间绑定门边音箱和 TV，两个实际 NPC 通过 actor 视角听取场景事件。远处角色听不到时，不提交环境或媒体决策。方向、距离、可听度、tick 来自引擎，不从音频模型推断。浏览器用 `OfflineAudioContext` 解码和提交的是同一份自制 TV WAV。事件不是对音频波形的物理模拟。
- **脚本夹具：** 输入是合成测试信号，候选概率是脚本预置，不是 Jev 听出来的。断言独立证据、一次初始化、批次 `[1,2,2,2]`、低置信度不触发动作。夹具用时不可当模型性能。
- **应用边界：** 完整模型对片段做决策，不是实时 VAD、ASR、TTS 或说话人身份凭据。低置信度返回 `unknown` / `undecided`；阈值仅示范，语气标签不等于人物真实情绪。TV 模式只吃宿主明确授权提供的媒体 WAV，不会抓取网页、跨域播放器或系统声音。

## 可选：对同一个已部署的私有 Jev 服务做集中实测

先部署 [modal-vllm-sglang 的 Jev 完整模型](https://github.com/xiaoqianran/modal-vllm-sglang/tree/main/models/020-qwen-audio-jev)。准备装好 Modal SDK 并登录的 Python，写一个仅指向已授权录音的本地 JSON 清单：

```json
{"turn":"turn.wav","tone":"tone.wav","environment":"environment.wav","tts-a":"candidate-a.wav","tts-b":"candidate-b.wav","media":"approved-tv-excerpt.wav"}
```

WAV 需为单声道 16 kHz PCM16、每请求合计不超过 60 秒。路径只允许清单同级或其子目录。模型权重的非商业许可与部署限制沿用上游。

```sh
node dev/acceptance/audio-perception.mjs --provider modal --python "/absolute/path/to/python" --input clips.json --allow-upload
```

**这个命令会上传录音并可能启动付费 GPU。** 默认夹具不会连接云端；真实模式不公开 HTTP、不部署、不下载模型，也不把凭证交给浏览器。先测一条准备请求，再并发提交后续六条，由客户端每批最多两条、单通道处理。报告区分第一次请求与随后一组的客户端用时；只有云端实例/日志能证明冷启动或容器复用，不能从第一条和后续时间反推 GPU 状态。

接入现有 Agent 的可选 actor MCP 工具时，宿主仍须先核验该角色对片段的访问授权，再为它登记 `clipId`。Agent 使用授权的 `clipId`，不是本地路径、URL、浏览器权限或解码器。引擎听觉与模型决策证据分别记录，不自动改写世界。
