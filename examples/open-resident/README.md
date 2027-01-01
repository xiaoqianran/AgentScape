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
