# 固定步装置动作执行

`modules/world/runtime/behavior/FixedStepAction.js` 是可选装置级执行器。补充既有 [目标架构](../architecture/target-architecture.md) 与 [Interaction](interaction.md)，不是第二个 Scene Job、物理引擎或评分器。

## 职责

- SceneJobController：公开命令、取消请求/超时、世界关闭、终态和回执。
- ProjectCapabilities：动作发现、参数校验、可用性、执行与独立验证。
- FixedStepAction：一个装置的一次活动过程，处理开始、有限固定步、取消、错误、旧异步完成、终止、保留/释放运动租约。当前是仓库内部的可复用执行契约，尚未作为 SDK 公共出口发布。
- LocomotionSystem：按实际角色记录控制运动权；独立租约身份使旧 release 再次调用不影响新占用，即使 owner 相同。
- 领域装置：定义前置条件、求解器移动、摆位、接触与资源安全条件；明确决定何时完成或必须保留恢复，不把执行器完成当作物理成功。

可选 `reserveMovement(actor,owner)` 获取实际 Locomotion 租约。一个执行器只保护自己的装置；不要为同一资源创建多个执行器。自己的路径任务可以显式使用当期 `job.owner`，例如梯子着陆后的正常寻路。Scene 仍按既有生命周期串行化动作入口，不借此开启未验证的并发写入。

## 最小用法

```js
import { createFixedStepAction } from '../../modules/world/runtime/behavior/FixedStepAction.js';

const runner = createFixedStepAction({
  reserveMovement: (actor, owner) => world.locomotion.reserveMovement(actor, owner),
  maxTicks: 300, maxSeconds: 5,
  onCancel(job, error) {
    // Domain cleanup: stop motion, inspect actual support; retain only if needed.
    stopDevice();
    runner.finish(job, { error, retain: requiresRecovery(job) });
  }
});

// ProjectCapabilities action execute:
const execute = ({}, { actor, signal }) =>
  runner.begin(actor, { progress: 0 }, { signal });

// NativeSceneHost onFixedStep callback:
function onFixedStep(dt, tick) {
  runner.step(dt, tick, job => {
    advanceSolver(job, dt);
    if (actualGoalReached(job)) {
      runner.finish(job, { value: readMeasuredState() });
    }
  });
}
```

以上函数是领域占位，不提供默认移动、恢复或判分。回调必须同步，不能在 step 内发起未受管理的异步写入；如需异步路径（如梯子出口），持有精确 job 并在回调处核对 active 身份。取消之后失效的 job 即使稍后完成也不得发布成功。固定时钟只在真实步进增加；非有限、重复 tick、越过预算的步骤不进入领域执行。

## 恢复与关闭

装置可在失败时显式保留原 actor 的租约；只有原 actor 能开始 recovery，其他角色或普通导航无法夺回占用。恢复不是复制旧成功回执，独立执行、验证后释放。调用 `dispose()` 终止当前动作并归还保留的占用；它不模拟安全下撤，关闭的是整个宿主场景。旧角色凭证不允许继续驱动相同 ID 的新角色；失效租约不执行可能触碰新角色的装置清理。清理回调异常发生于仍有效租约时，保留原租约供显式恢复或关闭，并拒绝本次动作。

取消/异常路径仍由各领域判断物理是否处于可安全释放的状态；运行器不会代替接触或关节验证。未经验证的可信代码也不能被运行器自动沙盒化。

## 真实迁移

- 观测站：测量键 75 mm 位姿回读，中途取消不发布记录，回到真实 rest 后再次执行。
- 移动梯：精确旧计划、逐档实体横档、手脚对位、着陆后的 owned navigation；中途阻塞保留恢复。
- 货运升降台：真实动态货箱和固定步承载、阻止假出台，原角色在堵塞/取消后独占下撤；便携项目继续使用受信任源码版本。

新信号转盘 headless 原生世界测试使用同一个执行器注册陌生 `align-antenna` 能力，实际刚体四分之一转角由独立读回验证。挡块必须拒绝成功并释放可安全退出的角色。转角检查是固定步的小角度位姿检查，不声称完整连续旋转扫掠。

设计对照：[Unreal Gameplay Ability Tasks](https://dev.epicgames.com/documentation/en-us/unreal-engine/ability-tasks?application_version=4.27) 的可取消跨帧任务，以及 [Godot NavigationLinks](https://docs.godotengine.org/en/stable/tutorials/navigation/navigation_using_navigationlinks.html) 的路径/实际移动分离。仅借鉴执行生命周期与责任划分，不迁移其引擎或源码。
