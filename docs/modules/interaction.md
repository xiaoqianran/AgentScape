# Interaction

Interaction 负责**交互编排与结果验证**，不拥有空间、路径、移动或物理真值。

```text
Interaction
├─ Spatial      // 空间语义
├─ Navigation   // 可达性 / route cost
├─ Locomotion   // 移动执行
└─ Physics      // 物理事实 / interaction execution
```

## 结构

外部只依赖 `InteractionSystem`。内部实现集中在 `runtime/interaction/`：

```text
systems/
└─ InteractionSystem.js       // public facade + workflow orchestration

interaction/
├─ InteractionContract.js     // executable interaction contract
├─ InteractionApproach.js     // reach / interaction pose / approach
├─ CarryRuntime.js            // held ownership index / anchor / transfer
├─ ArticulationRuntime.js     // joint action / sweep / completion
├─ SettleRuntime.js           // place / drop / cleanup post-condition
└─ RecoveryRuntime.js         // recovery provenance / cleanup planning

affordance/
└─ WorldAffordances.js        // environment affordances; separate boundary
```

内部模块使用显式、窄依赖，不接收 `owner=this`，也不成为新的 World System。

`InteractionSystem` 保留既有 public API，并负责跨模块 workflow，例如：

```text
approachAndInteract
approachAndPickup
approachAndPlace
cleanupRecoveryBlocker
```

其中 embodied approach 统一经过：

```text
InteractionApproach
        ↓
findInteractionPose
        ↓
navigateToPose / correctToPose
        ↓
LocomotionSystem.navigate
        ↓
Physics actual pose
```

## 对接 API

主要 Runtime 接口：

```js
interactionStatus(actorId, targetId, options)
approachAndInteract(actorId, targetId, action, options)
approachAndPickup(actorId, targetId, options)
approachAndPlace(actorId, targetId, options)
dropHeld(actorId, options)
carryStatus(actorId)
cleanupRecoveryBlocker(actorId, targetId, options)
setArticulationAction(id, action, options)
articulationStatus(id, partName?)
update(dt)
cancelPending(reason?)
debugSnapshot(options?)
```

Human / Editor compatibility：

```js
pickup(id)
drop(id?)
place(id, targetId, options)
placeInside(id, targetId, options)
move(id, position, options)
setHumanViewPose(viewPose)
```

依赖方向固定为：

```text
InteractionSystem
      ↓
InteractionApproach / CarryRuntime / ArticulationRuntime / SettleRuntime / RecoveryRuntime
      ↓
Spatial / Navigation / Locomotion / Physics
```

外部模块不要直接依赖 `interaction/*Runtime`。

对象位置发生真实 mutation 时，Interaction 只通过注入的 `onObjectTransform(id, reason)` 报告给组合根；它不直接调用 Navigation invalidation，也不要求 Navigation 监听 `interaction` event。当前 `move / place / placeInside / embodied place` 都走这条边界。

## Truth 与验证

持有关系的 durable truth：

```js
record.state.heldBy
```

`humanHeldId / agentHeld` 是运行时索引，`recoveryHeld` 是 transient recovery provenance。

Interaction 不把“动作已请求”当作“动作成功”：

```text
open / close -> joint completion verified
place        -> settle + support verified
drop         -> release + settle observed
recovery     -> release + action sweep/contact clear
```

## 有证据的短程协作搬运

现有 `carryTogether` Skill 在同一个动态物体上施加有界搬运冲量。它不按物品名称匹配。双人从相对站位开始，一个人仍可搬运轻物件。

- `actorId`、`targetId`、`dx`、`dz` 必填；`partnerId` 可选。水平直线位移 0.05–4 m。调用方负责先走到有效站位。
- 可选 `supportId` 指定目标附近的固定物体。短程搬运不自动升高以越过高台；落地高度与起点相差必须小于 9 cm。最终要求该固定物体根碰撞体的朝下接触。省略时保留原有按位移和落稳验收的语义；只有本次观察到支撑接触才报告 `supportVerified:true`。
- 开始时绑定动态物体的局部握点；搬运期间每 0.1 个模拟秒最多对每位搬运者补查一条射线，卸载前再查一次。遮挡、超出触达或物体失效不算成功。这是手部位置代理的几何证据，不是手指受力、连续接触或抓握，`graspVerified` 始终为 `false`。
- 放下并落稳后只查询本物体的接触。Rapier 报 `solver-contact`、Jolt 报 `geometric-contact`，不要将两者都称为求解器冲量证明。指定目标后，即使在其他支撑上静止，也返回 `SUPPORT_NOT_REACHED`；失败不自动倒退已发生的物理运动。
- 成功沿用 WorldAcceptance 的历史回执：`{kind:'interaction-verified', targetId, capability:'CARRY', source:'body-carry'}`。回执不是实时支撑状态。没有新增外部 MCP 或居民权限。

## Freeze rule

保持当前边界：

```text
一个 InteractionSystem public facade
+ 少量明确职责的 interaction 内部模块
+ 不新增 ApproachSystem / CarrySystem / Manager facade
+ 不复制 Navigation / Locomotion / Physics truth
+ 不让外部直接依赖内部 Runtime
+ 不反向让下层系统依赖 Interaction
```

只有现有 contract 无法表达真实需求时才扩展接口。

自定义物理装置的共享固定步执行生命周期见 [固定步装置动作执行](fixed-step-actions.md)。
