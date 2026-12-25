# Life 咖啡馆：角色座位能力竖切

本场景复用 NativeSceneHost、ProjectCapabilities、CapabilityResolver 和固定步 SeatPosture，不另建动作引擎。玩家按钮、本地服务员策略与 /actor-mcp 居民进入同一 SceneJob。座位有独占预约，走近时提前获得同一预约；坐姿持续占用，起身或移除时释放。角色仍有独立的 grant、观察与 job 范围。

- `sit` 是可见、显式声明 `actorAccess:'visible'` 的零参数项目动作；隐藏座位不能猜 ID 激活。
- `stand` 是 `actorAccess:'self'` 的零参数项目动作。仅当前本人持有的实际 SeatPosture 租约可产生 selfActions；它不依赖背后座面的可见性，不透出他人占位或项目状态。声明还必须提供 available 和 verify。
- 坐下的物理接近、脚下支撑、髋部位置、腿部骨骼与姿态净空沿用原 SeatPosture；没有新增全身动态碰撞或负重模拟。失败不发 verified 回执。
- grant 撤销切断后续请求，不承诺撤销已经发送到世界的物理副作用；本地已启动动作仍通过原取消和安全恢复机制。角色项目动作首版使用现有全局 Scene Job 忙碌语义；并非任意项目动作均已可并行。

参考：[UE Smart Objects](https://dev.epicgames.com/documentation/en-us/unreal-engine/smart-objects-in-unreal-engine---overview) 的 slot/claim/释放概念，对应现有座位与移动租约；[UE Gameplay Abilities](https://dev.epicgames.com/documentation/en-us/unreal-engine/using-gameplay-abilities-in-unreal-engine) 的 grant、CanActivate/activate/end，对应 role grant、显式动作授权与可用条件、SceneJob/verify。没有移植 UE 的标签系统、属性效果系统、预测复制、GAS 任务框架或另一套物理引擎。下一步应以其他家具和真实 NPC 任务验证，避免从单一场景过早泛化。

验收：`npx playwright test tests/browser/life-cafe-seat.spec.js`；原姿态、role 授权和感知测试继续运行。NPC 是本场景中通过自身观察选择休息目标的本地确定性策略，不是大模型或全局 WorldNpcSystem 排班。
