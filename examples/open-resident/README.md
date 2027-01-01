# 从一次尝试学会操作另一台装置

在仓库根目录安装好依赖后运行以下命令。

```sh
node examples/open-resident/demo.mjs
```

示例使用一个临时的晨光街区，退出时清理临时存档。决策来自本地函数，场景、视线、移动、关节操作和存档使用实际引擎。无需模型密钥、浏览器或已有玩家存档。

## 观察实验

1. 两台装置都没有预设用途，宿主没有注册操作配方。居民 A 根据眼前可用的操作提出「发出信号」，依次升起、放下第一台装置的部件。
2. 只有两步物理任务都通过，居民才记住这套操作。保存的 `slot: 0` 表示使用同一个物体，具体是哪一台由下次尝试决定。
3. 关闭并重开世界，居民仍记得目标和操作。原来的位置看不到第二台装置，居民后退、记下观察点，再折返。
4. 居民重新看到第二台装置后提交 `repeat`。终端会打印两次 `experiment verified`，共四个不同的 `job_` 编号。示例没有验证旁观者是否理解了信号。

## 换一个目标

每轮策略可以读取自己的朝向、视野、公开天气、当前可见物体、已记住的地点和操作，再根据最近的经历返回一个动作。下面是一个只探索地点的策略，可直接用作 `autonomy.policy`。它与 [demo.mjs](demo.mjs) 中验证机械操作的示例相互独立。

```js
function explorer({exploration,history}){
  if(exploration.places.length)return {actionId:'wait',intention:null};
  const blocked=history.at(-1)?.status==='blocked';
  return {
    moveTo:blocked?[-10,4]:[-8.25,4.6],
    rememberAs:'街边观察点',
    intention:{goal:'找个可以停下来观察街区的地方'}
  };
}
```

如需接入模型，参见 [Life 主机配置](../../apps/life/README.md#open-ended-resident-a) 和 [开放策略协议](../../apps/life/domain/residents/shift-host.md#open-ended-resident-policy)。主机的 `open` 模式默认提供街区观察和自由选点。示例中的装置与关节授权由嵌入式宿主显式提供。

## 从个人研究变成公共知识

```sh
node examples/open-resident/research.mjs
```

离线策略驱动两个独立居民，使用真实的无渲染物理引擎。A 尝试失败后，从自己的那一轮记录提出问题。隔天重开，A 组合可执行步骤，预测某关节净上升至少 0.25 米。B 看不到 A 的私有笔记和原目标，只能用自己可见且获授权的另一台装置重做。独立复现后玩家才能看到该条目；若短行程装置推翻预测，公共条目标为 `disputed`，旧证据不抹除。终端输出世界内的样品 ID、不同的物理 Job、测量和模拟时间。此例验证机制，不证明真实模型会自主提出这项假设。

嵌入宿主时传 `autonomy: {openEnded:true, policy:policyA, research:{peerPolicy:policyB}, affordances}`。两侧各有自己的视野、历史、回合和每日预算；共享步骤不是执行许可。策略可用：

- `study: {fromMinute, question}`：引用自己近期受阻的实际行动或成功的操作实验；一个居民同时保留一个研究问题。
- `trySteps + learnAs + publish: {step, joint, minDelta}`：`step` 从 0 开始，预测整套步骤前后，该步骤对应关节的有符号净变化。滑动用米，转动用最短有符号弧度。作者实测达到预测，才生成候选。
- `{retest, targets}`：另一居民用不含作者原物体的新绑定，执行同一程序。权限不足、执行失败或无法测量不算反例；有验证回执、但位移不符合预测才是反例。作者可用 `revises` 指向自己被反驳的条目，提出新预测；新条目须重新独立复现。

未验证的候选最多保留最近 8 项。已有独立实测的条目（含反例）不淘汰。宿主限大小的原子存档最多收录 32 条；全部已有独立实测时，策略会看到 `publication.open:false`，停止接收新候选，不静默删除历史，仍可复核已有条目，每项存作者实证、首次独立复现、首次反例及对应任务号。已复现仅适用于记录的条件，不等于学会任何物体或解决了问题描述中的全部目标。这里的工具是可重绑定的授权关节动作组合，不是任意代码或外部工具。

**可选真实模型对照**：配置 Life 的模型环境变量后，可手动运行 `node --env-file=.env.local examples/open-resident/research.mjs --live`。这才会请求模型，最多 16 个决策回合，默认总请求上限也是 16（包含修正请求）；只有显式设置 `LIFE_LIVE_MAX_REQUESTS=32` 才允许每回合各一次修正的完整对照。两个模拟日、一次中途重开，允许没有发现，不把离线答案塞入提示词。普通命令不请求模型。

**模型接口**：默认根据当前视野、已有步骤和研究记录生成 JSON 输入 schema。若 endpoint 支持 OpenAI 兼容原生工具调用，可以设置 `LIFE_TOOL_MODE=native`，以同一组参数调用工具；拒绝原生协议或缺少原生调用时，当前策略在剩余预算内明确退回 JSON，后续使用 JSON。不依赖某个模型厂商。已有 `LIFE_JSON_MODE=off` 可关闭专有 JSON response_format，仍提供 schema。模型的 `action` 与 `actionId` 同义；明确的 `action:"repeat"` 可省去，`intention.since/updated` 由宿主生成。其他冲突、伪造结果及未知输入仍拒绝。结构化策略在每轮同一截止时间内最多修正一次，额外调用先持久化扣预算；未获准的提案只产生 `lastProposalRejection`（不属于物理行动历史），不能作为研究证据。


## 真实问题，而不是奖励研究文字

在研究模式，即使普通 `trySteps` / `repeat` 不带 `publish`，已经实测的关节也会保留目标、单位、操作前后位置及净变化；未成功的尝试只保留操作和已有的受阻原因，没有虚构测量。居民只能看到自己的试验记录，近期比较跨日/重开可用；同一绑定和步骤最多保留两条近期结果，优先保留其他绑定的真实对照，已证实或反驳的公共知识及研究问题引用的证据不因此丢失。

可选的已有宿主承诺（`commitments`）描述真实世界目标，例如工具的工作位置范围。`exploration.goals` 在当前可见且获得对应操作权限时才显示目标及可用读数；`research.goalOutcomes` 记录自己实际有回执的动作前后位置和范围比较。动作已验证也可能没有达到目标范围。模型可以引用这个真实目标差距、自己刚才实际试验或受阻行动提出问题，保留或放弃（`study:null`）。不强制选择研究、不因问题、失败次数、发表数量给兴趣、能量、货币或进度奖励；实际任务、休息和工作保留原来的后果。

两组同布局的无提示盲测入口（仅显式 opt-in 会请求模型）：

```powershell
# 两组使用同一模型、同一协议模式、同一实际请求上限，例如 32。
$env:LIFE_LIVE_MAX_REQUESTS=32
node --env-file=.env.local examples/open-resident/research.mjs --live --goal-control
node --env-file=.env.local examples/open-resident/research.mjs --live --goal-gap
```

场景仅改变第一台设备真实的机械开度（0.42m vs 0.11m），布局、授权、目标[0.35,0.48]m、初始观察及模型系统提示相同。目标试验不是研究日程。离线固定策略对照的实际物理结果约为 0.4032m（目标范围内）、0.0940m（目标仍未达），两者操作回执都是 verified；在短行程场景，真实问题可在历史旋转和重开后引用，普通测量可用于后续试验、独立复现、反例及撤回。未测模型自由选择研究的成功率。复现离线机制：`npx vitest run tests/server/life-research-motivation.test.js`。

## 研究的实际价值：诊断成本、正式作业与替代选择

另一个独立入口 `value.mjs` 使用已有的 Life 主机、导航、物理关节、技能与目标验收，不启用会预先计算最优生产方案的 Industry 路径。居民可以准备演出舞台，也可以打工、休息或做其他事。舞台的实际作业要先展开两个侧屏，再升起纸影至 0.35–0.48 m；三个关节操作均需自己当场获得真实物理 Job，最后一个关节仍按既有 SceneGoal 验收。参考台可达到范围；X 批工作台与独立测试样品使用同一名义升降设计，批次实际行程（短或长）不在初始观察中泄漏。仅交付已测机械位置，不声称模拟实际投影、演出观众或产业经济。

试样并不完成舞台任务。它可以提示居民选择另一台设备，也可能因为多一步而浪费时间。近样与远样条件只改变样品的可见空间位置、实际接近成本，不改变工作台或参考台、模型提示或隐含行程结果。每个独立世界使用同样的八次决策机会（两个模拟日、测样后重开），模型可以自由选择。研究模式的 `history`、`research.trials`、`research.goalOutcomes` 提供实际执行的 `physicsTicks`；失败回滚前已消耗的真实步进也会保留为成本，但不会变成成功回执。它是模拟引擎时间（60 ticks/模拟秒），非居民游戏分钟、生命能量、市场利润或端到端延迟。目标说明明确较短的实际准备时间有用，但不增加研究奖励，不将该指标强制排序。

```powershell
# 每个独立 episode 同一模型、协议、预算；四组按 8 请求上限共最多 32。
$env:LIFE_TOOL_MODE='native'
$env:LIFE_LIVE_MAX_REQUESTS=8
node --env-file=.env.local examples/open-resident/value.mjs --live
node --env-file=.env.local examples/open-resident/value.mjs --live --short
node --env-file=.env.local examples/open-resident/value.mjs --live --low
node --env-file=.env.local examples/open-resident/value.mjs --live --low --short
```

只有显式 `--live` 才允许远程模型调用；默认最多 16 次，可设置 1–32（含协议修正请求）。输出包括每轮实际观察、模型提案、执行回执、真实测量、研究问题/发现，以及是否达标、达标前耗用物理 ticks 和能量。未达标的成本不能作为完成时间；随机模型的结果不预设。上面的调用是验收入口，不代表已经运行真实模型。

离线回归：`npx vitest run tests/server/life-research-value.test.js tests/server/life-research-motivation.test.js`。相同真实场景用固定策略比较先测再选、直接参考、盲选工作台后纠错。示例曾测得近样长/短批完成成本 144/312 ticks，直接参考 252/252，盲选 108/348：先测在坏批避免无效整套准备，在好批增加一次成本；两批均衡时平均 **228/252/228**，与盲选持平，不宣称普遍加速。另一独立运行近样平均 222 vs 盲选 234；此前布局甚至出现诊断劣势，因此不将试验策略的总体胜出写成引擎或回归假设。远样对照验证诊断更贵时不应一律选择；物理 tick 会受实际路径及步进调度影响。B 在自己的独立样品上执行真实测量、无私有笔记泄漏；两次私人测量不自动产生公共知识。继续由原 `research.mjs` 与研究动机测试验证显式发表、独立复现及反例撤回。模型是否自行发现该价值，需要另作盲测；尚未证明经济、学习迁移或净生活效益。
